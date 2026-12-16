<div align="center">

<img src="public/halo.svg" width="56" alt="">

# Kivotos Rig Studio

[English](README.md) · **简体中文** · [日本語](README.ja.md) · [한국어](README.ko.md)

在浏览器里让《蔚蓝档案》的一位学生演另一位的动作，调好镜头，导出透明动图。

**[打开工作台](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/kivotos-rig-studio/index.html)**　·　[直接进入配役](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/kivotos-rig-studio/index.html?library=recast)　·　[Android](https://github.com/KivotosRigStudio/android)　·　[反馈问题](https://github.com/KivotosRigStudio/web/issues)

[![网页版工作台的角色预览、动作面板与时间轴](docs/media/hero-light.png)](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/kivotos-rig-studio/index.html)

</div>

## 做第一张循环动图

1. **选人和动作。** 角色 A 决定谁出镜，动作 B 决定借用谁的动作。可以先选一位平时不弹琴的学生，再借用乐队爱理的键盘演奏动作。
2. **暂停比较。** 按空格暂停，保持 B 不变，只切换 A，观察同一个姿势。想用第三位学生的光环，在调整面板里选择借用 C。
3. **检查构图。** 左键拖动旋转，右键拖动平移，滚轮缩放。拖动时间轴，看看手、道具和光环有没有超出画面。
4. **导出。** 打开导出面板，裁成 3 秒，选正方形画幅和透明背景。短循环选 GIF，逐帧后期选 PNG 序列，视频可选 WebM 或 MP4。

按 `?` 打开图解，按 `/` 搜索，按 `←` 或 `→` 逐帧查看。

## 还可以试试

- **EX 演出** · 选好动作 B，在 EX 面板用当前演员播放特写。接上对应的战斗动作后，可以在同一条时间轴上裁剪两段演出。
- **配役和联合结算** · [打开配役](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/kivotos-rig-studio/index.html?library=recast)，替换剧情角色或开关布景。载入多人胜利动作后，可以保留站位，逐个更换演员。
- **咖啡厅** · 选一件互动家具，给每个位置分配角色。也可以把本地 GLB 或 ZIP 家具包拖进视口。

<details>
<summary>展开查看换人、联合结算和透明 GIF 实例</summary>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/showcase-halo-swap.png" alt="阿露演绎乐队爱理电子琴并借用未花星空光环" /><br />
      <sub><strong>跨角色乐器 + 借用 C 换光环</strong> · 阿露 ← 乐队爱理 <code>NonWeapon_Keyboard</code> + 未花星空光环</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/showcase-guide-zh.webp" alt="内置 13 步截图演示与矢量箭头使用说明弹窗" /><br />
      <sub><strong>内置图解使用说明（<code>?</code>）</strong> · 点步骤标题可放大对应区域。第 3 至 6 页演示剧情选角、镜头切换、双人结算和同台组合。</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/showcase-duo-victory.png" alt="礼服日奈与礼服亚子双人合体胜利与 1:1 透明取景框" /><br />
      <sub><strong>双人合体结算 + 自动 1:1 原始精度取景框</strong> · 礼服日奈 &amp; 礼服亚子 · 透明贴纸导出</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/showcase-dark-ja.png" alt="Studio 深色模式、柔光着色与日语界面" /><br />
      <sub><strong>Studio 深色 + 二次元柔光 + 四语界面</strong> · 简体中文 / 日本語 / 한국어 / English 秒级切换</sub>
    </td>
  </tr>
</table>

<div align="center">
  <img src="docs/media/demo-duo-transparent.gif" alt="实际导出的阿露与睦月双人胜利透明 GIF" width="320" /><br />
  <sub><strong>网页实机导出的透明背景 GIF</strong> · 阿露 &amp; 睦月双人胜利结算（25% 精细日系描边、光环无黑框、零杂边）</sub>
</div>

</details>

## 本地运行

在线使用需要支持 WebGL 2 的浏览器。模型按需加载，首次预览需要联网。本地开发建议使用 Node.js 22.13 及以上版本和 npm。

```sh
git clone https://github.com/KivotosRigStudio/web.git
cd web
npm ci
npm run dev
```

打开 Vite 输出的地址。运行 `npm test` 执行测试，运行 `npm run build` 构建生产版本。依赖外部素材的用例可能跳过。

[EX](docs/jp-ex-development.md) · [Café](docs/cafe-development.md) · [Recast](docs/recast-development.md) · [Furniture packs](tools/README-furniture-extract.md)

<details>
<summary>开发资料与静态部署</summary>

## 🧠 系统架构

```mermaid
flowchart LR
    subgraph Sources["零存储实时数据源"]
        WIKI["bluearchive.wiki API<br/>Module:ModelViewer/data.json"]
        CDN["jsDelivr CDN<br/>289 个学生 GLB"]
        JOINT["SD_archive Releases<br/>16 套合体胜利 .joint.br"]
        FURN["本地拖放 / 远端<br/>咖啡厅互动家具包"]
    end

    subgraph Engine["Three.js 多槽位双骨架引擎 (1–4 槽)"]
        CACHE["IndexedDB LRU 缓存<br/>+ GLB 自动拆解器"]
        DRIVER["驱动骨架 B<br/>原生 CUBICSPLINE 播放器<br/>+ 场景道具 / 载具"]
        SOLVER["世界空间重定向引擎<br/>Rest-Pose 增量 · 部位混合<br/>眼眉增量 · 嘴型降级"]
        ACTOR["表现骨架 A<br/>身体 + 光环 + 嘴型<br/>+ Verlet 弹簧物理"]
        PROPS["PropManager + 3D Gizmo<br/>A/B/C 武器与光环互换<br/>互动家具同步"]
    end

    subgraph Export["原生画质渲染与确定性导出"]
        LOOK["原版无光 / 柔光<br/>25% 平滑法线描边"]
        WORKER["Web Worker (gifenc / fflate)<br/>原始精度透明 GIF<br/>PNG 序列 ZIP · WebM · MP4"]
    end

    WIKI --> CDN --> CACHE
    JOINT --> CACHE
    FURN --> CACHE
    CACHE --> DRIVER --> SOLVER --> ACTOR
    DRIVER --> PROPS
    ACTOR --> LOOK --> WORKER
    PROPS --> LOOK
```

## 🪑 咖啡厅互动家具包接入

Wiki 模型内自带的 **217 套道具/乐器/载具** 开箱即用；若需导入从游戏 AssetBundle 解包提取的独立咖啡厅互动家具（例如使用 [`ZM-Kimu/Blue-Archive-Asset-Downloader`](https://github.com/ZM-Kimu/Blue-Archive-Asset-Downloader) 或 AssetStudio），可直接将家具 `.glb`、多文件或 `.zip` 互动包拖入 3D 视口或 **道具 → 导入本地家具包 / 借用道具**。

详细 `pack.json` 格式规范请参考 **[tools/README-furniture-extract.md](tools/README-furniture-extract.md)**。

---

## ☁️ Hugging Face Spaces 与静态部署

若要发布到自己的 Space，请先把[发布脚本](scripts/publish-space.py)的 `REPO` 改为你有权限维护的目标。

在项目根目录运行 `npm run build:published`。登录 Hugging Face 后，运行 `python scripts/publish-space.py dist` 将工作台、使用图解和导出工具发布到静态 Space。

- 全部 289 个 Wiki 学生模型、217 套内置道具以及 3 套内置多人组合在 Hugging Face Spaces 上均开箱即用，无需后端。
- 若需在纯静态站点使用 16 套官方 `.joint.br` 合体胜利包，可在 **「联合 → 离线文件 / 代理」** 中拖入本地文件，或部署自带的 **[deploy/cloudflare-worker.js](deploy/cloudflare-worker.js)** 并填入代理地址（本地 `vite dev` / `vite preview` 已内置 `/api/joint/*` 代理）。

---

<details>
<summary><strong>📁 项目结构</strong></summary>

```text
kivotos-rig-studio/
├── .github/workflows/
│   └── verify-studio.yml            # 构建与测试工作台
├── deploy/
│   └── cloudflare-worker.js        # 纯静态部署可选的 .joint.br 跨域代理模板
├── docs/media/                     # README 实机截图与透明 GIF 演示
├── public/                         # 光环图标、角色头像图集、Brotli 许可
├── src/
│   ├── components/                 # TopBar、LeftDrawer、RightInspector、AdjustInspector、TimelineDock、CropOverlay、ExportModal
│   ├── data/                       # Wiki 离线兜底目录、217 道具索引、16 套合体编队
│   ├── engine/                     # 场景管理、GLB 拆解、25% 平滑描边、双骨架重定向、弹簧物理、道具管理、GIF 导出
│   ├── i18n/                       # 中/日/韩/英全量界面词典 + 145 学生、学院与服装变体多语名
│   ├── services/                   # Wiki 实时拉取、IndexedDB 缓存、合体包加载、家具包解析
│   ├── store/                      # Zustand 多槽位状态管理与导出会话
│   └── workers/                    # Web Worker 异步 gifenc 编码与 fflate PNG 打包
├── tools/
│   └── README-furniture-extract.md # 咖啡厅互动家具包制作与解包说明
└── vite.config.ts                  # Vite + Tailwind v4 + BASE_PATH + /api/joint/* Brotli 解压代理
```

</details>

</details>

## 参与开发

欢迎[提交 Issue](https://github.com/KivotosRigStudio/web/issues/new) 或 [PR](https://github.com/KivotosRigStudio/web/pulls)。请附上浏览器、设备、角色 A、动作 B、动作名及出错时间点。导出问题还请写明格式、画幅和帧率。PR 请说明验证方法。请勿上传游戏资源包或含个人信息的日志。

## 🙏 致谢与免责声明

- **3D 模型源与渲染参考：** [`bluearchive.wiki`](https://bluearchive.wiki/wiki/Models)、[`lihaohong6/BlueArchiveModels`](https://github.com/lihaohong6/BlueArchiveModels)、[`lihaohong6/MirahezeDevScripts`](https://github.com/lihaohong6/MirahezeDevScripts)
- **合体胜利编队与动作调研参考：** [`dxsworks/SD_archive`](https://github.com/dxsworks/SD_archive)
- **核心开源依赖：** [Three.js](https://threejs.org/)、[React](https://react.dev/)、[Zustand](https://zustand-demo.pmnd.rs/)、[gifenc](https://github.com/mattdesl/gifenc)、[fflate](https://github.com/101arrowz/fflate)、[Lucide](https://lucide.dev/)

> **免责声明：** 本项目为非官方、非商业性质的同人技术工具，与 NEXON Games 及 Yostar 没有任何关联。《蔚蓝档案》相关角色、3D 模型与动作版权均归原权利方所有；本代码仓库不包含任何受版权保护的游戏模型二进制文件。

## 📄 开源协议

基于 [MIT License](LICENSE) 开源。
