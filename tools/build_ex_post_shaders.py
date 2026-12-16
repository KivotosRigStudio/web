"""Translate the JP client's retained single-view post-processing fragment programs to WebGL 2."""

import argparse
import hashlib
import json
import re
import struct
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

import UnityPy
from UnityPy.helpers import CompressionHelper


FAMILIES = {"MXGlitch", "MXBlurEffect", "MXUberPost"}
# ShaderLab includes these flags for the fullscreen vertex draw as well.
DROP = {"_USE_DRAW_PROCEDURAL", "STEREO_INSTANCING_ON", "UNITY_SINGLE_PASS_STEREO",
        "STEREO_MULTIVIEW_ON", "STEREO_CUBEMAP_RENDER_ON"}


def program_blob(segments, index):
    start, size, segment = struct.unpack_from("<III", segments[0], 4 + 12 * index)
    return segments[segment][start:start + size]


def extra_registers(blob):
    # Unity 6000.3 parameter blob, single $Globals constant buffer.
    if len(blob) < 44 or blob[28:36] != b"$Globals":
        raise ValueError("Unexpected Unity post-processing parameter block")
    count, = struct.unpack_from("<I", blob, 40)
    pos = 44
    for _ in range(count):
        length, = struct.unpack_from("<I", blob, pos)
        name = blob[pos + 4:pos + 4 + length].decode()
        pos = (pos + 4 + length + 3) & ~3
        kind, rows, cols, array, unused, offset = struct.unpack_from("<6I", blob, pos)
        pos += 24
        if rows != 1 or array or offset % 16:
            raise ValueError((name, kind, rows, cols, array, offset))
        yield offset // 16, name


def fragment(src, registers):
    # Replace only statically addressed constant registers. WebGL binds the
    # draw's named uniforms and samplers; all arithmetic stays in the JP program.
    src = re.sub(r"^#version[^\n]+\n", "", src)
    src = re.sub(r"layout\(std140\) uniform \w+\s*\{[^}]*\}\s*cb0_0;", "", src)
    declarations = []
    for slot in sorted({int(x) for x in re.findall(r"cb0_0\._m0\[(\d+)u?\]", src)}):
        name = registers[slot]
        src = re.sub(rf"cb0_0\._m0\[{slot}u?\]", name, src)
        declarations.append(f"uniform highp vec4 {name};")
    if "cb0_0" in src:
        raise ValueError("Dynamic constant-buffer access in post shader")
    # The DXBC screenspace program samples D3D's top-left image. WebGL render
    # targets use a bottom-left origin, and the studio may have a crop rectangle.
    def sampler(m):
        tex, variable = int(m[2]), m[1]
        name = "stageImage" if tex == 0 else "maskImage"
        if tex not in (0, 1):
            raise ValueError(variable)
        return f"uniform highp sampler2D {name};"

    bindings = re.findall(r"uniform highp sampler2D (SPIRV_Cross_Combinedt(\d+)s\d+);", src)
    src = re.sub(r"uniform highp sampler2D (SPIRV_Cross_Combinedt(\d+)s\d+);", sampler, src)
    for variable, tex in bindings:
        if tex == "0":
            src = re.sub(rf"\btexture\({variable},\s*", "readStage(", src)
            src = re.sub(rf"\btextureLod\({variable},\s*", "readStageLod(", src)
        else:
            src = src.replace(variable, "maskImage")
        if variable in src:
            raise ValueError("Unmapped sampler " + variable)
    src = src.replace("in highp vec2 v1;", "in highp vec2 studioUV;\nhighp vec2 v1;")
    if "in highp vec2 studioUV;" not in src:
        raise ValueError("Unexpected fullscreen vertex interface")
    src = src.replace("precision highp int;", "precision highp int;\n" + "\n".join(declarations))
    helpers = """
uniform highp vec4 stageCrop;
highp vec2 stageUV(highp vec2 uv) {
    highp vec2 halfPixel = 0.5 / vec2(textureSize(stageImage, 0));
    highp vec2 xy = stageCrop.xy + stageCrop.zw * vec2(uv.x, 1.0 - uv.y);
    return clamp(xy, stageCrop.xy + halfPixel, stageCrop.xy + stageCrop.zw - halfPixel);
}
highp vec4 readStage(highp vec2 uv, highp float bias) { return texture(stageImage, stageUV(uv), bias); }
highp vec4 readStage(highp vec2 uv) { return texture(stageImage, stageUV(uv)); }
highp vec4 readStageLod(highp vec2 uv, highp float lod) { return textureLod(stageImage, stageUV(uv), lod); }
"""
    src = src.replace("void main()\n{", helpers + """
void main()
{
    highp vec2 local = (studioUV - stageCrop.xy) / stageCrop.zw;
    if (any(lessThan(local, vec2(0))) || any(greaterThan(local, vec2(1)))) {
        o0 = texture(stageImage, studioUV);
        return;
    }
    v1 = vec2(local.x, 1.0 - local.y);""")
    return src.strip()


