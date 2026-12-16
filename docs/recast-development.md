# 换人接口与离线动作库

本项目使用静态站点。离线脚本生成目录、骨骼动作、相机轨道和剧情布景，工作室的换人逻辑在浏览器内执行。无须启动独立 HTTP 服务。现有选角、EX 和咖啡厅面板仍可用。打开模型库的「换人」页，或访问 `?library=recast`。

- 「剧情」分为演出场次、单人动作和模型内置剧情。点进场次后选定席位，用小头像换角色。「互换角色」只对调演员，动作、位置和进度留在原席位。「原阵容」恢复初始选角。
- 「结算」按画面左右显示双人席位。赛车组合左侧是梓，右侧是日富美。可用 `?recast=group/racing&play=0&t=5.5` 检查。
- 「动作」可检索来源和角色。「同台」可组合一到四个动作。匹配到同一镜头或结算组合时沿用原站位。
- 选择演出镜头、原始镜头或自由镜头可对照取景。背景可以独立开关。脚本调用 `await api.setStoryView({ camera: 'original', background: true })` 后等待 `await api.ready()`。将 camera 设为 true 恢复演出镜头，false 切换自由镜头。

## 本地使用

在仓库根目录运行。以下命令用本地换人库和咖啡厅库，角色模型、日服 EX 和联合动作按项目的 published 配置加载。

```sh
npm ci
VITE_RECAST_ASSET_BASE=/jp-recast/ VITE_CAFE_ASSET_BASE=/jp-cafe/ npm run dev -- --mode published --host 127.0.0.1 --port 5189 --strictPort
```

从项目首页打开以下相对链接。模型 ID 区分大小写，空格应编码。URL 的 `recast` 参数优先于原有的 `jp` 启动参数。

- `?recast=scene/sccutscene-13000-02-original&role.hina_original=Aru&role.ch0258=Mika&play=0&t=3.2`
- `?recast=story/ch0258-hina-vs-hoshino-2cutscene-08&role.main=Mika&play=0&t=0.4`
- `?recast=scene/sccutscene-52000-03-b-03-12&role.ch0222_cutin=Aru&role.np0229=Mika&play=0&t=0.5`
- `?recast=model/NPC%20AyameStory/25&role.main=Hina&play=0&t=0.5`
- `?recast=scene/sccutscene-13000-02-original&role.hina_original=Aru&role.ch0258=Mika&play=0&t=18.4&focus=ch0258&portrait=1`
- `?recast=furniture/210354/1&role.main=Hina&role.partner1=Aru&role.partner2=Mika&play=0&t=3.4`
- `?recast=group/racing&play=0&t=5.5`
- `?recast=group/swimsuit&play=0&t=3`
- `?recast=group/racing&role.ch0379=Hina&role.ch0380=Aru&play=0&t=5.5`
- `?recast=ex/jp-26012-0&role.main=Aru&role.copy1=Mika&play=0&t=6.5`
- `?recast=model/Aru/0&role.main=Hina&play=0&t=1.2`

`role.席位` 指定演员，旧链接的 `head.席位` 已忽略。`play=0` 暂停，`t` 单位为秒。`camera=0` 使用自由视角，`camera=original` 用原始剧情取景。`background=0` 跳过剧情布景及其贴图下载。`effects=0` 跳过 EX 场景特效。`chain=1` 尝试按同一来源串联 Start、Ing、End。`focus` 临时对准一个席位，`portrait=1` 取脸部近景。

## 跑通一次换人

```js
const api = await window.kivotosRecast()
await api.play('scene/sccutscene-13000-02-original', {
  actors: { hina_original: 'Aru', ch0258: 'Mika' },
  playing: false,
})
await api.ready()
api.seek(3.2)
await api.ready()
api.cast('ch0258', 'Hina')
await api.ready()
api.swap('ch0258', 'hina_original')
await api.ready()
console.table(api.status())
```

