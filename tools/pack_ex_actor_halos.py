"""Pack original actor particles recorded by ExActorHaloCapture for each camera and cast."""

import argparse
import hashlib
import json
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from build_ex_particle_layers import publish_bytes
from pack_native_ex import pack_capture


def pack_job(args):
    job, work, output = args
    actor = job["actor"]
    shot = "halo-" + actor + "-" + job["shot"]
    bindings = json.loads((work / actor / "bindings.json").read_bytes())
    shared = f"halo-{actor}-materials.json"
    materials = json.loads((output / shared).read_bytes())["materials"]
    pose = Path(job["pose"]).read_bytes()
    if len(pose) != (round(job["duration"] * 60) + 1) * 40:
        raise ValueError("Wrong mount length for " + shot)
    mount = "halo-mount-" + hashlib.sha256(pose).hexdigest()[:20] + ".bin"
    publish_bytes(output / mount, pose, immutable=True)

    def binding(name, material, slot):
        source, key = bindings[name][slot]
        if source != material:
            raise ValueError(f"{shot}: expected {source}, got {material}")
        return key.rsplit(":", 1)

    pack_capture(Path(job["destination"]).parent, output, shot, binding,
                 shared=(shared, materials), mount=mount)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("jobs", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--resume", action="store_true")
    a = parser.parse_args()
    jobs = json.loads(a.jobs.read_bytes())["jobs"]
    tasks = [(j, a.jobs.parent, a.output) for j in jobs if Path(j["destination"]).is_file()
             and not (a.resume and (a.output / f"halo-{j['actor']}-{j['shot']}-native.json").exists())]
    with ProcessPoolExecutor(a.workers) as pool:
        list(pool.map(pack_job, tasks))
