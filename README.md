<div align="center">

<img src="public/halo.svg" width="56" alt="">

# Kivotos Rig Studio

**English** · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

Give one Blue Archive student another’s moves, frame the shot and export a transparent GIF in your browser.

**[Open studio](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/kivotos-rig-studio/index.html)**　·　[Try the casting desk](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/kivotos-rig-studio/index.html?library=recast)　·　[Android](https://github.com/KivotosRigStudio/android)　·　[Report a bug](https://github.com/KivotosRigStudio/web/issues)

[![Web studio with a character preview, motion controls and timeline](docs/media/hero-light.png)](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/kivotos-rig-studio/index.html)

</div>

## Make your first loop

1. Pick **Actor A** to choose who appears on stage. Pick **Motion B** to borrow another student’s movements. Try a keyboard performance on a character who usually stands still.
2. Press **Space** to pause. Switch A while keeping B fixed to compare poses. If you want a third student’s halo, choose **Donor C** in the adjustment panel.
3. Drag to orbit, right-drag to pan and scroll to zoom. Scrub through the clip to check that hands, props and halos stay in frame.
4. Open **Export**, trim to three seconds and choose a square crop with a transparent background. Use GIF for a short loop, a PNG sequence for editing, or WebM and MP4 for video.

Press `?` for the illustrated guide, `/` to search and `←` or `→` to step through frames.

## More scenes to try

- **EX skills** · Choose Motion B and play the cut-in on your current actor. Link it to the matching battle action to trim both on one timeline.
- **Casting** · [Open a story scene](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/kivotos-rig-studio/index.html?library=recast), change a role and toggle the background. For a group victory, replace one slot at a time to keep the formation.
- **Café** · Choose a piece of furniture and assign its partners. You can also drag a local GLB or ZIP pack into the viewport.

<details>
<summary>See the studio in action</summary>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/showcase-halo-swap.png" alt="Aru playing Airi (Band) keyboard while wearing Mika's starry galaxy halo via Donor C Halo Swap" /><br />
      <sub><strong>Cross-Rig Instrument &amp; Donor C Halo Swap</strong> · Aru ← Airi (Band) <code>NonWeapon_Keyboard</code> + Mika Halo</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/showcase-guide-en.webp" alt="Built-in 13-step illustrated user guide with annotated vector arrows" /><br />
      <sub><strong>Built-in Illustrated User Guide (<code>?</code>)</strong> · Select a step heading to zoom in. Pages 3–6 cover story casting, camera controls, group victories and lineups.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/showcase-duo-victory.png" alt="Hina (Dress) & Ako (Dress) Duo Victory in 1:1 transparent native viewfinder" /><br />
      <sub><strong>Duo Joint Victory + Auto 1:1 Native Viewfinder</strong> · Hina (Dress) &amp; Ako (Dress) · Original Transparent</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/showcase-dark-ja.png" alt="Studio Dark theme in Japanese with Anime Soft-Lit shading" /><br />
      <sub><strong>Studio Dark + Anime Soft-Lit + 4-Language UI</strong> · Seamless switch between EN / 中 / 日 / 한</sub>
    </td>
  </tr>
</table>

<div align="center">
  <img src="docs/media/demo-duo-transparent.gif" alt="Exported transparent animated GIF of Aru & Mutsuki Duo Victory" width="320" /><br />
  <sub><strong>Actual Deterministic Transparent GIF Output</strong> · Aru &amp; Mutsuki Duo Victory (delicate 25% outline, unlined glowing halos, zero matte fringe)</sub>
</div>

</details>

## Run locally

Use a WebGL 2 browser. Models load on demand, so the first preview needs a network connection. For local development, use Node.js 22.13+ and npm.

```sh
git clone https://github.com/KivotosRigStudio/web.git
cd web
npm ci
npm run dev
```

Open the URL printed by Vite. Run `npm test` for the test suite and `npm run build` for a production build. Tests that need external assets may be skipped.

[EX](docs/jp-ex-development.md) · [Café](docs/cafe-development.md) · [Recast](docs/recast-development.md) · [Furniture packs](tools/README-furniture-extract.md)

<details>
<summary>Developer notes and deployment</summary>

## 🧠 Architecture

```mermaid
flowchart LR
    subgraph Sources["Zero-Storage Live Sources"]
        WIKI["bluearchive.wiki API<br/>Module:ModelViewer/data.json"]
        CDN["jsDelivr CDN<br/>289 Student GLBs"]
        JOINT["SD_archive Releases<br/>16 Joint Victory .joint.br"]
        FURN["Local / Remote<br/>Cafe Furniture Packs"]
    end

    subgraph Engine["Three.js Multi-Slot Dual-Rig Engine (1–4 Slots)"]
        CACHE["IndexedDB LRU Cache<br/>+ GLB Dissector"]
        DRIVER["Driver Rig B<br/>Native CUBICSPLINE Mixer<br/>+ Scene Props / Vehicles"]
        SOLVER["World-Space RetargetEngine<br/>Rest-Pose Delta · Part Mixer<br/>Eye Delta · Mouth Fallback"]
        ACTOR["Actor Rig A<br/>Body + Halo + Mouth<br/>+ Verlet Spring Physics"]
        PROPS["PropManager + Gizmo<br/>A/B/C Weapon & Halo Swap<br/>Furniture Sync"]
    end

    subgraph Export["Rendering & Deterministic Export"]
        LOOK["Authentic Unlit / Soft-Lit<br/>25% Smooth-Normal Outline"]
        WORKER["Web Worker (gifenc / fflate)<br/>Native-Res Transparent GIF<br/>PNG ZIP · WebM · MP4"]
    end

    WIKI --> CDN --> CACHE
    JOINT --> CACHE
    FURN --> CACHE
    CACHE --> DRIVER --> SOLVER --> ACTOR
    DRIVER --> PROPS
    ACTOR --> LOOK --> WORKER
    PROPS --> LOOK
```

## 🪑 Interactive Cafe Furniture Packs

All **217 Wiki models with embedded props/instruments/vehicles** work out of the box. For standalone Blue Archive Cafe furniture extracted from game bundles (e.g. via [`ZM-Kimu/Blue-Archive-Asset-Downloader`](https://github.com/ZM-Kimu/Blue-Archive-Asset-Downloader) or AssetStudio), drag-and-drop a `.glb`, multi-file selection, or `.zip` archive directly into the viewport or **Props → Import Local Furniture / Borrow Any Prop**.

See **[tools/README-furniture-extract.md](tools/README-furniture-extract.md)** for the `pack.json` manifest specification and extraction workflow.

---

## ☁️ Hugging Face Spaces & Static Deployment

The Japanese café catalog uses separately generated assets. See [café asset generation](docs/cafe-development.md).

For your own Space, set `REPO` in [the publishing script](scripts/publish-space.py) to a Space you control before uploading.

Run `npm run build:published`. With `huggingface_hub` installed and signed in, run `python scripts/publish-space.py dist` to publish the app, guides and export tools to the static Space.

- All 289 Wiki models, 217 embedded prop setups, and 3 Wiki-native duo/band combos stream directly via CORS on Hugging Face Spaces with zero backend.
- For the 16 official `.joint.br` victory packs on static hosting, open **Joint → Offline Files / Proxy** to drop local `.joint.br` files or paste the URL of your deployed **[deploy/cloudflare-worker.js](deploy/cloudflare-worker.js)** (local `vite dev` / `vite preview` proxies `/api/joint/*` automatically).

---

<details>
<summary><strong>📁 Project Structure</strong></summary>

```text
kivotos-rig-studio/
├── .github/workflows/
│   └── verify-studio.yml            # Build and test the studio
├── deploy/
│   └── cloudflare-worker.js        # Optional static-host CORS proxy for .joint.br packs
├── docs/media/                     # README showcase screenshots & transparent GIF demo
├── public/                         # Halo favicon, portrait atlas, Brotli license
├── src/
│   ├── components/                 # TopBar, LeftDrawer, RightInspector, AdjustInspector, TimelineDock, CropOverlay, ExportModal
│   ├── data/                       # Fallback Wiki catalog metadata, 217 prop index, 16 joint combos
│   ├── engine/                     # SceneManager, ModelLoader, OutlineEffect, RetargetEngine, SpringBoneSolver, PropManager, GifExporter
│   ├── i18n/                       # Full EN / ZH / JA / KO UI dictionary + 145 student, academy & variant names
│   ├── services/                   # Live Wiki API loader, IndexedDB LRU cache, jointLoader, furniturePack
│   ├── store/                      # Zustand multi-slot studio state & export session
│   └── workers/                    # Off-thread gifenc GIF encoder & fflate PNG ZIP bundler
├── tools/
│   └── README-furniture-extract.md # Cafe Furniture Interaction Pack format & extraction guide
└── vite.config.ts                  # Vite + Tailwind v4 + BASE_PATH + /api/joint/* Brotli proxy
```

</details>

</details>

## Contribute

[Open an issue](https://github.com/KivotosRigStudio/web/issues/new) with the browser, device, Actor A, Motion B and the timestamp where the pose breaks. For export bugs, include the format, crop and frame rate. [Pull requests](https://github.com/KivotosRigStudio/web/pulls) are welcome. Please describe how you checked the change and keep private data and game assets out of the report.

## 🙏 Credits & Disclaimer

- **3D Student Models & Wiki Viewer Reference:** [`bluearchive.wiki`](https://bluearchive.wiki/wiki/Models), [`lihaohong6/BlueArchiveModels`](https://github.com/lihaohong6/BlueArchiveModels), and [`lihaohong6/MirahezeDevScripts`](https://github.com/lihaohong6/MirahezeDevScripts)
- **Joint Victory Formations & Animation Survey Reference:** [`dxsworks/SD_archive`](https://github.com/dxsworks/SD_archive)
- **Core Libraries:** [Three.js](https://threejs.org/), [React](https://react.dev/), [Zustand](https://zustand-demo.pmnd.rs/), [gifenc](https://github.com/mattdesl/gifenc), [fflate](https://github.com/101arrowz/fflate), [Lucide](https://lucide.dev/)

> **Disclaimer:** This is an unofficial, non-commercial fan-made web tool and is not affiliated with NEXON Games or Yostar. All *Blue Archive* characters, 3D models, and animations belong to their respective copyright holders. No copyrighted game model binaries are stored in this repository.

## 📄 License

Released under the [MIT License](LICENSE).
