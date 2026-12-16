"""Convert the JP camera-only motion blur variants used by its cut-in volume tracks."""
import argparse
import json
import re
import struct
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

import UnityPy
from UnityPy.helpers import CompressionHelper

from build_ex_depth_programs import adapt
from build_ex_post_shaders import program_blob

def build(assets, compiler, cross, output):
    result = {}
    env = UnityPy.load(str(assets))
    with TemporaryDirectory() as tmp:
        for obj in env.objects:
            if obj.type.name != 'Shader':
                continue
            shader = obj.read()
            if not shader.m_ParsedForm.m_Name.endswith('/CameraMotionBlur'):
                continue
            ix = shader.platforms.index(4)
            data = bytes(shader.compressedBlob)
            segments = [CompressionHelper.decompress_lz4(data[o:o+c],n) for o,c,n in zip(
                shader.offsets[ix],shader.compressedLengths[ix],shader.decompressedLengths[ix],strict=True)]
            for pa in shader.m_ParsedForm.m_SubShaders[0].m_Passes:
                name = pa.m_State.m_Name
                if not name.startswith('Camera Motion Blur - '):
                    continue
                prog=pa.progFragment
                names={i:n for n,i in pa.m_NameIndices}
                samplers={t.m_Index:names[t.m_NameIndex] for t in prog.m_CommonParameters.m_TextureParams}
                registers={}
                matrices={}
                for cb in prog.m_CommonParameters.m_ConstantBuffers:
                    for vector in cb.m_VectorParams:
                        prop = names[vector.m_NameIndex]
                        if prop in ('_Intensity','_Clamp'):
                            if vector.m_Index % 16 != (0 if prop=='_Intensity' else 4):
                                raise ValueError('Unexpected packed motion parameter')
                            prop='motionSettings'
                        registers[vector.m_Index//16]=(prop,0)
                    matrices.update({v.m_Index//16:names[v.m_NameIndex] for v in cb.m_MatrixParams})
                for group in prog.m_PlayerSubPrograms:
                    for sub in group:
                        if sub.m_KeywordIndices:
                            continue
                        blob=program_blob(segments,sub.m_BlobIndex)
                        start=blob.find(b'DXBC')
                        if start<0:
                            continue
                        n,=struct.unpack_from('<I',blob,start+24)
                        dx,sp=Path(tmp)/'pass.dxbc',Path(tmp)/'pass.spv'
                        dx.write_bytes(blob[start:start+n])
                        subprocess.run([compiler,'-x','dxbc-tpf','-b','spirv-binary',dx,'-o',sp],check=True)
                        src=subprocess.check_output([cross,sp,'--es','--version','310','--force-zero-initialized-variables'],text=True)
                        for base,uniform in matrices.items():
                            for j in range(4):
                                src=src.replace(f'cb0_0._m0[{base+j}u]',f'{uniform}[{j}]')
                        src=adapt(src,registers,samplers)
                        src=src.replace('layout(location = 1) in highp vec4 v1;', 'in highp vec4 v1;')
                        # Keep UVs in the original top-left convention within the program.
                        src=src.replace('texture(', 'readMotionTexture(')
                        helper='highp vec4 readMotionTexture(highp sampler2D s, highp vec2 uv, highp float bias) {return texture(s,vec2(uv.x,1.-uv.y),bias);}'
                        src=src.replace('void main()', '\n'.join(f'uniform highp mat4 {u};' for u in matrices.values())+'\n'+helper+'\nvoid main()')
                        result[name]=src
    if len(result)!=3:
        raise ValueError('Missing camera motion quality levels')
    output.write_text(json.dumps(result,sort_keys=True,separators=(',',':'))+'\n')

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    for key in ('assets','compiler','cross','output'):
        p.add_argument(key,type=Path)
    a=p.parse_args()
    build(a.assets,a.compiler,a.cross,a.output)