- `play(id, options)` 先读取动作和场次，再一次性替换舞台。传入 `actors`、`playing`、`loop`、`camera`、`background`、`effects`、`chain` 或 `signal`。未指定的席位优先用可识别的原演员，无法识别时采用当前演员。建议调用方显式指定。
- `await api.ready()` 等本次模型、道具加载完成及浏览器成功绘制一帧。默认超时 90 秒，可以传入带时限的 AbortSignal。`play` 返回时模型可能仍在加载。切换角色、跳转和取景之后，读取画面前应再次等待。
- `cast(role, id)` 替换该席演员。`castMany({ left: 'Aru', right: 'Hina' })` 先校验全部席位再更新。`swap(a, b)` 交换演员，保留席位各自的动作、位置、镜头和时间。单席操作可用席位键或从 1 起算的数字槽号。
- 跨角色外观组合已停用。保留底层实现，`headSwapEnabled` 为 false 时忽略 `heads`，公开的 `head()` 抛出 `recast_head_disabled`。
- `status()` 返回每席的 `scene`、`role`、`actor`、`headActor`、`clip`、`status`、`headStatus`、`active`、`windows` 和位置等字段。`active` 表示当前时刻存在演员轨道。原镜头可能在看另一名演员或空景。
- `timeline()`、`seek(seconds)`、`setPlaying(boolean)` 操作共用时钟。`seekRole(role, seconds?)` 在空档跳到下一个有效片段，结尾处回到首段。`frame(role)` 和 `frame(role, 'face')` 在工作室里跟随该席位，可临时绕开原相机及其特效。`frame()` 恢复当前场次已加载的原镜头。重新选场次会清除单席取景。
- `unknown_recast_role`、`unknown_recast_actor`、`unknown_model_clip` 在切场前抛出。`ready()` 可能因加载失败或请求被下一次换人取代而拒绝，分别检查 `recast_load_failed`、`recast_superseded`。新请求取消旧的加载，调用方应处理 AbortError。

## 剧情布景与结算站位

当前 r98 的 3D 剧情入口默认加载布景，覆盖控制室、车站、列车、和室、异空间、城市、驾驶舱与街道。调用 `await api.list({ kind: 'story' })` 可单独查询场次和动作，无须读取 EX、模型或家具清单。

| 入口 | 数量 | 默认行为 |
|---|---:|---|
| `scene/` 原时间线 | 24 | 保留多人席位、演员窗口和剪辑。含同一演出的不同版本。 |
| `scene/` 补配片段 | 9 | 两条同名角色轨道和同名相机匹配时长，取同章对应布景窗口。清单标为 `supplemental: true`。 |
| `story/` 单人动作 | 201 | 通过 `stage` 关联场次。保留 `main` 席位及完整动作时长，默认跟拍当前演员。 |
| `model/` 内置同源动作 | 39 | 按模型、片段名称和时长核对。沿用原片段索引，通过 `story` 关联单人动作。查询 `(await api.list({source: 'model'})).filter(m => m.story)`。 |

同一动作有多种剪辑时选用源动画覆盖范围最高的版本，同分优先原剪辑。单人播放将片段时间反算回原场次，考虑起始裁剪、速度、重复和分段，跳过静止预卷。在原片未使用的时段保持最近的有效布景帧。倒拖、跳转、换人和导出使用同一时钟。同场次换人或互换时共用一份布景，退出后释放渲染资源。

