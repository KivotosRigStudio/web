<div align="center">

<img src="public/halo.svg" width="56" alt="">

# Kivotos Rig Studio

**English** · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

Cast a Blue Archive student in another student’s scene. Choose the camera, mix the audio and export a transparent loop or a video in your browser.

**[GitHub Pages](https://kivotosrigstudio.github.io/web/)**　·　**[Hugging Face](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/)**　·　**[Download Android APK](https://github.com/KivotosRigStudio/android/releases/latest/download/KivotosRigStudio-Android-universal.apk)**

Android 11+ · ARM64 / x86_64 · [Setup and account risks](https://github.com/KivotosRigStudio/android#readme)

The universal APK includes the Unity EX player. To use game files on your device, grant access through Shizuku.

[![Airi performing Aru’s EX with Hina’s eyes and Aru’s mouth](public/guide/en/face.webp)](https://kivotosrigstudio.github.io/web/?jp=10000&actor=Airi&sequence=Exs&t=1.2&play=0)

[Open the EX at 1.2 seconds](https://kivotosrigstudio.github.io/web/?jp=10000&actor=Airi&sequence=Exs&t=1.2&play=0)　·　[Enter the Control room scene](https://kivotosrigstudio.github.io/web/#timeline/1302429)

</div>

## Put Airi in Aru’s EX cut-in

1. Open **Characters**, search for Airi and select her default outfit. The row above the search box shows the model and motion source.
2. Open **EX**, search for Aru and select her cut-in. Airi performs it. The link above opens at 1.2 seconds. Select **↺** at the end of the row to restore the original model or cast.
3. Under **Adjust → Face and expressions**, enable expression sync. Choose **Borrow from** for both eyes and mouth. Turn off the shared donor and choose Hina for eyes and Aru for the mouth.
4. Select **Original camera** and switch on the scene and effects. Pick a skill under **Battle transition**. Scrub across the cut-in and battle action to trim both on one timeline.

Press `?` or select the book in the top bar for the 16-page guide. Choose a blue number or a note title to zoom in. Use **Full view** to return.

![The illustrated guide showing the shared character filter and four zoom targets](docs/media/showcase-guide-en.webp)

## One picker for performers and parts

| Goal | How to do it |
| --- | --- |
| Compare a pose | Select a clip or EX and press Space to pause. Select Model and choose another character to compare the same frame. On desktop, hover over a card and select Motion to change only the source. |
| Find an outfit or a cut-in | Press `/` to search by name, outfit or ID. Combine school, outfit, character type and available assets in Filters. Show results and star a favorite. |
| Find a motion | Motions opens with the current source’s built-in clips, starting with EX cut-ins. Select the name to filter by a different character, or × to search all sources. Search by character or motion name and select a clip to play it. |
| Borrow just a halo | Pick Mika under Halo for the active slot. Lock that row before randomizing. Body, head and weapon have their own selectors. You can also hide weapons and halos or adjust their fit. |
| Fix a pose or change the look | Adjust controls body regions, root motion, physics, mirroring, bone mapping and attachments. Stage controls shading, outlines, lighting, shadows and the grid. |
| Pick up a character | Select the formation pick-up motion. Drag the actor and release to put them down. Drag empty space to orbit. |

## Recast a group

- **Lineup → Group victories**. Open Hina (Dress) and Ako (Dress). Under Adjust → Cast & parts, select each portrait and choose Body. The swap icon under another portrait exchanges performers while keeping positions and motions. Use + and × in the top bar to add and delete slots.
- **Lineup → Custom**. Add one to four clips. Clips from the same shot or victory group can keep their original placement. Use Import to assign local `.joint.br` or `.glb` files to a group.
- **Cafe**. Filter for group furniture and select the New Year table. Choose Aru as the lead, Akane as partner 1 and play the interaction. Drop a GLB, a ZIP furniture pack or a group of files into the import area.
- **Furniture & props → Weapons & props**. Read a donor model’s meshes, choose a mesh group and the left-hand bone, then attach only the prop. Load the prop with its motion to use its matching pose.
- **3D scenes**. Pause the full Control room scene at 2 seconds. Select Hoshino’s slot and pick Airi under Body. Hina stays in slot 2. Use Original camera to review the shot and Free camera to inspect the back. Open supported shots in Studio to fine-tune the rig.

![Control room with the original camera and both cast slots](public/guide/en/story.webp)

## Save a transparent loop or a video with sound

1. Left-drag to orbit, right-drag to pan and scroll to zoom. Pause with Space and step with `←` / `→`. On a phone, switch modes at the bottom in portrait or at the top in landscape. Drag the timeline dot to scrub and the blue handles to trim. Tap the four arrows to expand the preview.
2. Open **Export** or the image and video section on the right in 3D scenes. Choose the frame and an original, preset or custom resolution. Try a square frame for an avatar.
3. Start with **480 px, 15 fps, Transparent** and **Trim to 3 seconds**. Check both endpoints. Adjust GIF palette and quality in the advanced options, then render and save. Use PNG for a still or PNG ZIP for an image sequence.
4. For video, preview a track under **Music** and apply it. Balance music, voice and effects. Include audio and choose MP4 or WebM according to browser support. MP4 fills transparent areas with a solid color. GIFs are silent.

![Transparent export settings, a three-second trim and the five output options](public/guide/en/export.webp)

## Run the studio locally

The online studio needs WebGL 2. It loads models, music and scenes on demand. Large scenes take longer the first time you open them. Use Node.js 25 and npm to preview the published configuration.

```sh
git clone https://github.com/KivotosRigStudio/web.git
cd web
npm ci
npm run build:published
npm run preview -- --mode published --base=/kivotos-rig-studio/
```

Open the address printed by Vite. Run `npm test` for the public tests. Build for GitHub Pages with `npm run build -- --mode published --base=/web/`. Both sites use the same [pinned data revisions](vite.config.ts). If you have the matching local asset directories next to the repository, use `npm run build:local` and `npm run preview:local`. Run `npm run test:local` to check the local assets. The source checkout alone does not include the entire game library.

[GitHub Pages](.github/workflows/pages.yml) · [Space](https://huggingface.co/spaces/8Cx4SQBvJJYvLt/kivotos-studio) · [Runtime data](https://huggingface.co/datasets/8Cx4SQBvJJYvLt/kivotos-studio-data) · [Source mirror](https://huggingface.co/datasets/8Cx4SQBvJJYvLt/kivotos-studio-source)

[EX](docs/jp-ex-development.md) · [Cafe](docs/cafe-development.md) · [Recast](docs/recast-development.md) · [pack.json](tools/README-furniture-extract.md) · [Proxy](deploy/cloudflare-worker.js)

## Feedback, credits and license

When [reporting an issue](https://github.com/KivotosRigStudio/web/issues), include your browser, model, motion source, clip and timestamp. For export issues, include format, size and frame rate. [Pull requests](https://github.com/KivotosRigStudio/web/pulls) are welcome. Keep personal details and game archives out of reports.

[bluearchive.wiki](https://bluearchive.wiki/wiki/Models) · [BlueArchiveModels](https://github.com/lihaohong6/BlueArchiveModels) · [MirahezeDevScripts](https://github.com/lihaohong6/MirahezeDevScripts) · [SD_archive](https://github.com/dxsworks/SD_archive)

[Three.js](https://threejs.org/) · [React](https://react.dev/) · [Zustand](https://zustand-demo.pmnd.rs/) · [gifenc](https://github.com/mattdesl/gifenc) · [fflate](https://github.com/101arrowz/fflate) · [Mediabunny](https://mediabunny.dev/) · [Lucide](https://lucide.dev/)

Kivotos Rig Studio is an unofficial, non-commercial fan project, independent of NEXON Games and Yostar. Blue Archive characters, models, art, animation and audio belong to their respective rights holders. The MIT license applies to the project code.

[MIT License](LICENSE)