def build(args):
    args.output.mkdir(parents=True, exist_ok=True)
    manifest = {}
    with TemporaryDirectory() as temp:
        temp = Path(temp)
        for obj in UnityPy.load(str(args.assets)).objects:
            if obj.type.name != "Shader":
                continue
            sh = obj.read()
            family = sh.m_ParsedForm.m_Name.split("/")[-1]
            if family not in FAMILIES or 4 not in sh.platforms:
                continue
            ix = sh.platforms.index(4)
            data = bytes(sh.compressedBlob)
            segments = [CompressionHelper.decompress_lz4(data[o:o + c], n)
                        for o, c, n in zip(sh.offsets[ix], sh.compressedLengths[ix], sh.decompressedLengths[ix])]
            for pa in sh.m_ParsedForm.m_SubShaders[0].m_Passes:
                names = {i: n for n, i in pa.m_NameIndices}
                prog = pa.progFragment
                common = {v.m_Index // 16: names[v.m_NameIndex] for cb in prog.m_CommonParameters.m_ConstantBuffers
                          for v in cb.m_VectorParams}
                variants = {}
                for group, parameters in zip(prog.m_PlayerSubPrograms, prog.m_ParameterBlobIndices):
                    for sub, param in zip(group, parameters, strict=True):
                        keys = {sh.m_ParsedForm.m_KeywordNames[k] for k in sub.m_KeywordIndices}
                        if keys & DROP:
                            continue
                        binary = program_blob(segments, sub.m_BlobIndex)
                        at = binary.find(b"DXBC")
                        if at < 0:
                            continue
                        size, = struct.unpack_from("<I", binary, at + 24)
                        (temp / "shader.dxbc").write_bytes(binary[at:at + size])
                        subprocess.run([str(args.compiler), "-x", "dxbc-tpf", "-b", "spirv-binary",
                                        str(temp / "shader.dxbc"), "-o", str(temp / "shader.spv")], check=True)
                        glsl = subprocess.check_output([str(args.cross), str(temp / "shader.spv"), "--es",
                                                        "--version", "300", "--force-zero-initialized-variables"], text=True)
                        uniforms = dict(common)
                        uniforms.update(extra_registers(program_blob(segments, param)))
                        glsl = fragment(glsl, uniforms)
                        digest = hashlib.sha256(glsl.encode()).hexdigest()[:16]
                        (args.output / (digest + ".frag")).write_text(glsl)
                        variants[" ".join(sorted(keys))] = digest
                if not variants:
                    raise ValueError(pa.m_State.m_Name)
                manifest[pa.m_State.m_Name] = variants
    args.manifest.write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n")
    print({k: len(v) for k, v in manifest.items()})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("assets", "compiler", "cross", "output", "manifest"):
        parser.add_argument(name, type=Path)
    build(parser.parse_args())
