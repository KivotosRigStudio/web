"""Extract the active cut-in renderer configuration from the JP player's Unity settings."""

import argparse
import json
import struct
from pathlib import Path

import UnityPy
from UnityPy.helpers.TypeTreeGenerator import TypeTreeGenerator


def pipeline(data, assemblies):
    env = UnityPy.load(
        str(data / "globalgamemanagers"), str(data / "globalgamemanagers.assets")
    )
    player = next(o for o in env.objects if o.type.name == "PlayerSettings")
    # The platform-specific tail varies. The platform-independent prefix ends
    # after the active color space and also contains the product identity.
    node = player._get_typetree_node()
    children = node.m_Children
    end = next(i for i, c in enumerate(children) if c.m_Name == "m_ActiveColorSpace")
    try:
        node.m_Children = children[: end + 1]
        player_settings = player.read_typetree(node, check_read=False)
    finally:
        node.m_Children = children
    gfx = next(o for o in env.objects if o.type.name == "GraphicsSettings")
    quality = next(
        o for o in env.objects if o.type.name == "QualitySettings"
    ).read_typetree()
    level = quality["m_QualitySettings"][quality["m_CurrentQuality"]]
    ref = level["customRenderPipeline"]
    if not ref["m_PathID"]:
        ref = gfx.read_typetree()["m_CustomRenderPipeline"]
    deps = gfx.assets_file.externals
    dependency = Path(deps[ref["m_FileID"] - 1].path).name
    asset = env.get_cab(dependency).objects[ref["m_PathID"]]
    generator = TypeTreeGenerator(asset.assets_file.unity_version)
    for assembly in assemblies.glob("*.dll"):
        generator.load_dll(assembly.read_bytes())
    env.typetree_generator = generator
    obj = asset.read_typetree()
    renderer = obj["m_RendererDataList"][obj["m_DefaultRendererIndex"]]
    # TimelineEnvironment.OnPlayed hands the cut-in camera to UIManager.ChangeCamera.
    # The overlay renderer reads the composed camera color via Hidden/MXFinalBloom.
    objects = asset.assets_file.objects
    ui_renderer = next(objects[p["m_PathID"]] for p in obj["m_RendererDataList"]
                       if objects[p["m_PathID"]].peek_name() == "UIRenderer")
    bloom_feature = next(o for o in objects.values()
                         if o.type.name == "MonoBehaviour" and o.peek_name() == "UIBloomFeature"
                         and struct.pack("<iq", 0, o.path_id) in ui_renderer.get_raw_data())
    feature = bloom_feature.read_typetree()
    bloom = objects[feature["BloomSettings"]["m_PathID"]].read_typetree()
    bloom_shader = objects[bloom["BloomShader"]["m_PathID"]].read().m_ParsedForm
    return {
        "finalBloom": {
            "shader": bloom_shader.m_Name,
            "enabled": bool(feature["m_Active"] and bloom["Enable"]),
            "intensity": bloom["Intensity"],
            "threshold": bloom["Threshold"],
            "softKnee": bloom["SoftKnee"],
            "clamp": bloom["Clamp"],
            "diffusion": bloom["Diffusion"],
            "anamorphicRatio": bloom["AnamorphicRatio"],
            "color": [bloom["Color"][k] for k in "rgb"],
        },
        "pipeline": obj["m_Name"],
        "colorSpace": ("Gamma", "Linear")[player_settings["m_ActiveColorSpace"]],
        "quality": level["name"],
        "colorGradingLutSize": obj["m_ColorGradingLutSize"],
        "colorGradingMode": ("LowDynamicRange", "HighDynamicRange")[obj["m_ColorGradingMode"]],
        "renderer": asset.assets_file.objects[renderer["m_PathID"]].peek_name(),
        "mainShadowSize": obj["m_MainLightShadowmapResolution"],
        "additionalLightLimit": obj["m_AdditionalLightsPerObjectLimit"],
        "additionalLightShadows": bool(obj["m_AdditionalLightShadowsSupported"]),
        "shadowDistance": obj["m_ShadowDistance"],
        "shadowDepthBias": obj["m_ShadowDepthBias"],
        "shadowNormalBias": obj["m_ShadowNormalBias"],
        "softShadowQuality": obj["m_SoftShadowQuality"],
        "shadowCascades": obj["m_ShadowCascadeCount"],
        "linearLightIntensity": gfx.read_typetree()["m_LightsUseLinearIntensity"],
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("data", "assemblies", "output"):
        parser.add_argument(key, type=Path)
    args = parser.parse_args()
    settings = pipeline(args.data, args.assemblies)
    args.output.write_text(json.dumps(settings, indent=2) + "\n")
