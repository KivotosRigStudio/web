<div align="center">

<img src="public/halo.svg" width="56" alt="">

# Kivotos Rig Studio

[English](README.md) · **简体中文** · [日本語](README.ja.md) · [한국어](README.ko.md)

给《蔚蓝档案》的学生换动作、换搭档、换部件，在浏览器里拍一段自己的演出。

**[GitHub Pages](https://kivotosrigstudio.github.io/web/)**　·　**[Hugging Face](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/)**　·　**[下载 Android 通用 APK](https://github.com/KivotosRigStudio/android/releases/latest/download/KivotosRigStudio-Android-universal.apk)**

Android 11+ · ARM64 / x86_64 · [首次安装与账号风险](https://github.com/KivotosRigStudio/android#readme)

通用包内含 Unity EX 播放器。读取本机游戏资源时需授权 Shizuku。

[![爱理借用爱露的 EX，眼睛使用日奈的贴图，嘴型使用爱露的贴图](public/guide/zh/face.webp)](https://kivotosrigstudio.github.io/web/?jp=10000&actor=Airi&sequence=Exs&t=1.2&play=0)

[直接打开 EX 第 1.2 秒](https://kivotosrigstudio.github.io/web/?jp=10000&actor=Airi&sequence=Exs&t=1.2&play=0)　·　[进入三维演出《控制室》](https://kivotosrigstudio.github.io/web/#timeline/1302429)

</div>

## 让爱理在爱露的 EX 里出镜

1. 在 **角色** 搜索「爱理」，点默认服装的卡片。左上配对条会显示当前模型和动作来源。
2. 在 **EX 演出** 搜索「爱露」，点她的 EX，爱理就会出演。也可以用上面的链接直达 1.2 秒。点配对条末端的 **↺** 能恢复原角色或整组阵容。
3. 在右侧 **调整 → 面部与表情** 开启表情同步。将眼睛和嘴型都设为 **借用角色**，关闭「眼睛和嘴型共用角色」。眼睛选日奈，嘴型选爱露。
4. 选择 **原始镜头**，打开场景和特效。在 **衔接战斗** 中选技能，拖动进度条跨过特写和战斗的交界，两段可以一起裁剪。

按 `?` 或点顶栏的书本打开 16 页图解。点图片上的蓝色编号或步骤标题可放大，点「查看全图」返回。

![统一筛选的图解，点击页签切换场景，点击蓝色编号放大控件](docs/media/showcase-guide-zh.webp)

## 一套筛选，换演员也能换部件

| 想做什么 | 从哪里操作 |
| --- | --- |
| 比较同一个姿势 | 选好动作或 EX，按空格暂停，点配对条的「模型」换人，当前片段和时间保持不变。电脑上将鼠标停在角色卡片，再点「动作」可只换动作来源。 |
| 找某件衣服或带 EX 的角色 | 按 `/` 搜名字、服装或 ID。点「筛选」，组合学院、服装、角色类型和资源能力，点「查看结果」。可用最近和收藏找回常用搭配。 |
| 查找动作 | 「动作」按当前来源显示模型内置动作，EX 特写排在前面。点来源名切换筛选，点 × 看全部来源，搜索角色名或动作名。点片段才会开始播放。 |
| 只借第三人的光环 | 点对应席位的光环，选未花，锁上这一行，再点随机组合。身体、头部、武器也可分开选。武器和光环可隐藏或微调。 |
| 调整姿势与画面 | 「调整」里可改分区混合、根骨、物理、镜像、骨骼映射与挂点。「舞台」里检查着色、描边、光照、阴影和网格。 |
| 预览提起动作 | 选编队提起，按住角色拖动，松手放下。从空白处拖动可转动视角。 |

## 从双人结算到三维演出

- **同台 → 多人结算与联合**。打开礼服日奈与礼服亚子的组合，在「调整 → 阵容与换人」依次点席位头像和身体。点另一席下的互换图标可对调演员，站位和动作保留。顶栏的 + 和 × 用于增删槽位。
- **同台 → 自由编排**。添加 1 至 4 段动作。同一镜头或同组结算可以保留原站位。本地联合文件从「本地导入」按组合指定 `.joint.br` 或 `.glb`。
- **咖啡厅**。勾选「只看多人家具」，选新年美食套装桌。主角选爱露，搭档 1 选茜，点播放互动。把自备 GLB、ZIP 家具包或整组文件拖到导入区。
- **家具与道具 → 武器与道具**。选来源模型，读取模型网格，选网格组和左手骨骼，点「仅挂载道具 / 武器」。想连姿势一起换时选「载入动作与道具」。
- **三维演出**。在《控制室》完整段暂停到第 2 秒，选右侧星野的席位，在身体一行选择爱理。日奈留在第 2 席。用原始镜头回看，切自由镜头检查背面。支持精调的分镜可以在工作室继续编辑。

![控制室双人分镜、原始镜头与席位选择](public/guide/zh/story.webp)

## 保存透明动图或带声音的视频

1. 左键拖动旋转、右键拖动平移、滚轮缩放。按空格暂停，按 `←` / `→` 逐帧移动。手机竖屏用底栏切换模式，横屏用顶栏。拖动时间轴圆点定位，拖两端蓝色手柄裁剪，点四角箭头放大预览。
2. 打开 **导出**。三维演出使用右侧 **图片与视频导出**。先定画幅和取景框，再选原始精度、预设或自定义分辨率。做头像可以选 1∶1。
3. 透明动图试用 **480 px、15 帧、透明、裁成 3 秒**。检查起止时间，在高级选项里调 GIF 调色板和质量，生成后保存。单张用 PNG，逐帧素材用 PNG ZIP。
4. 做视频时到 **音乐** 试听并点「用作当前配乐」，调整配乐、语音和音效，导出时勾选包含音频。按浏览器编码支持选择 MP4 或 WebM。MP4 的透明区域会填充底色，GIF 不带声音。

![透明背景、0 至 3 秒的裁剪和五种导出入口](public/guide/zh/export.webp)

## 在本机打开工作室

在线版需要支持 WebGL 2 的浏览器。模型、音乐和场景按需加载，首次打开大型演出需要等待。用 Node.js 25 与 npm 可按线上配置构建并预览。

```sh
git clone https://github.com/KivotosRigStudio/web.git
cd web
npm ci
npm run build:published
npm run preview -- --mode published --base=/kivotos-rig-studio/
```

打开终端显示的本机地址。`npm test` 运行公开测试。`npm run build -- --mode published --base=/web/` 构建 GitHub Pages 版本。两站共用 [发布配置](vite.config.ts) 中指定的数据版本。已有项目配套本地素材目录时，可用 `npm run build:local` 和 `npm run preview:local` 读取它们，`npm run test:local` 检查本地素材。仅下载源码不会附带完整游戏素材。

[GitHub Pages](.github/workflows/pages.yml) · [Space](https://huggingface.co/spaces/8Cx4SQBvJJYvLt/kivotos-studio) · [运行数据](https://huggingface.co/datasets/8Cx4SQBvJJYvLt/kivotos-studio-data) · [源码镜像](https://huggingface.co/datasets/8Cx4SQBvJJYvLt/kivotos-studio-source)

[EX](docs/jp-ex-development.md) · [Cafe](docs/cafe-development.md) · [Recast](docs/recast-development.md) · [pack.json](tools/README-furniture-extract.md) · [Proxy](deploy/cloudflare-worker.js)

## 反馈、参考与许可

[反馈问题](https://github.com/KivotosRigStudio/web/issues) 时请写明浏览器、模型、动作来源、片段和出错秒数。导出问题请附格式、尺寸和帧率。欢迎提交 [PR](https://github.com/KivotosRigStudio/web/pulls)，请勿附带个人信息或游戏资源包。

[bluearchive.wiki](https://bluearchive.wiki/wiki/Models) · [BlueArchiveModels](https://github.com/lihaohong6/BlueArchiveModels) · [MirahezeDevScripts](https://github.com/lihaohong6/MirahezeDevScripts) · [SD_archive](https://github.com/dxsworks/SD_archive)

[Three.js](https://threejs.org/) · [React](https://react.dev/) · [Zustand](https://zustand-demo.pmnd.rs/) · [gifenc](https://github.com/mattdesl/gifenc) · [fflate](https://github.com/101arrowz/fflate) · [Mediabunny](https://mediabunny.dev/) · [Lucide](https://lucide.dev/)

本项目为非官方、非商业同人作品，与 NEXON Games 及 Yostar 无关联。《蔚蓝档案》角色、模型、动画、美术与音频的权利归各自权利人所有。MIT 许可适用于项目代码。

[MIT License](LICENSE)
