"""Sample stage lights and world-space billboard emitters on the director clock."""
import re
import numpy as np
from recast_scenery import FPS, intervals, key, matrix


def curve(data, phase, mix=.5):
    mode = data["minMaxState"]
    hi, lo = data["scalar"], data["minScalar"]
    def sample(k):
        points = data[k]["m_Curve"]
        return np.interp(phase, [p["time"] for p in points], [p["value"] for p in points]) if points else 1.
    if mode == 3:
        return lo + (hi - lo) * mix
    if mode == 1:
        return hi * sample("maxCurve")
    if mode == 2:
        return hi * ((1 - mix) * sample("minCurve") + mix * sample("maxCurve"))
    return hi


def color(data, phase):
    g = data["maxGradient"]
    out = np.ones((*phase.shape, 4))
    for j, c in enumerate("rgba"):
        n = g["m_NumAlphaKeys" if j == 3 else "m_NumColorKeys"]
        if data["minMaxState"] in (1, 3) and n:
            times = [g[("atime" if j == 3 else "ctime") + str(i)] / 65535 for i in range(n)]
            out[..., j] = np.interp(phase, times, [g["key" + str(i)][c] for i in range(n)])
        else:
            out[..., j] = data["maxColor"][c]
    return out


def births(ps, end, rng):
    emission = ps["EmissionModule"]
    period = max(ps["lengthInSec"], 1 / FPS)
    start = curve(ps["startDelay"], 0)
    if ps["prewarm"] and ps["looping"]:
        start -= period
    times = []
    while start <= end and len(times) < 512:
        for burst in emission["m_Bursts"]:
            for i in range(min(64, max(1, burst["cycleCount"]))):
                when = burst["time"] + i * burst["repeatInterval"]
                if when > period or rng.random() > burst["probability"]:
                    continue
                count = round(curve(burst["countCurve"], when / period, rng.random()))
                times.extend([start + when] * min(64, count))
        rate = curve(emission["rateOverTime"], .5)
        if rate > 0:
            times.extend(start + np.arange(min(512, int(rate * period))) / rate)
        if not ps["looping"]:
            break
        start += period
    return sorted(t for t in times if t <= end)[:512]


