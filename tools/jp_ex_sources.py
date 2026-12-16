"""Resolve a JP cut-in's native ControlPlayableAsset timing and donor attachment points."""

import argparse
import csv
import json
import re
from functools import lru_cache
from pathlib import Path

import UnityPy
from UnityPy.helpers import CompressionHelper


def cab_index(directory):
    """Index UnityFS directory blocks without decompressing texture and animation payloads."""
    import struct

    result = {}
    for path in directory.glob("*.bundle"):
        with path.open("rb") as stream:
            header = stream.read(256)
            if not header.startswith(b"UnityFS\0"):
                continue
            version = struct.unpack_from(">I", header, 8)[0]
            end = header.index(0, header.index(0, 12) + 1) + 1
            size, compressed, raw, flags = struct.unpack_from(">QIII", header, end)
            offset = end + 20
            if version >= 7:
                offset = (offset + 15) & ~15
            stream.seek(size - compressed if flags & 128 else offset)
            block = stream.read(compressed)
            codec = flags & 63
            if codec in (2, 3):
                block = CompressionHelper.decompress_lz4(block, raw)
            elif codec != 0:
                raise ValueError(
                    f"Unsupported UnityFS directory compression {codec} in {path.name}"
                )
            for name in re.findall(rb"CAB-[0-9a-fA-F]{32}\x00", block):
                result[name[:-1].decode().lower()] = path
    return result


@lru_cache(maxsize=12)
def asset(path):
    return UnityPy.load(str(path)).assets[0]


def reference(f, ptr):
    external = ptr["m_FileID"]
    cab = f.externals[external - 1].path.split("/")[-1] if external else f.name
    return cab.lower(), ptr["m_PathID"]


