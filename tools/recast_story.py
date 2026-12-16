"""Match standalone takes to the Director that owns the most of their source frames."""
from collections import defaultdict

# The cut-in archive keeps both actor clips and a matching lens for these
# outtakes but has no Director for them. Sample only the relevant set from
# the same sequence. Frame windows are half-open on the original 60 Hz edit.
# B03_01 carries its own separate animated eye and nets.
OUTTAKES = {
    "01_01": ("01a", 0, 134),
    "02_09": ("02a", 856, 986),
    "02_10": ("02a", 856, 986),
    "03_01": ("03a", 0, 150),
    "03_09": ("03a", 482, 584),
    "03_10": ("03a", 482, 584),
    "03_11": ("03a", 584, 726),
    "03_12": ("03a", 726, 824),
    "03_13": ("03a", 1088, 1216),
}


def covered(parts, duration):
    end = count = 0
    for p in sorted(parts, key=lambda p: p["offset"]):
        start = p["offset"]
        stop = min(duration, start + p["span"] * p["speed"])
        count += max(0, stop - max(end, start))
        end = max(end, stop)
    return round(count, 5)


def link_story_sets(actions, scenes):
    candidates = defaultdict(list)
    durations = {a["id"]: a["duration"] for a in actions if a["kind"] == "story"}
    for scene in scenes:
        if scene["kind"] != "story" or not scene.get("background") or not scene.get("camera"):
            continue
        for role in scene["roles"]:
            takes = defaultdict(list)
            for part in role["parts"]:
                if not part.get("hold"):
                    takes[part["action"]].append(part)
            for action, parts in takes.items():
                score = covered(parts, durations[action])
                original = scene["name"].endswith(("_Original", "_Orginal"))
                candidates[action, role["key"]].append((score, original, scene["id"]))
    missing = []
    for action in actions:
        if action["kind"] != "story":
            continue
        options = candidates[action["id"], action["rig"]]
        if not options:
            missing.append(action["id"])
            continue
        action["stage"] = max(options)[2]
    if missing:
        raise ValueError("Story takes without scenery: " + ", ".join(missing))


def link_native_stories(models, actions):
    by_source = {(a["driver"], a["name"].casefold()): a for a in actions
                 if a["kind"] == "story" and a.get("driver")}
    for model in models:
        for clip in model["clips"]:
            same = by_source.get((model["actor"], clip["name"].casefold()))
            if same and abs(clip["duration"] - same["duration"]) < .001:
                clip["story"] = same["id"]