- 场次镜头保留原片切点、视场角与朝向。少数近景修正了位置或近裁面。单人预览按替换演员身高取景，在同一镜头内平滑水平转向。源动画可能把待机演员移到场外，默认单人跟拍对这些片段另设预览站位。完整演出和原镜头沿用源位置。
- `api.play(id, { camera: 'original' })` 可对照源取景。单人播放时原镜头可能对着没有加载的另一席位、布景或道具。`camera: false` 使用自由镜头并保留布景。
- `background: false` 跳过布景与贴图。单人默认也停用跟拍，可再指定 `camera: 'original'`。`api.frame(role)` 临时进入工作室检查模型，`api.frame()` 恢复。舞台导出保留布景，透明、纯色和绿幕隐藏布景。
- 九组补配来自名草、菖蒲的 B 组独立轨道。原包没有对应的完整导演时间线，布景时序为同章匹配。具体窗口见 `tools/recast_story.py`。其中 B03_01 使用独立的眼球和六条网状物动画。
- 下表以默认正面镜头中的画面方向为准。赛车和泳装由两人的动画根节点决定左右和距离，两席都从同一原点播放。切勿按数组下标另加横向偏移。魔法少女三人组按接触位置估算，清单保留 `suggested` 标记。

| 入口 | 画面左 | 画面右 | 前排 |
|---|---|---|---|
| `group/racing` | 梓 `ch0380` | 日富美 `ch0379` | |
| `group/swimsuit` | 伊吹 `ch0347` | 伊吕波 `ch0346` | |
| `group/magical` | 铃美 `ch0325` | 志美子 `ch0327` | 玲纱 `ch0326` |

## 从目录生成席位

查询 `await api.list()` 得到统一条目，每项的 `id` 可直接传给 `play`。`roles` 是席位键数组，`actors` 为对应的原演员线索，未知时应手动指定。筛选支持 `source`、`kind`、`search`、`minSeats` 和 `candidatesOnly`。`source` 可选 `motion`、`scene`、`model`、`furniture`、`combo`、`ex`、`battle`。指定来源会跳过无关目录，查询 EX 席位只读取清单。

```js
const duet = await api.list({ source: 'scene', search: '日奈', minSeats: 2 })
const shared = await api.list({ source: 'furniture', minSeats: 2 })
const copies = await api.list({ source: 'ex', minSeats: 2 })
const newMotions = await api.list({ candidatesOnly: true })
```

| 操作 | 调用 ID | 席位来源 |
|---|---|---|
| `api.actors()` | 返回模型 ID，含同一学生的不同形态 | 选角时使用 ID，展示名不作键 |
| `(await api.catalog()).actions` | `action.id` | `main` |
| `(await api.catalog()).scenes` | `scene.id`，包含剧情和建议组合 | `scene.roles[].key` |
| `await api.native()` | `model/<encodeURIComponent(actor)>/<clip.index>` | `main`，原始索引可区分同名片段 |
| `await api.furniture()` | `furniture/<entry.id>/<i>` | `api.cafeRoles(entry, i)`，主角 `main` 和重叠时段的 `partner1` 等 |
| `api.combos`、`api.rides` | `combo/<combo.id>` 或 `combo/<ride>` | `seat1` 起，保留父级挂点 |
| `api.ex` | `ex/<cutin.shot.id>` | `await api.exRoles(cutin.shot.id)`，含 `main` 以及可能的 `copy1` |
| `api.battles` | `battle/<student.id>/<i>` | `main`，索引对应 `student.battles` |

所有变体序号和片段索引从 0 开始。`api.exRoles` 返回的 `projection` 标示投影，副本可能只在很短的时段出现。普通道具、轮廓或没有独立演员动作的布景没有额外席位。

```js
await api.pickup('Shimiko (Magical)', 'Hina', { playing: false })
await api.ready()
api.movePickup([0.1, 0.28, 0])
api.releasePickup()
await api.ready()
```

`pickup` 第一个参数也可用明确的提起动作 ID。松手保留 X、Z，恢复地面高度并衔接对应编队待机。`lineup` 支持 1 到 4 个独立动作，共用较长片段的时钟，较短片段停在末帧。同场次、同剪辑窗口且角色不同的剧情动作会共享布景和场次镜头，按动作匹配原站位。其他自由组合保留工作室舞台。若自行组合了上述结算的全套同阶段动作，按动作匹配站位，不受输入顺序影响。显式设置的 `position` 和 `yaw` 优先，分别使用工作室坐标和角度。