class Atmosphere:
    def __init__(self, pack):
        self.pack = pack
        self.lights = []
        self.frames = {}
        self.camera = False
        self.post = []
        self.socket = None
        self.origins = {}

    def volume(self, obj, mask):
        src = self.pack.lib.src
        t = obj.read_typetree()
        if not t.get("sharedProfile") or not t.get("m_Enabled") or not t.get("weight"):
            return
        profile = src.get(obj.assets_file, t["sharedProfile"])
        if not profile:
            return
        names = dict(DepthOfField="dof", Bloom="bloom", ChromaticAberration="chromatic",
                     FilmGrain="grain", Vignette="vignette", ColorAdjustments="color", MotionBlur="motion", MXBlurEffect="mxBlur")
        for ref in profile.read_typetree()["components"]:
            component = src.get(profile.assets_file, ref)
            kind = component and names.get(component.peek_name())
            if not kind:
                continue
            data = component.read_typetree()
            if not data.get("active", True):
                continue
            params = {k:v["m_Value"] for k,v in data.items() if isinstance(v,dict) and v.get("m_OverrideState")}
            if kind == "mxBlur" and "maskTexture" in params:
                tex = src.get(component.assets_file, params.pop("maskTexture"))
                params["storyBlur"] = True
                if tex:
                    params["maskTexture"] = self.pack.lib.image(tex, True)
                else:
                    params["radialFallback"] = True
            self.post.append(dict(kind=kind, active=intervals(mask), priority=t["priority"], params=params))

    def light(self, obj, world, mask, lanes):
        light = obj.read_typetree()
        kind = light["m_Type"]
        # Baked-only lights already contribute through the prefab lightmap.
        if kind not in (0, 1, 2) or light["m_Lightmapping"] == 2:
            return
        active = mask & lanes.get("enabled", bool(light["m_Enabled"]))
        if not active.any():
            return
        rgb = [lanes.get("m_Color." + k, light["m_Color"][k]) for k in "rgb"]
        power = lanes.get("m_Intensity", light["m_Intensity"])
        radius = lanes.get("m_Range", light["m_Range"])
        xyz = -world[:, :3, 2] if kind == 1 else world[:, :3, 3]
        values = np.stack(np.broadcast_arrays(-xyz[:, 0], xyz[:, 1], xyz[:, 2], *rgb, power, radius), axis=1)
        if np.max(values[:, 6]) <= 0:
            return
        self.lights.append(dict(sun=kind == 1, active=intervals(active), samples=self.pack.array(values)))

    def prefab(self, root, world, mask, time):
        src = self.pack.lib.src
        if not root or key(root) not in src.transforms:
            return
        def walk(go, parent, first=False):
            if not first and not go.read_typetree()["m_IsActive"]:
                return
            transform = parent @ matrix(src.transforms[key(go)], {})
            parts = src.parts(go)
            if "Light" in parts:
                self.light(parts["Light"], transform, mask, {})
            if "ParticleSystemRenderer" in parts:
                self.particles(parts, transform, mask, time)
            for child in src.children(go):
                walk(child, transform)
        walk(root, world, True)

    def particles(self, parts, world, mask, time):
        rd = parts["ParticleSystemRenderer"]
        r = rd.read_typetree()
        emitter = self.pack.lib.src.get(rd.assets_file, r["m_GameObject"]).peek_name()
        spark = re.search(r"spark|bokeh|smoke|dust|ember|petal|fire_core|particle|sweat", emitter, re.I)
        mesh = self.pack.lib.src.get(rd.assets_file, r["m_Mesh"]) if r["m_RenderMode"] == 4 else None
        if (not r["m_Enabled"] or not r["m_Materials"] or
                r["m_RenderMode"] not in (0, 1, 2) and not mesh and not (spark and r["m_RenderMode"] == 4)):
            return
        mat = self.pack.lib.src.get(rd.assets_file, r["m_Materials"][0])
        if not mat and not (self.socket and emitter == "Sweet_01"):
            return
        if mat and re.search("screen|blackout|vignette|speedline", mat.peek_name(), re.I):
            return
        props = mat.read_typetree()["m_SavedProperties"] if mat else {"m_TexEnvs": [], "m_Colors": []}
        tex = dict(props["m_TexEnvs"])
        main = next((tex[k] for k in ("_Tex_Main", "_MainTex", "_Main_TexRGBA", "_Texture", "_MainTexRGBA")
                     if k in tex and tex[k]["m_Texture"]["m_PathID"]), None)
        image = main and self.pack.lib.src.get(mat.assets_file, main["m_Texture"])
        distort = bool(mat and "distort" in mat.peek_name().lower())
        if self.socket and (image or emitter in ("white", "Sweet_01")):
            spark = True
        if not spark and not distort and not re.search(r"hit|bulletline|bokeh|spark|dust|star|flare|glow|light|smoke|fire|petal|flower|leaf|snow|particle|feather|ember|twinkle|bubble|debris|shard|flash|aura|splash|pollen|mote|ring|impact|beam", (image.peek_name() if image else "")+" "+mat.peek_name(), re.I):
            return
        ps = parts["ParticleSystem"].read_typetree()
        if not ps["EmissionModule"]["enabled"] or not ps["playOnAwake"]:
            return
        init = ps["InitialModule"]
        rng = np.random.default_rng(int(ps["randomSeed"]) & 0xffffffff)
        time = time * ps["simulationSpeed"]
        births_at = births(ps, time[mask].max(), rng)
        if not births_at:
            return
        tint = dict(props["m_Colors"]).get("_Color", dict(r=1,g=1,b=1,a=1))
        rgba = np.array([tint[k] for k in "rgba"])
        shape = ps["ShapeModule"]
        scale = np.linalg.norm(world[:, :3, 0], axis=1)
        gid = self.pack.geometry(mesh) if mesh and image else None
        if gid is not None and self.pack.meshes[gid]["index"][1] > 30000:
            gid = None
        f = np.flatnonzero(mask)
        for birth in births_at:
            u = (birth / max(.001, ps["lengthInSec"])) % 1
            life = curve(init["startLifetime"], u, rng.random())
            ix = f[(time[f] >= birth - 1e-6) & (time[f] < birth + life)]
            if life <= 0 or not len(ix):
                continue
            age = time[ix] - birth
            phase = age / life
            size = curve(init["startSize"], u, rng.random())
            if ps["SizeModule"]["enabled"]:
                size *= curve(ps["SizeModule"]["curve"], phase, rng.random())
            idx = np.zeros_like(ix) if len(world)==1 else ix if ps["moveWithTransform"] else np.full_like(ix, ix[0])
            width = np.abs(size * scale[idx]) * (.16 if r["m_RenderMode"] == 4 and gid is None else 1)
            if width.max() < .001:
                continue
            direction = np.array([0., 0., 1.])
            offset = np.zeros(3)
            if shape["enabled"]:
                direction = rng.normal(size=3)
                direction /= np.linalg.norm(direction)
                if shape["type"] in (4, 8, 12, 13):
                    offset = rng.uniform(-.5, .5, 3) * [shape["m_Scale"][k] for k in "xyz"]
                    direction = np.array([0., 0., 1.])
                else:
                    offset = direction * shape["radius"]["value"]
            local = offset + age[:, None] * direction * curve(init["startSpeed"], u, rng.random())
            pos = np.einsum("ijk,ik->ij", world[idx, :3, :3], local) + world[idx, :3, 3]
            pos[:, 0] *= -1
            pos[:, 1] -= 4.905 * curve(init["gravityModifier"], u) * age**2
            colors = color(init["startColor"], np.full_like(age,u)) * rgba
            if ps["ColorModule"]["enabled"]:
                colors *= color(ps["ColorModule"]["gradient"], phase)
            use = (colors[:, 3] > .002) & (width > .001)
            if not use.any():
                continue
            angle = curve(init["startRotation"], u, rng.random())
            values = np.column_stack([pos, width, np.full_like(age,angle), colors])
            # A few shared textures are absent from standalone chapter bundles.
            # Reserve a procedural soft sprite for these emitters only.
            file = self.pack.lib.image(image, True) if image else "soft"
            # A burst attached to a face should remain aligned during a swap.
            # Detached smoke and debris retain their birth position.
            attached = self.socket and re.search("eye|head", self.socket[1], re.I)
            binding = self.socket if ps["moveWithTransform"] or attached else None
            if binding and re.search("eye", binding[1], re.I):
                values[:, 8] *= .25
            if binding:
                anchor = self.origins[binding]
                origin = anchor[0 if len(anchor) == 1 else ix, :3, 3]
                values[:, :3] -= origin * [-1,1,1]
            if gid is not None:
                # Preserve the authored basis including non-uniform scale and reflection.
                basis = world[idx, :3, :3] / np.maximum(scale[idx, None, None], 1e-7)
                basis = basis * np.array([-1, 1, 1]) * np.array([-1, 1, 1])[:, None]
                values = np.column_stack([values, basis.transpose(0,2,1).reshape(len(ix),9)])
            frames = self.frames.setdefault((file, self.camera, binding, gid, distort), {})
            for frame, value in zip(ix[use], values[use]):
                row = frames.setdefault(int(frame), [])
                if len(row) < 56:
                    row.append(value)

    def finish(self):
        particles = []
        for (file, camera, binding, gid, distort), frames in self.frames.items():
            rows = [np.column_stack([np.full(len(v), i), v]) for i, v in sorted(frames.items())]
            extra = {}
            if binding:
                role, bone = binding
                extra.update(role=role, bone=bone)
            if gid is not None:
                extra["mesh"] = gid
            if distort:
                extra["distort"] = True
            packed = np.concatenate(rows)
            if gid is not None:
                extra["basis"] = self.pack.array(np.round(packed[:, 10:], 5))
            particles.append(dict(file=file, camera=camera, **extra, samples=self.pack.array(np.round(packed[:, :10], 4))))
        return dict(lights=self.lights, particles=particles, post=sorted(self.post, key=lambda p:p["priority"]))
