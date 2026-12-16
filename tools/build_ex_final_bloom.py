"""Translate all five passes of the JP client's terminal bloom."""
import argparse
import json
import struct
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

import UnityPy
from UnityPy.helpers import CompressionHelper

from build_ex_depth_programs import adapt
from build_ex_post_shaders import program_blob


def translate(shader, directory, compiler, cross):
    platform = shader.platforms.index(4)
    data = bytes(shader.compressedBlob)
    segments = [CompressionHelper.decompress_lz4(data[o:o+c], n) for o,c,n in zip(
        shader.offsets[platform], shader.compressedLengths[platform], shader.decompressedLengths[platform], strict=True)]
    stages = []
    for pa in shader.m_ParsedForm.m_SubShaders[0].m_Passes:
        pg = pa.progFragment
        names = {i:n for n,i in pa.m_NameIndices}
        uniforms = {v.m_Index//16:(names[v.m_NameIndex],v.m_ArraySize)
                    for cb in pg.m_CommonParameters.m_ConstantBuffers for v in cb.m_VectorParams}
        textures = {t.m_Index:names[t.m_NameIndex] for t in pg.m_CommonParameters.m_TextureParams}
        blobs = (program_blob(segments, s.m_BlobIndex) for group in pg.m_PlayerSubPrograms for s in group if not s.m_KeywordIndices)
        blob = next(b for b in blobs if b'DXBC' in b)
        start = blob.index(b'DXBC')
        length, = struct.unpack_from('<I', blob, start+24)
        dxbc, spv = directory/'pass.dxbc', directory/'pass.spv'
        dxbc.write_bytes(blob[start:start+length])
        subprocess.run([compiler,'-x','dxbc-tpf','-b','spirv-binary',dxbc,'-o',spv],check=True)
        src = subprocess.check_output([cross,spv,'--es','--version','310','--force-zero-initialized-variables'],text=True)
        src = adapt(src, uniforms, textures)
        stages.append(src.replace('layout(location = 1) in highp vec4 v1;', 'in highp vec4 v1;'))
    if len(stages) != 5:
        raise ValueError('Incomplete MXFinalBloom pass set')
    return stages


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ('assets','compiler','cross','output'):
        parser.add_argument(key,type=Path)
    args = parser.parse_args()
    shaders = (o.read() for o in UnityPy.load(str(args.assets)).objects if o.type.name == 'Shader')
    shader = next(s for s in shaders if s.m_ParsedForm.m_Name == 'Hidden/MXFinalBloom')
    with TemporaryDirectory() as tmp:
        stages = translate(shader,Path(tmp),args.compiler,args.cross)
    args.output.write_text(json.dumps(stages,separators=(',',':'))+'\n')
