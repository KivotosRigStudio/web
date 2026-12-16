"""Sample a JP stage through Unity's runtime light-probe API in linear Play mode."""

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory


def extract(scene, output, project, unity, dependencies):
    with TemporaryDirectory() as temp:
        work = Path(temp)
        manifest = work / "dependencies.txt"
        manifest.write_text("".join(str(p.resolve()) + "\n" for p in dependencies))
        environment = dict(os.environ, BA_EX_STAGE_BUNDLE=str(scene.resolve()),
                           BA_EX_STAGE_DEPENDENCIES=str(manifest), BA_EX_STAGE_RESULT=str(work / "probe.json"))
        subprocess.run([str(unity), "-batchmode", "-projectPath", str(project.resolve()),
                        "-executeMethod", "ExStageAmbient.Run", "-logFile", "-"],
                       env=environment, timeout=240, check=True)
        result = json.loads((work / "probe.json").read_bytes())
    if result["sha256"] != hashlib.sha256(scene.read_bytes()).hexdigest():
        raise ValueError("Unity opened a different stage bundle.")
    values = result["coefficients"]
    if len(values) != 27 or not all(map(math.isfinite, values)) or result["lightProbeCount"] != 0:
        raise ValueError("A standalone cut-in needs a global stage probe with 27 finite coefficients.")
    output.write_text(json.dumps(result, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("scene", "output", "project", "unity"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--dependency", type=Path, action="append", default=[])
    args = parser.parse_args()
    extract(args.scene, args.output, args.project, args.unity, args.dependency)
