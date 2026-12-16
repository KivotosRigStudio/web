"""Build a browser FX layer pack from decoded native prefab, mesh and material data.

Input tables are keyed by serialized file and path ID. The original material
program drives the texture and blend. Only single-burst, stationary emitters
with the supported authored size/color/rotation curves are included.
"""

import argparse
from pathlib import Path
import json, base64, io, numpy as np
from PIL import Image
from scipy.spatial.transform import Rotation

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("input", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()
p = args.input
out = args.output


def db(n):
    return json.load(open(p / (n + ".json")))


nodes, mats, texs, meshes, programs = map(
    db, ["components", "materials", "textures", "meshes", "programs"]
)


def vec(d):
    return list(d.values())


def matrix(tr):
    m = np.eye(4)
    m[:3, :3] = (
        Rotation.from_quat(vec(tr["m_LocalRotation"])).as_matrix()
        * np.array(vec(tr["m_LocalScale"]))[None, :]
    )
    m[:3, 3] = vec(tr["m_LocalPosition"])
    parent = nodes.get(tr["m_Father"])
    return matrix(parent["fields"]) @ m if parent else m


def meshdata(key):
    text = (p / meshes[key]["file"]).read_text().splitlines()
    # OBJ export reflects X for its right-handed mesh. Here shader positions are in native camera space.
    pos = [
        [a * -1, b, c]
        for a, b, c in (map(float, l[2:].split()) for l in text if l.startswith("v "))
    ]
    uv = [list(map(float, l[3:].split())) for l in text if l.startswith("vt ")]
    idx = [
        int(v.split("/")[0]) - 1
        for l in text
        if l.startswith("f ")
        for v in l[2:].split()
    ]
    return np.array(pos), uv, idx


def shader(source):
    v, f = source.split("#ifdef FRAGMENT\n")

    def clean(text):
        return (
            text.removeprefix("#ifdef VERTEX\n")
            .removeprefix("#version 300 es\n")
            .rstrip()
            .removesuffix("#endif")
            .strip()
            .replace(
                "#define HLSLCC_ENABLE_UNIFORM_BUFFERS 1",
                "#define HLSLCC_ENABLE_UNIFORM_BUFFERS 0",
            )
            .replace(
                "#define UNITY_SUPPORTS_UNIFORM_LOCATION 1",
                "#define UNITY_SUPPORTS_UNIFORM_LOCATION 0",
            )
        )

    return {"vertex": clean(v), "fragment": clean(f)}


layers = []
materials = {}
textures = {}
for k, obj in nodes.items():
    if obj["type"] != "ParticleSystem":
        continue
    fx = obj["fields"]
    go = nodes[fx["m_GameObject"]]["fields"]
    if go["m_Name"] not in (
        "black_background",
        "scroll_line (1)",
        "tran_backup",
        "flare",
    ):
        continue
    cs = {
        nodes[i["component"]]["type"]: nodes[i["component"]]["fields"]
        for i in go["m_Component"]
    }
    tr = cs["Transform"]
    r = cs["ParticleSystemRenderer"]
    ini = fx["InitialModule"]
    em = fx["EmissionModule"]
    assert (
        len(em["m_Bursts"]) == 1
        and em["m_Bursts"][0]["countCurve"]["scalar"] == 1
        and ini["startSpeed"]["scalar"] == 0
    )
    assert fx["scalingMode"] == 1 or all(
        np.isclose(np.linalg.norm(matrix(tr)[:3, :3], axis=0), vec(tr["m_LocalScale"]))
    )
    if r["m_RenderMode"] == 0:
        pos = np.array([[-0.5, -0.5, 0], [0.5, -0.5, 0], [0.5, 0.5, 0], [-0.5, 0.5, 0]])
        uv = [[0, 0], [1, 0], [1, 1], [0, 1]]
        idx = [0, 1, 2, 0, 2, 3]
    else:
        pos, uv, idx = meshdata(r["m_Mesh"])
    original = pos.copy()
    pos = Rotation.from_euler("z", -ini["startRotation"]["scalar"]).apply(pos)
    pos = pos * ini["startSize"]["scalar"]
    transform = matrix(tr)
    pos = pos @ transform[:3, :3].T + transform[:3, 3]
    mat = mats[r["m_Materials"][0]]
    name = mat["m_Name"]
    props = mat["m_SavedProperties"]
    if name not in materials:
        program = programs[mat["m_Shader"]]
        source = (p / program["variants"][0]).read_text()
        blend = json.load(
            open(p / "shaders" / (program["name"].replace("/", "_") + ".json"))
        )["m_SubShaders"][0]["m_Passes"][0]["m_State"]["rtBlend0"]
        material = {
            "program": shader(source),
            "floats": dict(props["m_Floats"]),
            "vectors": {n: vec(v) for n, v in props["m_Colors"]},
            "textures": {},
            "sourceBlend": int(blend["srcBlend"]["val"]),
            "destBlend": int(blend["destBlend"]["val"]),
        }
        for n, v in props["m_TexEnvs"]:
            if not v["m_Texture"]:
                shader_data = json.load(
                    open(p / "shaders" / (program["name"].replace("/", "_") + ".json"))
                )
                default = next(
                    prop["m_DefTexture"]["m_DefaultName"]
                    for prop in shader_data["m_PropInfo"]["m_Props"]
                    if prop["m_Name"] == n
                )
                assert default in ("white", "black")
                color = Image.new("RGBA", (1, 1), default)
                buf = io.BytesIO()
                color.save(buf, format="PNG")
                tid = "builtin-" + default
                textures[tid] = {
                    "source": "data:image/png;base64,"
                    + base64.b64encode(buf.getvalue()).decode(),
                    "wrapU": 0,
                    "wrapV": 0,
                    "filter": 1,
                }
                material["textures"][n] = tid
                material["vectors"][n + "_ST"] = vec(v["m_Scale"]) + vec(v["m_Offset"])
                continue
            tex = texs[v["m_Texture"]]
            tid = tex["name"]
            textures[tid] = {
                "source": "data:image/png;base64,"
                + base64.b64encode((p / tex["file"]).read_bytes()).decode(),
                "wrapU": tex["sampler"]["m_WrapU"],
                "wrapV": tex["sampler"]["m_WrapV"],
                "filter": tex["sampler"]["m_FilterMode"],
            }
            material["textures"][n] = tid
            material["vectors"][n + "_ST"] = vec(v["m_Scale"]) + vec(v["m_Offset"])
        materials[name] = material
    col = ini["startColor"]["maxColor"]
    assert ini["startColor"]["minMaxState"] == 0
    rgb = [[0, 1, 1, 1], [1, 1, 1, 1]]
    alpha = [[0, 1], [1, 1]]
    if fx["ColorModule"]["enabled"]:
        grad = fx["ColorModule"]["gradient"]["maxGradient"]
        rgb = [
            [grad["ctime" + str(j)] / 65535, *vec(grad["key" + str(j)])[:3]]
            for j in range(grad["m_NumColorKeys"])
        ]
        alpha = [
            [grad["atime" + str(j)] / 65535, grad["key" + str(j)]["a"]]
            for j in range(grad["m_NumAlphaKeys"])
        ]
    layers.append(
        {
            "name": go["m_Name"],
            "material": name,
            "start": fx["startDelay"]["scalar"] + em["m_Bursts"][0]["time"],
            "life": ini["startLifetime"]["scalar"],
            "color": vec(col),
            "rgb": rgb,
            "alpha": alpha,
            "positions": pos.round(7).flatten().tolist(),
            "uv": np.array(uv).flatten().tolist(),
            "indices": idx,
            "sort": r["m_SortingFudge"],
        }
    )
    parent = nodes[nodes[tr["m_Father"]]["fields"]["m_GameObject"]]["fields"]["m_Name"]
    if parent.endswith("BG_02"):
        layers[-1]["start"] += 47 / 30
    if go["m_Name"] == "flare":
        # Native Size over Lifetime uses Hermite interpolation of the imported curve.
        from scipy.interpolate import CubicHermiteSpline

        curve = fx["SizeModule"]["curve"]
        keys = curve["maxCurve"]["m_Curve"]
        assert all(k["weightedMode"] == 0 for k in keys)

        def evaluate(u):
            j = next(
                (j for j in range(len(keys) - 1) if keys[j + 1]["time"] >= u),
                len(keys) - 2,
            )
            a, b = keys[j : j + 2]
            return (
                float(
                    CubicHermiteSpline(
                        [a["time"], b["time"]],
                        [a["value"], b["value"]],
                        [a["outSlope"], b["inSlope"]],
                    )(np.clip(u, a["time"], b["time"]))
                )
                * curve["scalar"]
            )

        life = layers[-1]["life"]
        times = np.linspace(0, life, round(life * 120) + 1)
        frames = []
        for t in times:
            size = ini["startSize"]["scalar"] * evaluate(t / life)
            angle = (
                ini["startRotation"]["scalar"]
                + fx["RotationModule"]["curve"]["scalar"] * t
            )
            geometry = original + np.array(vec(r["m_Pivot"]))
            rotated = Rotation.from_euler("z", -angle).apply(geometry)
            frames.append(
                rotated * size * np.linalg.norm(transform[:3, :3], axis=0)
                + transform[:3, 3]
            )
        layers[-1]["sampledPositions"] = base64.b64encode(
            np.asarray(frames, dtype="<f4").tobytes()
        ).decode()
out.write_text(
    json.dumps(
        {"layers": layers, "materials": materials, "textures": textures},
        separators=(",", ":"),
    )
)
print([(l["name"], l["start"], l["life"], l["positions"][:3]) for l in layers])
