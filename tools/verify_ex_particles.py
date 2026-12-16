"""Audit native EX manifests and every compressed geometry section against the JP roster."""

import argparse
import csv
import gzip
import hashlib
import json
import struct
from pathlib import Path


def audit(directory, roster):
    rows = []
    for student in roster:
        phases = [
            (c["shot"]["id"], "特写", c) for c in student["cutins"] if c.get("shot")
        ]
        for ident, kind, phase in phases:
            file = directory / (ident + "-native.json")
            row = [student["id"], student["zh"], kind, phase["source"], ident]
            if not file.is_file():
                rows.append(row + ["未生成", 0, 0, 0, 0, 0, 0, 0])
                continue
            data = json.loads(file.read_text())
            tracks, chunks = data["tracks"], data["chunks"]
            if not tracks:
                rows.append(
                    row
                    + [
                        "无可绘制轨",
                        0,
                        0,
                        0,
                        0,
                        0,
                        0,
                        len(data.get("unresolvedMaterials", {})),
                    ]
                )
                continue
            frame = 0
            size = 0
            active = set()
            materials = data["materials"]
            for track in tracks:
                if track["material"] not in materials:
                    raise ValueError(f"{ident}: absent material")
            for tex in data["textures"].values():
                if not (directory / tex["file"]).is_file():
                    raise ValueError(f"{ident}: absent texture {tex['file']}")
            for chunk in chunks:
                raw = (directory / chunk["file"]).read_bytes()
                sha = hashlib.sha256(raw).hexdigest()[:16]
                if (
                    not chunk["file"].endswith(f"-{sha}.fx.gz")
                    or len(raw) != chunk["bytes"]
                ):
                    raise ValueError(f"{ident}: invalid chunk integrity")
                size += len(raw)
                blob = gzip.decompress(raw)
                offset = struct.unpack_from("<I", blob)[0] + 4
                table = json.loads(blob[4:offset])
                views, frames = table["views"], table["frames"]
                if chunk["start"] != frame or chunk["end"] != frame + len(frames):
                    raise ValueError(f"{ident}: discontinuous frames at {frame}")
                for start, length, dim in views:
                    if (
                        min(start, length) < 0
                        or start % 4
                        or length % 4
                        or not 1 <= dim <= 4
                        or offset + start + length > len(blob)
                    ):
                        raise ValueError(f"{ident}: invalid vertex data")
                for draws in frames:
                    for track, indices, *streams in draws:
                        if (
                            not 0 <= track < len(tracks)
                            or not 0 <= indices < len(views)
                            or len(streams) % 2
                        ):
                            raise ValueError(f"{ident}: invalid draw at {frame}")
                        active.add(track)
                        if any(not 0 <= i < len(views) for i in streams[1::2]):
                            raise ValueError(f"{ident}: invalid stream at {frame}")
                        bindings = dict(zip(streams[::2], streams[1::2]))
                        if (
                            0 not in bindings
                            or views[indices][1] // 4 > tracks[track]["indices"]
                        ):
                            raise ValueError(
                                f"{ident}: index capacity or position is invalid at {frame}"
                            )
                        position_bytes = views[bindings[0]][1]
                        vertex_count, remainder = divmod(position_bytes, 12)
                        if (
                            remainder
                            or not 0 < vertex_count <= tracks[track]["vertices"]
                        ):
                            raise ValueError(
                                f"{ident}: invalid vertex count at {frame}"
                            )
                        for view in bindings.values():
                            width, remainder = divmod(views[view][1], vertex_count * 4)
                            if remainder or not 1 <= width <= 4:
                                raise ValueError(
                                    f"{ident}: invalid attribute width at {frame}"
                                )
                    frame += 1
            if abs(frame - 1 - phase["duration"] * data["fps"]) > 0.501 or len(
                active
            ) != len(tracks):
                raise ValueError(f"{ident}: wrong duration or unreachable draw track")
            rows.append(
                row
                + [
                    "通过",
                    frame,
                    len(tracks),
                    sum(t["name"].endswith(" / trail") for t in tracks),
                    len(materials),
                    sum(d.get("shading") == "scene-albedo" for d in materials.values()),
                    size,
                    len(data.get("unresolvedMaterials", {})),
                ]
            )
    return rows


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("directory", "roster", "report"):
        p.add_argument(arg, type=Path)
    args = p.parse_args()
    rows = audit(args.directory, json.loads(args.roster.read_text()))
    with args.report.open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f, delimiter="\t")
        w.writerow(
            [
                "日服ID",
                "角色",
                "阶段",
                "原动作",
                "资源ID",
                "校验",
                "采样帧",
                "绘制轨",
                "拖尾轨",
                "材质",
                "基础色近似材质",
                "几何压缩字节",
                "未转换材质数",
            ]
        )
        w.writerows(rows)
    print(
        len(rows),
        "indexed phases,",
        sum(row[5] == "通过" for row in rows),
        "verified native packs",
    )
