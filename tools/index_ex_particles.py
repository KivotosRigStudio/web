"""Register only native EX stages with nonempty geometry and complete downloadable chunks."""

import argparse
import json
from pathlib import Path


def index(directory, destination):
    shots = []
    for path in sorted(directory.glob("*-native.json")):
        pack = json.loads(path.read_text())
        files = [c["file"] for c in pack.get("chunks", [])] or [pack.get("file")]
        if pack["tracks"] and all(f and (directory / f).is_file() for f in files):
            shots.append(path.name.removesuffix("-native.json"))
    destination.write_text(json.dumps(shots, indent=1) + "\n")
    return shots


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    print(len(index(args.directory, args.destination)), "native EX stages")
