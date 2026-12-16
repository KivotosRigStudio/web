"""Copy the body animation's mouth-atlas selection events to the cut-in play clock."""

import argparse
import csv
import json
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from build_jp_ex import build


def collect(job):
    row, directory = job
    return row[0], build((row, directory, None, None), events_only=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("index", "bundles", "roster", "output"):
        parser.add_argument(key, type=Path)
    args = parser.parse_args()
    roster = json.loads(args.roster.read_bytes())
    with args.index.open() as f:
        rows = list(csv.reader(f, delimiter="\t"))[1:]
    with ProcessPoolExecutor(max_workers=3) as pool:
        by_student = dict(pool.map(collect, ((row, args.bundles) for row in rows)))
    result = {}
    for student in roster:
        for clip in student["cutins"]:
            if clip.get("shot"):
                keys = by_student[student["id"]][clip["name"]]
                if keys:
                    result[clip["shot"]["id"]] = keys
    args.output.write_text(json.dumps(result, separators=(",", ":")) + "\n")
    print(f"{len(result)} cut-ins, {sum(map(len, result.values()))} atlas events")
