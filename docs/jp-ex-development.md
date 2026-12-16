# JP EX test fixtures and asset tools

## Website and public storage

[The public Hugging Face Space](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/) serves the studio. The browser downloads EX motion packs from `jp-ex/`, character models from `jp-actors/`, and camera, lighting and effect assets from `ex-camera/` in the [public Hugging Face dataset](https://huggingface.co/datasets/8Cx4SQBvJJYvLt/kivotos-studio-data). Visitors can load these files anonymously.

The release build reads `VITE_JP_ASSET_BASE` from `.env.published`. To pin an EX release, set the variable to the dataset’s `resolve/<tag-or-commit>/` URL before running `npm run build:published`.

## Run the tests

After `npm ci`, run `npm test` with Node.js 25.9. The offline suite includes the timeline, rendering logic, retargeting, export and catalog tests. Node reports a skip reason for cases that read external game assets.

To run the JP integration tests, choose the asset release matching the app and set one of these variables.

| Variable | Value |
| --- | --- |
| `JP_EX_FIXTURE_DIR` | A local snapshot directory containing `ex-camera/` and `jp-ex/`. Both the original flat geometry layout and the published `ex-camera/chunks/` layout are supported. The test runner also detects unpacked assets in `public/`. |
| `JP_EX_FIXTURE_BASE` | The HTTP(S) root of a published release with those same directories. The runner requests only the files read by the selected tests. A pinned release URL makes results reproducible. |

For example, set `JP_EX_FIXTURE_BASE` to the URL used by the site's `VITE_JP_ASSET_BASE`, then run one camera or material test while debugging.

```sh
export JP_EX_FIXTURE_BASE="$VITE_JP_ASSET_BASE"
node --experimental-transform-types --import ./tests/loader.mjs --test \
  --test-name-pattern='Miyu swaps' tests/ex-material-slots.test.mjs
```

The two cloth integration cases also use `CLOTH_MODEL_DIR`, a directory containing the ordinary Wiki models `Mika.glb`, `Aru.glb` and `Hina (Dress).glb`. Running `npm test` with both types of fixtures exercises the full suite.

## Rebuild assets

The browser and Pages build consume the finished assets directly. Set `VITE_JP_ASSET_BASE` to the published release URL when running or building the app. For a local development bake, put the flat camera and animation outputs in `public/ex-camera/` and `public/jp-ex/`. Place numeric actor GLBs in `public/jp-actors/` or set `BA_JP_ACTOR_DIR` to their directory.

The Python converters in `tools/` take prepared inputs on the command line. The animation and camera converters use NumPy, SciPy and UnityPy. Image-related tools may also require Pillow and OpenCV. Run each converter with `--help` for its input and output arguments.

- `build_jp_ex.py` reads a student TSV and original JP Unity asset bundles. It writes skeletal animation packs, camera tracks and a roster manifest. Set `JP_EX_FIXTURE_DIR` to a local snapshot when reproducing existing numeric camera IDs.
- `build_ex_camera_cuts.py` compares two sets of Unity Director captures with the installed camera tracks. It also reads these tracks from `JP_EX_FIXTURE_DIR/ex-camera/`.
- `bake_ex_roster.py` runs a separately prepared Unity Editor project implementing `ExCaptureBatch.Run`. Rebuilding the native geometry requires this capture project, prepared cut-in directories and original bundles. The published release supplies the resulting browser assets.