```js
await api.lineup([
  { key: 'left', action: 'gesture/minigame-858-animation-ally-idle', yaw: 30 },
  { key: 'right', action: 'gesture/minigame-858-animation-enemy-boss-idle', yaw: -30 },
], { actors: { left: 'Mika', right: 'Hina' }, playing: false })
await api.ready()
```

## 离线生成

在独立暂存目录构建。`BUNDLES` 是同一补丁的扁平目录，需包含动作、父场景和子场景的预制体、剧情 Timeline、网格、材质及贴图依赖。`MODELS` 放置按工作室 ID 命名的 GLB，或包含 `catalog.json` 和按目录序号命名的 `glb_meta/*.json.gz`。`CANDIDATES` 是带「资源包」「动作」两列的 UTF-8 盘点 CSV，省略该参数可扩大扫描范围。`CACHE` 是与本次补丁和模型集对应的可选骨架缓存文件，更新源文件后应使用新缓存。暂存目录、缓存和角色原始资源都不进入 Git。

```sh
uv run --no-project --with numpy,scipy,unitypy,requests python tools/build_recast_library.py "$BUNDLES" "$MODELS" "$STAGE" --candidates "$CANDIDATES" --rigs "$CACHE" --workers 4
uv run --no-project --with numpy,scipy,unitypy,requests python tools/build_recast_scenes.py "$BUNDLES" "$STAGE" --models "$MODELS" --backgrounds
mkdir -p public/jp-recast
rsync -a --exclude actions.json "$STAGE/" public/jp-recast/
```

- `actions.json` 是两步脚本间的中间文件。第二步同时需要第一步生成的动作文件。`index.json` 含角色动作、镜头、布景和组合，`models.json` 保存模型内置片段索引和可选的 `combinedFace` 标志。面部合并的模型仍可整人替换，界面会过滤不支持拆头的模型。更换 GLB 后须重新运行带 `--models` 的第二步。内容文件用 SHA-256 前 24 位命名。更新时先上传内容文件，再切换清单。
- 从旧版 24 段目录升级时须先用 `--models` 和 `--backgrounds` 重新生成场次及内置动作索引。已有完整场次和镜头后，仅更新布景时可运行 `uv run --no-project --with numpy,scipy,unitypy,requests python tools/build_recast_backgrounds.py "$BUNDLES" "$STAGE"`。布景文件 `.bg.gz` 解压后依次为 4 字节小端头长、填充到 4 字节边界的 JSON 头和按 32 位字索引的几何与变换数据。贴图以 WebP 独立寻址。场景时间线按每秒 60 帧采样，渲染时支持跨镜头跳转。
- 运行时默认读取应用基址下的 `jp-recast/`。单独托管时设置以斜线结尾的 `VITE_RECAST_ASSET_BASE` 并允许站点跨域读取。静态站点还依赖 `VITE_STUDIO_DATA_BASE`、`VITE_JP_ASSET_BASE` 和 `VITE_CAFE_ASSET_BASE`。若使用本地日服角色，需要在启动前准备 `public/jp-actors/` 或配置 `BA_JP_ACTOR_DIR`。只提供普通模型时日服补入的条目无法加载。
- `candidate` 表示本轮盘点没有在站内命中同名动作。`matched/paths` 记录原动作路径命中数。`mapping: "gesture"` 仅映射特制猜拳骨架的躯干和上肢。组合结算使用各席位原有的 Start 和 End 片段。
- 剧情包含角色、镜头、布景和部分动态物件。天空、大气和部分屏幕效果由源素材近似渲染。个别城市地面缺少独立网格时复用同套地面的网格并保留本镜材质。未还原完整粒子、后处理和音频。活动单动作仅导入角色骨架。EX 和咖啡厅沿用各自的加载器。`lobby` 分类仅对应 iaworldraid 的 3D 动作。

## 离线验证

