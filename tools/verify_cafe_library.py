"""Check every generated model and every catalog motion before web deployment."""
import argparse
import json
import struct
from pathlib import Path


def glb(path):
    data = path.read_bytes()
    sig,version,size,length,kind = struct.unpack_from("<4sIIII",data)
    assert (sig,version,size,kind) == (b"glTF",2,len(data),0x4E4F534A), path
    return json.loads(data[20:20+length])


def verify(directory):
    catalog=json.loads((directory/"index.json").read_bytes())
    assert catalog["version"]==1
    seen=set()
    checked={}
    pairs=0
    synced=0
    items_with_furniture_motion=0
    for item in catalog["items"]:
        assert item["id"] not in seen, item["id"]
        seen.add(item["id"])
        doc=glb(directory/item["model"])
        assert doc["meshes"] and all(m["primitives"] for m in doc["meshes"]), item["id"]
        anim={a["name"]:a for a in doc.get("animations",[])}
        items_with_furniture_motion+=bool(anim)
        # These meshes can look intact in the bind pose even when the whole skin is lost.
        expected = {"2203": {"bone_body"}, "210370": {"bone_drum_stick_l", "bone_drum_stick_r"}}
        bound = {doc["nodes"][joint]["name"] for node in doc["nodes"] if "skin" in node
                 for joint in doc["skins"][node["skin"]]["joints"]}
        assert expected.get(item["id"], set()) <= bound, (item["id"], "missing furniture binding")
        for skin in doc.get("skins",[]):
            acc=doc["accessors"][skin["inverseBindMatrices"]]
            assert acc["type"]=="MAT4" and acc["count"]==len(skin["joints"]),item["id"]
        for n in doc["nodes"]:
            if "skin" not in n:
                continue
            assert n["skin"] < len(doc["skins"]), (item["id"], n["name"])
            for primitive in doc["meshes"][n["mesh"]]["primitives"]:
                attrs = primitive["attributes"]
                for key in ("JOINTS_0", "WEIGHTS_0"):
                    assert attrs.get(key) is not None, (item["id"], n["name"], key)
                    attribute = doc["accessors"][attrs[key]]
                    assert (attribute["type"], attribute["count"]) == (
                        "VEC4", doc["accessors"][attrs["POSITION"]]["count"]
                    ), (item["id"], n["name"], key)
        for m in item["motions"]:
            if name:=m.get("furnitureClip"):
                assert name in anim and anim[name]["channels"],(item["id"],name)
                synced+=1
            key=m["file"]
            if key not in checked:
                data=glb(directory/key)
                nodes=data["nodes"]
                checked[key]={a["name"]:len({c["target"]["node"] for c in a["channels"]
                    if nodes[c["target"]["node"]]["name"].lower().startswith(("bip","root"))})
                    for a in data["animations"]}
            assert checked[key].get(m["clip"],0)>4, (item["id"],m["clip"])
            pairs+=1
    print(f"{len(seen)} models · {pairs} Timeline entries · {len(checked)} individual motion GLBs")
    print(f"{items_with_furniture_motion} animated furniture models · {synced} paired furniture tracks")
    print("Missing motions:",[i["id"] for i in catalog["items"] if not i["motions"]])


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory",type=Path)
    verify(parser.parse_args().directory)
