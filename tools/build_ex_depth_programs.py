"""Translate the ten JP depth-of-field passes and their retained quality variants for WebGL 2."""
import argparse
import json
import re
import struct
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

import UnityPy
from UnityPy.helpers import CompressionHelper

from build_ex_post_shaders import program_blob, extra_registers

FAMILIES = {"GaussianDepthOfField", "BokehDepthOfField"}
GATHER = """
highp vec4 gatherComponent(highp sampler2D image, highp vec2 uv, int channel) {
    ivec2 last = textureSize(image, 0) - 1;
    ivec2 p = ivec2(floor(uv * vec2(last + 1) - 0.5));
    return vec4(texelFetch(image, clamp(p + ivec2(0,1), ivec2(0), last), 0)[channel],
                texelFetch(image, clamp(p + ivec2(1,1), ivec2(0), last), 0)[channel],
                texelFetch(image, clamp(p + ivec2(1,0), ivec2(0), last), 0)[channel],
                texelFetch(image, clamp(p, ivec2(0), last), 0)[channel]);
}
"""

def adapt(source, registers, samplers):
    # SPIRV-Cross needs 3.10 to emit textureGather. WebGL 2 supports the same
    # footprint through four clamped texelFetch operations, including at edges.
    source = re.sub(r'^#version[^\n]+\n', '', source)
    source = re.sub(r'layout\(binding = \d+, std140\) uniform \w+\s*\{[^}]+\}\s*cb0_0;', '', source)
    source = source.replace('layout(location = 1) in highp vec2 v1;', 'in highp vec2 v1;')
    for i, name in samplers.items():
        source = re.sub(rf'\bSPIRV_Cross_Combinedt{i}(?:s\d+|SPIRV_Cross_DummySampler)\b', name, source)
    # A D3D texture can appear as both samplerless Load and a sampled resource.
    lines = source.splitlines()
    seen = set()
    keep = []
    for line in lines:
        if line.startswith('uniform highp sampler2D '):
            if line in seen:
                continue
            seen.add(line)
        keep.append(line)
    source = '\n'.join(keep)
    declarations = []
    for slot, (name, count) in registers.items():
        if count:
            source, hits = re.subn(rf'cb0_0\._m0\[(.+?) \+ {slot}u\]', rf'{name}[\1]', source)
        else:
            source, hits = re.subn(rf'cb0_0\._m0\[{slot}u\]',name,source)
        if hits:
            declarations.append(f'uniform highp vec4 {name}'+(f'[{count}]' if count else '')+';')
    if 'cb0_0' in source or 'SPIRV_Cross_Combined' in source:
        raise ValueError('Unmapped shader register or texture')
    if 'mix(mix(ivec2' in source:
        source = source.replace('mix(mix(ivec2', 'selectInts(selectInts(ivec2')
        declarations.append('highp ivec2 selectInts(highp ivec2 a, highp ivec2 b, bvec2 useB) { return ivec2(useB.x ? b.x : a.x, useB.y ? b.y : a.y); }')
    if 'textureGather(' in source:
        source = re.sub(r'textureGather\((\w+), (\w+)(?:, (\d))?\)',lambda m:f'gatherComponent({m[1]}, {m[2]}, {m[3] or 0})',source)
        if 'textureGather(' in source:
            raise ValueError('Unmapped gather')
        declarations.append(GATHER)
    return source.replace('precision highp int;', 'precision highp int;\n' + '\n'.join(declarations))

def build(assets, compiler, cross, output, *, scene_bloom=False):
    families = {"Bloom"} if scene_bloom else FAMILIES
    gaussian = {"Bloom Prefilter", "Bloom Blur Horizontal", "Bloom Blur Vertical", "Bloom Upsample"}
    result = {}
    with TemporaryDirectory() as tmp:
        temp = Path(tmp)
        for obj in UnityPy.load(str(assets)).objects:
            if obj.type.name != 'Shader':
                continue
            shader = obj.read()
            if shader.m_ParsedForm.m_Name.split('/')[-1] not in families:
                continue
            ix = shader.platforms.index(4)
            data = bytes(shader.compressedBlob)
            segments = [CompressionHelper.decompress_lz4(data[o:o+c],n) for o,c,n in zip(
                shader.offsets[ix],shader.compressedLengths[ix],shader.decompressedLengths[ix],strict=True)]
            for shader_pass in shader.m_ParsedForm.m_SubShaders[0].m_Passes:
                name = shader_pass.m_State.m_Name
                if scene_bloom and name not in gaussian:
                    continue
                prog = shader_pass.progFragment
                names = {i:n for n,i in shader_pass.m_NameIndices}
                common = {v.m_Index//16:(names[v.m_NameIndex],v.m_ArraySize) for cb in
                          prog.m_CommonParameters.m_ConstantBuffers for v in cb.m_VectorParams}
                samplers = {v.m_Index:names[v.m_NameIndex] for v in prog.m_CommonParameters.m_TextureParams}
                for group,params in zip(prog.m_PlayerSubPrograms,prog.m_ParameterBlobIndices,strict=True):
                    for sub,param in zip(group,params,strict=True):
                        keys = {shader.m_ParsedForm.m_KeywordNames[k] for k in sub.m_KeywordIndices}
                        if (scene_bloom and keys) or keys - {'_HIGH_QUALITY_SAMPLING'}:
                            continue
                        blob = program_blob(segments,sub.m_BlobIndex)
                        start = blob.find(b'DXBC')
                        if start < 0:
                            continue
                        size, = struct.unpack_from('<I',blob,start+24)
                        dx,sp = temp/'pass.dxbc',temp/'pass.spv'
                        dx.write_bytes(blob[start:start+size])
                        subprocess.run([compiler,'-x','dxbc-tpf','-b','spirv-binary',dx,'-o',sp],check=True)
                        src = subprocess.check_output([cross,sp,'--es','--version','310','--force-zero-initialized-variables'],text=True)
                        registers = dict(common)
                        registers.update({i:(n,0) for i,n in extra_registers(program_blob(segments,param))})
                        result[name+(' HQ' if keys else '')] = adapt(src,registers,samplers)
                if name not in result:
                    raise ValueError('Missing default shader for '+name)
    if scene_bloom and set(result) != gaussian:
        raise ValueError('Missing JP Gaussian bloom pass')
    if not scene_bloom and len(result)<10:
        raise ValueError('Missing depth-of-field shader family')
    output.write_text(json.dumps(result,sort_keys=True,ensure_ascii=False,separators=(',',':'))+'\n')

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for key in ('assets','compiler','cross','output'):
        parser.add_argument(key,type=Path)
    parser.add_argument('--scene-bloom', action='store_true', help='Extract the four Gaussian passes used by JP cut-in volumes')
    a=parser.parse_args()
    build(a.assets,a.compiler,a.cross,a.output,scene_bloom=a.scene_bloom)