在桌面开发页刷新后，可在浏览器控制台运行 `await (await import("/tests/browser-recast.mjs")).checkStoryLibrary()`。脚本从界面逐一打开三个剧情分组里的每个条目，校验席位与四个时间点。可传入 `{ actorsById, onFrame }` 自定义换人和采帧。

`MODELS` 在测试时应使用完整 GLB 目录，`FIXTURES` 含 `jp-ex/`、`ex-camera/`、`studio-joints/` 和测试涉及的 `jp-actors/`。另备好本地 `public/jp-cafe/` 和 `public/jp-recast/`。测试命令需要支持 TypeScript 转换的 Node。

```sh
export JP_EX_FIXTURE_DIR="$FIXTURES" CLOTH_MODEL_DIR="$MODELS"
npm run typecheck
npm test
npm run build:published
node --experimental-transform-types --import ./tests/loader.mjs tools/verify_recast_calls.mjs
node --experimental-transform-types --import ./tests/loader.mjs tools/verify_recast_sessions.mjs "$MODELS"
RECAST_MODE=placements node --experimental-transform-types --import ./tests/loader.mjs tools/verify_recast_sessions.mjs "$MODELS"
node --experimental-transform-types --import ./tests/loader.mjs tools/verify_recast.mjs "$MODELS/Aru.glb"
```

验证全部单人剧情的骨骼时可用 `RECAST_PATTERN='^story/' node --experimental-transform-types --import ./tests/loader.mjs tools/verify_recast.mjs "$MODELS/Mika.glb" --dense`。接口回归会验证布景关联、倒拖时间、角色互换和同镜头动作反序组合。

最后一条命令默认对新增动作各采样四帧。追加 `--native` 检查全部模型内置动作，`--jp` 检查日服动作，`--all-actors` 让全部演员套用同一动作。仅在重新启用换头后，追加 `--all-actors --heads`、`--all-actors --heads --donors` 分别检查普通模型库换头的两个方向。使用 `RECAST_PATTERN='^gesture/'` 和 `--dense` 可以逐帧检查猜拳映射。`verify_recast_calls.mjs` 验证每个入口的加载、席位、批量换人及交换状态，可指定 `RECAST_CALL_LIST` 输出 ID 和席位映射。`RECAST_MODE=placements` 检查赛车、泳装结算四个席位的头骨横坐标。原演员每秒采 60 帧，替换演员每个片段采 4 帧。Node 测试不创建 WebGL 画面，实际渲染和接触位置需另做浏览器复查。

### 剧情光影

构建布景时将共享材质、纹理、特效网格和章节资源一同放在输入目录。使用同一补丁的原包，包含各章节的 materials、meshes、textures 依赖以及 effectsfreezed 的共享网格。构建器保留已有的烘焙光照贴图，并采样时间线的方向光、局部光及可定位的粒子。播放时采用最强方向光和最多八个局部光，为角色及不透明布景表面叠加动态阴影。粒子按帧索引读取，支持倒放和跳转。关闭布景会一起隐藏这些效果。

构建器单独遍历原演员的骨骼与相机挂点，采样角色特效的源动画位置。相机粒子在相机空间绘制，切到自由视角时隐藏。街景没有导演绑定，仅根据时间线明确标注的 Camera001 挂点加载特效。

后处理按时间线中的生效区间读取原始配置，支持景深、泛光、暗角、调色、胶片颗粒、色差和相机运动模糊。局部模糊优先使用遮罩贴图。缺失时按配置中心使用径向渐变，保留模糊强度与起止帧。部分光点在缺少贴图时使用柔光近似。

带骨骼绑定的发射器按席位寻找当前演员的同名关节，跟随其世界位置，保留源动画中的相对偏移。关节缺失时隐藏对应粒子。已经脱离角色的烟尘沿原轨迹播放。网格粒子按帧读取变换基向量并实例化绘制。扭曲材质通过屏幕颜色副本采样，材质强度和粒子随机分布为近似值。