class Sources:
    def __init__(self, directory):
        self.files = cab_index(directory)
        self.directory = directory
        self.object_path = lru_cache(maxsize=32768)(self.object_path)

    def get(self, f, ptr):
        cab, pid = reference(f, ptr)
        if not pid:
            return None
        dest = (
            f
            if cab == f.name.lower()
            else asset(self.files[cab])
            if cab in self.files
            else None
        )
        return dest.objects.get(pid) if dest else None

    def object_path(self, cab, pid):
        go = asset(self.files[cab]).objects[pid]
        data = go.read_typetree()
        for item in data.get("m_Component", []):
            tr = self.get(go.assets_file, item["component"])
            if not tr or tr.type.name not in ("Transform", "RectTransform"):
                continue
            parent = self.get(tr.assets_file, tr.read_typetree()["m_Father"])
            if parent:
                node = self.get(
                    parent.assets_file, parent.read_typetree()["m_GameObject"]
                )
                if node:
                    return (
                        *self.object_path(node.assets_file.name.lower(), node.path_id),
                        go.peek_name(),
                    )
        return (go.peek_name(),)

    def tracks(self, timeline, directors, fallback=(), donor_names=(), *, include_existing=False):
        controls = []

        def visit(obj, prefix):
            tr = obj.read_typetree()
            children = tr.get("m_Children", [])
            path = [*prefix, tr.get("m_Name", "")]
            if not tr.get("m_Muted"):
                for clip in tr.get("m_Clips", []):
                    slot = self.get(obj.assets_file, clip["m_Asset"])
                    if not slot:
                        continue
                    data = slot.read_typetree()
                    ptr = data.get("prefabGameObject")
                    # A ControlPlayable can toggle an object already in the
                    # scene instead of instantiating an additional prefab.
                    if not ptr or not (ptr["m_PathID"] or (include_existing and data.get("active"))):
                        continue
                    target = self.get(slot.assets_file, ptr)
                    key = data["sourceGameObject"]["exposedName"]
                    paths = {d[key] for d in directors if key in d}
                    if not paths:
                        paths = {d[key] for d in fallback if key in d}
                    donor_paths = {p for p in paths if p[0].lower() in donor_names}
                    if donor_paths:
                        paths = donor_paths
                    if not paths:
                        default = data["sourceGameObject"].get("defaultValue")
                        target_go = default and self.get(slot.assets_file, default)
                        if target_go and target_go.type.name == "GameObject":
                            paths = {
                                self.object_path(
                                    target_go.assets_file.name.lower(),
                                    target_go.path_id,
                                )
                            }
                        # ControlPlayableAsset.CreatePlayable instantiates a prefab with
                        # a null parent whenever Resolve returns null, including named
                        # ExposedReferences missing from the director's reference table.
                        elif not (default and default["m_PathID"]):
                            paths = {("__World__",)}
                    anchors = {p[-1] for p in paths}
                    controls.append(
                        {
                            "track": path,
                            "prefab": target.peek_name() if target else None,
                            "ref": reference(slot.assets_file, ptr),
                            "exposed": key,
                            "anchors": sorted(anchors),
                            "anchorPaths": [list(p) for p in sorted(paths)],
                            "start": clip["m_Start"],
                            "duration": clip["m_Duration"],
                            "clipIn": clip["m_ClipIn"],
                            "speed": clip["m_TimeScale"],
                            "seed": data["particleRandomSeed"],
                            "particles": data["updateParticle"],
                            "nested": data["updateDirector"],
                        }
                    )
            else:
                return
            for child in children:
                visit(self.get(obj.assets_file, child), path)

        for ptr in timeline.read_typetree()["m_Tracks"]:
            visit(self.get(timeline.assets_file, ptr), [])
        return controls

    def student(self, row, cuts, battle=False):
        paths = row[-2].split(" | ")
        groups = {row[4].lower(), *(Path(p).parent.name.lower() for p in paths)}
        groups.discard("timeline")
        for path in paths:
            match = re.match(
                r"(?:fx_)?(.+?)_(?:ex\d|exs_|cut_?in)", Path(path).stem, re.IGNORECASE
            )
            if match:
                groups.add(match[1].lower())
        groups.update(re.sub(r"_0[12]$", "", g) for g in list(groups))
        files = {self.directory / n for n in row[-1].split(" | ")}
        if battle:
            groups.update(
                re.split(r"_exs", c["source"], flags=re.IGNORECASE)[0].lower()
                for c in cuts
            )
            for group in groups:
                files.update(self.directory.glob(f"{group}_ex*-_mxload-timelines-*"))
        for group in groups:
            for pattern in (
                f"character-{group}-_mxload-*",
                f"prolog*-{group}-_mxprolog-*",
                f"{group}_new_ex*_cutin-*",
                f"assets-_mx-characters-{group}-_mxdependency-prefabs-*",
            ):
                files.update(self.directory.glob(pattern))
        timelines, directors, bound_directors = {}, [], {}
        for path in sorted(files):
            if not path.is_file():
                continue
            f = asset(path)
            for obj in f.objects.values():
                if obj.type.name != "PlayableDirector":
                    continue
                d = obj.read_typetree()
                refs = {}
                for key, ptr in d["m_ExposedReferences"]["m_References"]:
                    go = self.get(f, ptr)
                    if go and go.type.name == "GameObject":
                        refs[key] = self.object_path(
                            go.assets_file.name.lower(), go.path_id
                        )
                directors.append(refs)
                bound_directors.setdefault(
                    reference(f, d["m_PlayableAsset"]), []
                ).append(refs)
            for uri, ptr in f.container.items():
                if uri.lower().endswith(".playable"):
                    obj = self.get(
                        f, {"m_FileID": ptr.file_id, "m_PathID": ptr.path_id}
                    )
                    if (
                        obj
                        and obj.type.name == "MonoBehaviour"
                        and "m_Tracks" in obj.read_typetree()
                    ):
                        timelines[Path(uri).stem.lower()] = (uri, obj, path.name)
        schedules = {}
        if battle:
            # Match the animation PPtr itself. A similar EX filename can belong
            # to a projectile preview, an alternate skill or a supporting actor.
            matches = {}
            wanted = {c["source"].lower() for c in cuts}

            def animations(obj):
                data = obj.read_typetree()
                if data.get("m_Muted"):
                    return
                for clip in data.get("m_Clips", []):
                    if clip["m_TimeScale"] <= 0:
                        continue
                    playable = self.get(obj.assets_file, clip["m_Asset"])
                    if playable:
                        ref = playable.read_typetree().get("m_Clip")
                        animation = ref and self.get(playable.assets_file, ref)
                        if animation and animation.type.name == "AnimationClip":
                            yield (
                                animation.peek_name().lower(),
                                [
                                    clip["m_Start"],
                                    clip["m_ClipIn"],
                                    clip["m_Duration"],
                                    clip["m_TimeScale"],
                                ],
                            )
                for ptr in data.get("m_Children", []):
                    yield from animations(self.get(obj.assets_file, ptr))

            for name, entry in timelines.items():
                if "ex" not in name or "cut" in name:
                    continue
                obj = entry[1]
                for track in obj.read_typetree()["m_Tracks"]:
                    for clip_name, span in animations(self.get(obj.assets_file, track)):
                        if clip_name in wanted:
                            matches.setdefault(clip_name, {})[name] = entry
                            schedules.setdefault((clip_name, name), []).append(span)
            timelines = {
                k: next(iter(v.values())) for k, v in matches.items() if len(v) == 1
            }
        result = []
        for cut in cuts:
            uri, obj, bundle = timelines.get(cut["source"].lower(), (None, None, None))
            spans = (
                schedules.get((cut["source"].lower(), Path(uri).stem.lower()), [])
                if uri
                else []
            )
            result.append(
                dict(
                    **({"bodySchedule": sorted(spans)} if battle else {}),
                    source=cut["source"],
                    shot=cut.get("shot", {}).get("id"),
                    uri=uri,
                    bundle=bundle,
                    controls=self.tracks(
                        obj,
                        bound_directors.get(
                            (obj.assets_file.name.lower(), obj.path_id), directors
                        ),
                        directors,
                        groups,
                    )
                    if obj
                    else [],
                )
            )
        return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("bundles", "index", "manifest", "output"):
        parser.add_argument(arg, type=Path)
    parser.add_argument("--battle", action="store_true")
    args = parser.parse_args()
    src = Sources(args.bundles)
    manifest = {s["id"]: s for s in json.loads(args.manifest.read_text())}
    with args.index.open(encoding="utf-8-sig") as file:
        rows = list(csv.reader(file, delimiter="\t"))[1:]
    out = {
        r[0]: src.student(
            r, manifest[r[0]]["battles" if args.battle else "cutins"], args.battle
        )
        for r in rows
    }
    args.output.write_text(json.dumps(out, ensure_ascii=False, indent=1))
