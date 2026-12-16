"""Read bind transforms only. Never include geometry or textures in a motion pack."""
from collections import defaultdict
import gzip
import json
from pathlib import Path
import re
import struct
import zlib

import UnityPy

LIMB = re.compile(r"^Bip00([1-9])[ _](Head|Pelvis|[LR][ _](?:Hand|Foot))$", re.I)
TRS = ("translation", "rotation", "scale")


def components(v, fields="xyz"):
    return [v[k] for k in fields]


def tree(nodes, root):
    stack = [(root, ())]
    while stack:
        node, path = stack.pop()
        path = path + (nodes[node].get("name", ""),)
        yield node, path
        stack.extend((i, path) for i in nodes[node].get("children", []))


def glb_document(path):
    if path.suffix == ".gz":
        with gzip.open(path) as f:
            return json.load(f)
    with path.open("rb") as f:
        magic, version, _, length, kind = struct.unpack("<4sIII4s", f.read(20))
        if magic != b"glTF" or version != 2 or kind != b"JSON":
            raise ValueError(f"Not a GLB: {path}")
        return json.loads(f.read(length))


def model_documents(directory):
    # The alternative inventory format stores GLB JSON chunks in catalog order.
    index = directory / "catalog.json"
    if index.exists():
        sources = [(row["id"], directory / "glb_meta" / f"{i:03d}.json.gz")
                   for i, row in enumerate(json.loads(index.read_text()))]
    else:
        sources = [(path.stem, path) for path in sorted(directory.glob("*.glb"))]
    for model, path in sources:
        yield model, glb_document(path)


def model_rigs(directory):
    for model, doc in model_documents(directory):
        for node in doc["scenes"][doc.get("scene", 0)]["nodes"]:
            source = doc["nodes"]
            if not any(LIMB.match(p[-1]) for _, p in tree(source, node)):
                continue
            nodes = {i: {k: v for k, v in source[i].items() if k in (*TRS, "children", "name")}
                     for i, _ in tree(source, node)}
            yield compact(nodes, node, model)


def compact(source, root, model=None):
    order = [j for j, _ in tree(source, root)]
    ids = {j: i for i, j in enumerate(order)}
    nodes = []
    for j in order:
        item = dict(source[j])
        if "children" in item:
            item["children"] = [ids[k] for k in item["children"]]
        nodes.append(item)
    return dict(nodes=nodes, model=model)


def prefab_rigs(file, marker=LIMB):
    """Extract a hierarchy per Animator. An animation path is relative to its Animator."""
    env = UnityPy.load(file.read_bytes())
    result = []
    for asset in env.assets:
        names = {k: o.peek_name() for k, o in asset.objects.items() if o.type.name == "GameObject"}
        if not any(marker.match(n or "") for n in names.values()):
            continue
        source, parent, by_go = {}, {}, {}
        for i, obj in asset.objects.items():
            if obj.type.name != "Transform":
                continue
            t = obj.read_typetree()
            go = t["m_GameObject"]["m_PathID"]
            by_go[go] = i
            parent[i] = t["m_Father"]["m_PathID"]
            p = components(t["m_LocalPosition"])
            q = components(t["m_LocalRotation"], "xyzw")
            source[i] = dict(name=names[go], translation=[-p[0], *p[1:]],
                             rotation=[q[0], -q[1], -q[2], q[3]],
                             scale=components(t["m_LocalScale"]),
                             children=[child["m_PathID"] for child in t["m_Children"]])
        for node in source.values():
            node["children"] = [j for j in node["children"] if j in source]
        roots = set()
        for o in asset.objects.values():
            if o.type.name == "Animator":
                i = by_go.get(o.read_typetree()["m_GameObject"]["m_PathID"])
                if i is not None:
                    roots.add(i)
        for k, n in source.items():
            if n["name"].lower() == "bone_root" and parent[k] in source:
                roots.add(parent[k])
            if not marker.match(n["name"]):
                continue
            while k not in roots and parent[k] in source:
                k = parent[k]
            roots.add(k)
        for root in sorted(roots):
            if not any(marker.match(p[-1]) for _, p in tree(source, root)):
                continue
            rig = compact(source, root)
            # The scene placement is not part of the rest pose.
            for key in TRS:
                rig["nodes"][0].pop(key, None)
            result.append(rig)
    return result


def alias(name):
    return re.sub(r"[^a-z0-9]", "", name.lower())


def root_name(nodes):
    return re.sub(r"_mesh$", "", nodes[0]["name"].lower()).removeprefix("sccutscene_")


def prepare_rigs(rigs):
    """Pre-index rigs by the six joints; do not mix limbs from multiple actors."""
    paths, candidates, joint_keys = [], defaultdict(set), {}
    for i, rig in enumerate(rigs):
        nodes = rig["nodes"]
        bindings, limbs = {}, defaultdict(dict)
        for j, parts in tree(nodes, 0):
            found = LIMB.match(parts[-1])
            # Paths may omit the outer prefab and unanimated wrapper nodes.
            for k in range(len(parts)):
                h = zlib.crc32("/".join(parts[k:]).encode())
                if h in bindings and bindings[h] != j:
                    bindings[h] = None
                else:
                    bindings[h] = j
                if found:
                    limb = found[2].lower().replace(" ", "_")
                    limbs[found[1]][h] = limb
                    joint_keys[h] = limb
        bindings = {k: v for k, v in bindings.items() if v is not None}
        paths.append((bindings, limbs, root_name(nodes)))
        for number, keys in limbs.items():
            for h in keys:
                if h in bindings:
                    candidates[h].add((i, number))
    return paths, candidates, joint_keys


def match_rig(rigs, index, hashes, name, requested=None):
    paths, candidates, joint_keys = index
    hashes = set(hashes) - {0}
    available = defaultdict(set)
    for h in hashes & joint_keys.keys():
        for identity in candidates[h]:
            available[identity].add(joint_keys[h])
    # Keep a coherent body in multi-body and mounted clips. Prefer an original
    # studio rig when all core transforms match. Raw prefabs fill coverage gaps.
    best = None
    token = "_" + name.lower() + "_"
    for (i, body), joints in available.items():
        if len(joints) != 6:
            continue
        bindings, _, root = paths[i]
        model = rigs[i]["model"]
        count = len(hashes & bindings.keys())
        owner = bool(root and "_" + root + "_" in token)
        exact = bool(model and (model == requested if requested else owner))
        score = (exact and count >= .82 * len(hashes) and body == "1", count,
                 owner, body == "1", bool(model), -len(bindings), -i, -int(body))
        if best is None or score > best[0]:
            best = score, i, body
    if not best:
        return None
    _, i, body = best
    rig = rigs[i]
    bindings, _, root = paths[i]
    mapping = {h: bindings[h] for h in hashes if h in bindings}
    nodes = rig["nodes"]
    if body != "1":
        def swap(m):
            return "Bip001" if m[1] == body else "Bip00" + body
        pattern = re.compile(r"^Bip00([1" + body + r"])(?=$|[_. ])", re.I)
        nodes = [dict(node, name=pattern.sub(swap, node["name"])) for node in nodes]
    # A substitute skeleton is never advertised as the original cast.
    owner = bool(rig["model"] and body == "1" and
                 (rig["model"] == requested if requested else "_" + root + "_" in token))
    return nodes, mapping, rig["model"] if owner else None, root
