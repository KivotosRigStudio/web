"""Extract the default LDR color-grading LUT builder from the JP player."""
import argparse
import json
import struct
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

import UnityPy
from UnityPy.helpers import CompressionHelper

from build_ex_depth_programs import adapt
from build_ex_post_shaders import extra_registers, program_blob


def build(assets, compiler, cross, output):
    shaders = (o.read() for o in UnityPy.load(str(assets)).objects if o.type.name == "Shader")
    shader = next(s for s in shaders if s.m_ParsedForm.m_Name.endswith("/LutBuilderLdr"))
    platform = shader.platforms.index(4)
    data = bytes(shader.compressedBlob)
    segments = [CompressionHelper.decompress_lz4(data[o:o+c], n) for o,c,n in zip(
        shader.offsets[platform], shader.compressedLengths[platform], shader.decompressedLengths[platform], strict=True)]
    shader_pass, = shader.m_ParsedForm.m_SubShaders[0].m_Passes
    pg = shader_pass.progFragment
    names = {index:name for name,index in shader_pass.m_NameIndices}
    registers = {v.m_Index//16:(names[v.m_NameIndex], v.m_ArraySize)
                 for cb in pg.m_CommonParameters.m_ConstantBuffers for v in cb.m_VectorParams}
    textures = {t.m_Index:names[t.m_NameIndex] for t in pg.m_CommonParameters.m_TextureParams}
    for group, params in zip(pg.m_PlayerSubPrograms, pg.m_ParameterBlobIndices, strict=True):
        for sub, param in zip(group, params, strict=True):
            if sub.m_KeywordIndices:
                continue
            blob = program_blob(segments, sub.m_BlobIndex)
            start = blob.find(b'DXBC')
            if start < 0:
                continue
            length, = struct.unpack_from('<I', blob, start+24)
            with TemporaryDirectory() as tmp:
                dxbc, spv = Path(tmp)/'pass.dxbc', Path(tmp)/'pass.spv'
                dxbc.write_bytes(blob[start:start+length])
                subprocess.run([compiler, '-x', 'dxbc-tpf', '-b', 'spirv-binary', dxbc, '-o', spv], check=True)
                src = subprocess.check_output([cross, spv, '--es', '--version', '310', '--force-zero-initialized-variables'], text=True)
            registers.update({i:(name, 0) for i,name in extra_registers(program_blob(segments, param))})
            src = adapt(src, registers, textures)
            # GLSL ES 3.00 has boolean vector selection for floats only.
            mask = 'highp uvec3 bitMask(bvec3 b) { return uvec3(b.x ? ~0u : 0u, b.y ? ~0u : 0u, b.z ? ~0u : 0u); }'
            src = src.replace('precision highp int;', 'precision highp int;\n' + mask)
            src = src.replace('mix(uvec3(0u), uvec3(4294967295u), ', 'bitMask(')
            output.write_text(json.dumps(src) + '\n')
            return
    raise ValueError('Missing JP LDR LUT builder')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ('assets','compiler','cross','output'):
        parser.add_argument(key,type=Path)
    args = parser.parse_args()
    build(args.assets,args.compiler,args.cross,args.output)
