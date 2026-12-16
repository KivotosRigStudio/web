"""Retain original mesh vertex and index data in the offline Unity capture inputs."""
import os
import tempfile
from functools import lru_cache
from pathlib import Path

import UnityPy
from UnityPy.helpers.ResourceReader import get_resource_data


@lru_cache(maxsize=None)
def readable_capture_bundle(source: Path, cache: Path) -> Path:
    # JP bundle filenames contain their source content hash. The cache belongs to
    # the capture workspace. The downloaded game bundles always remain immutable.
    result = cache / source.name
    if result.is_file():
        return result
    env = UnityPy.load(str(source))
    changed = False
    for obj in env.objects:
        if obj.type.name != "Mesh":
            continue
        mesh = obj.read_typetree()
        stream = mesh.get("m_StreamData")
        if mesh["m_IsReadable"] and not (stream and stream["size"]):
            continue
        if stream and stream["path"] and stream["size"]:
            # AssetBundle meshes can be streamed straight to the GPU. A readable
            # flag alone leaves CombineMeshes without the streamed vertex payload.
            data = get_resource_data(stream["path"], obj.assets_file, stream["offset"], stream["size"])
            if len(data) != stream["size"]:
                raise ValueError(f"Truncated vertex data in {source.name}: {mesh['m_Name']}")
            mesh["m_VertexData"]["m_DataSize"] = data
            stream.update(offset=0, size=0, path="")
        mesh["m_IsReadable"] = True
        mesh["m_KeepVertices"] = True
        mesh["m_KeepIndices"] = True
        obj.save_typetree(mesh)
        changed = True
    if not changed:
        return source
    cache.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=cache, delete=False) as out:
        temporary = Path(out.name)
        try:
            out.write(env.file.save(packer="lz4"))
        except BaseException:
            temporary.unlink(missing_ok=True)
            raise
    try:
        os.replace(temporary, result)
    finally:
        temporary.unlink(missing_ok=True)
    return result


def stage_capture_bundle(source: Path, target: Path, cache: Path):
    prepared = readable_capture_bundle(source, cache)
    if target.is_file() and target.samefile(prepared):
        return
    with tempfile.TemporaryDirectory(dir=target.parent) as work:
        staged = Path(work) / target.name
        os.link(prepared, staged)
        os.replace(staged, target)
