"""Run the Unity editor on prepared cut-ins and package the successful native passes."""

import argparse
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path


def run(args):
    jobs = sorted(
        p.parent.resolve()
        for p in args.input.glob("*/capture.json")
        if p.parent.name in args.shots or not args.shots
    )
    report = {}
    for begin in range(0, len(jobs), 5):
        batch = jobs[begin : begin + 5]
        ready = [
            job
            for job in batch
            if args.refresh or not (args.output / (job.name + "-native.json")).exists()
        ]
        pending = [
            job
            for job in ready
            if args.refresh or not (job / "particles.exfx").exists()
        ]
        prior = {
            p: (p / "particles.exfx").stat().st_mtime_ns
            if (p / "particles.exfx").exists()
            else 0
            for p in pending
        }
        if pending:
            with tempfile.TemporaryDirectory() as temp:
                plan = Path(temp) / "jobs.txt"
                plan.write_text("\n".join(map(str, pending)))
                log = args.logs / (pending[0].name + ".log")
                cmd = [
                    str(args.editor),
                    "-batchmode",
                    "-projectPath",
                    str(args.project.resolve()),
                    "-executeMethod",
                    "ExCaptureBatch.Run",
                    "-quit",
                    "-logFile",
                    str(log.resolve()),
                ]
                try:
                    subprocess.run(
                        cmd,
                        env={**os.environ, "BA_EX_JOBS": str(plan)},
                        timeout=480,
                        check=False,
                    )
                except subprocess.TimeoutExpired:
                    print("Timed out", pending[0].name, flush=True)
        for job in ready:
            raw = job / "particles.exfx"
            if (
                not raw.exists()
                or job in prior
                and raw.stat().st_mtime_ns == prior[job]
            ):
                report[job.name] = "capture failed"
                continue
            cmd = [
                sys.executable,
                str(Path(__file__).with_name("pack_native_ex.py")),
                str(job),
                str(args.bundles),
                str(args.output),
                job.name,
            ]
            with (args.logs / (job.name + ".pack.log")).open("w") as log:
                try:
                    ret = subprocess.run(
                        cmd,
                        stdout=log,
                        stderr=subprocess.STDOUT,
                        timeout=240,
                        check=False,
                    )
                    report[job.name] = (
                        "packed" if ret.returncode == 0 else "pack failed"
                    )
                except subprocess.TimeoutExpired:
                    report[job.name] = "pack timed out"
        print(
            "batch",
            begin + len(batch),
            len(jobs),
            {p.name: report.get(p.name, "already packed") for p in batch},
            flush=True,
        )
        (args.logs / "batch-results.json").write_text(json.dumps(report, indent=1))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("editor", "project", "input", "bundles", "output", "logs"):
        p.add_argument(arg, type=Path)
    p.add_argument("shots", nargs="*")
    p.add_argument(
        "--refresh",
        action="store_true",
        help="Recapture after updating source dependencies; preserve the previous pack on failure.",
    )
    args = p.parse_args()
    args.logs.mkdir(parents=True, exist_ok=True)
    run(args)
