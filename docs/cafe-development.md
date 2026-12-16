# Japanese café interaction library

The Café tab uses the published Japanese furniture catalog on demand. The index
lists available models and the exact character clips referenced by their Unity
Timelines. Changing students recasts the motion without resetting furniture.
Multiple linked clips for the same furniture are exposed separately. No unrelated
idle clip is used when a pair cannot be loaded.

The catalog currently previews original character motion against original
furniture geometry. Furniture skinning and matched Timeline transform tracks are
supported where available. Overlapping roles on the selected Timeline track use
partner slots. Their clips share the main actor’s clock, including transitions
between segments. External Timeline prefab spawns, particles and audio remain
outside this playback layer. Run
`tools/audit_cafe_attachments.py` on the extraction to inventory those external
references separately from on-model mesh parts.

## Build and verify

The input directory contains `converted/catalog.json`, `recovered/*/catalog.json`,
`bundles/*timeline*.bundle`, `学生动作转换.json`, and `student/*.glb` from the
Japanese asset extraction. The optional names folder contains
`cafe-names-{cn,jp,kr}.json`. Use a Python environment with UnityPy.

```sh
python tools/build_cafe_library.py /path/to/extraction public/jp-cafe --names /path/to/names
python tools/verify_cafe_library.py public/jp-cafe
npm test
npm run build:published
```

The generated GLBs are not committed to the source repo. Host the generated
folder at `<app-base>/jp-cafe/`, or configure `VITE_CAFE_ASSET_BASE` as an
absolute asset directory URL with a trailing slash. If using separate asset
hosting, verify the published index and both GLBs before deploying the app.
