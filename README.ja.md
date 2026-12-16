<div align="center">

<img src="public/halo.svg" alt="Kivotos Rig Studio ヘイローアイコン" width="64" height="64" />

# KIVOTOS RIG STUDIO

**ブルーアーカイブ 3D SD生徒 クロスリターゲット（モーション換装）・小物／家具連動・合同勝利キャスト入替・原寸透過 GIF 出力スタジオ**

<p>
  <a href="README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <strong>日本語</strong> ·
  <a href="README.ko.md">한국어</a>
</p>

<p>
  <a href="https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/">Hugging Face</a>
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=0F1B2D" alt="React 19" />
  <img src="https://img.shields.io/badge/Three.js-WebGL2-000000?style=flat-square&logo=threedotjs&logoColor=white" alt="Three.js" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Zero_Model_Storage-Wiki_%E3%83%AA%E3%82%A2%E3%83%AB%E3%82%BF%E3%82%A4%E3%83%A0%E5%8F%96%E5%BE%97-0FA968?style=flat-square" alt="Zero Model Storage" />
  <img src="https://img.shields.io/badge/i18n-%E6%97%A5_%7C_%E4%B8%AD_%7C_%ED%95%9C_%7C_EN-6366F1?style=flat-square" alt="4言語対応" />
  <img src="https://img.shields.io/badge/License-MIT-334155?style=flat-square" alt="MIT License" />
</p>

<p>
  <strong>👉 <a href="https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/">ブラウザで今すぐ試す（Hugging Face Spaces）</a></strong>
</p>

<br />

<img src="docs/media/hero-light.png" alt="Kivotos Rig Studio — シンプル化された SCHALE ライトワークベンチ" width="960" />

</div>

---

## ✨ 主な特徴

**配役** では、3D ストーリーのキャラクター変更、背景の切り替え、勝利ポーズの役の交換、最大 4 つの動作の組み合わせができます。 [↗](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/kivotos-rig-studio/index.html?library=recast)

- **モデル非同梱・Wiki & SchaleDB 自動同期（リポジトリ内 `.glb` ゼロ）** — [`bluearchive.wiki`](https://bluearchive.wiki/wiki/Models) から最新 145 生徒・289 モデル一覧を取得し、jsDelivr CDN からオンデマンド読み込み。Wiki に新生徒や別衣装が追加されると、SchaleDB から 4 言語名・学園・透過立ち絵を自動補完します（週次 GitHub Actions スナップショット同期付き）。
- **直感的な「対象選択 → カード単クリック」＆統一バストアップ立ち絵カード** — 全 289 枚のカードに頭サイズを統一した透過立ち絵を採用。`/` キーで 4 言語検索、**全 145 生徒の学園フィルタ**、衣装・小物タグ、**最近選んだモデル**バーで一瞬で切替可能。
- **デュアルリグ・ワールド空間リターゲット＋破綻防止ガード** — 任意の生徒 A に任意の生徒 B のモーションを自然適用。戦車・搭乗系生徒の自動接地補正、仮面系モーションの目ボーン保護、折りたたみモーフ（`switch*`）やケーブル連動武器の自動非表示により、クロスリターゲット時のポリゴン破綻を防止します。
- **アニメ調ソフトライト、段階開示インスペクター & Verlet 揺れもの物理** — 無照明・Half-Lambert **ソフトライト**（ヘイロー・目・口・既存輪郭線を明るく保持）・ワイヤーフレームを切替可能。
- **ヘイロー交換、A/B/C 武器切替、217 モデル内蔵小物 & カフェ家具パック対応** — **ヘイローの提供元（役者 A / モーション B / 提供元 C / 非表示）** をワンクリック切替でき、位置・回転・大きさの微調整や回転・トレイル表現も維持。キーボード、戦車、屋台バイク、ビーチチェア、楽譜などの自動分解、**A / B / C 武器切替**、外部 **カフェ家具インタラクションパック**（`.glb` / `.zip` + `pack.json`）のドラッグ＆ドロップに対応。
- **公式 16 種の 2〜4 人合同勝利ポーズ & ワンクリック配役入替** — 全 16 合同勝利フォーメーション（および虎丸戦車・メイド双子 EX・スイーツ部バンド）を再現し、全スロットの生徒を自由に入れ替え可能。
- **フレーム厳密・原寸透過 GIF / PNG ZIP / WebM / MP4 出力** — `1:1` 正方形ファインダーがクリップ全体の動き（ヘイロー・長尺武器含む）を自動フレーミング。デフォルトは **原寸（1:1 DPR 解像度）**・繊細な 25% 輪郭線・ヘイロー縁取りなしの透過 GIF 出力。 60 FPS を選択すると、GIF はクリップの長さを保つため 50 FPS で出力し、PNG ZIP・WebM・MP4 は 60 FPS で出力します。
- **EXスキル演出** · キャラクター一覧で「モーション B」を選び、「EXスキル演出」で「現在の生徒で再生」を押します。カットイン全体が中央に表示され、書き出しの既定比率は元の演出と同じ 16:9 です。日本版の生徒・衣装 284 件を収録。「EX カットインからスキルまで再生」をオンにすると、カットインと対応する戦闘モーションを同じタイムラインで再生・書き出しできます。291 本のカットインで、日本版のカメラ、照明、背景、エフェクトを必要に応じて読み込みます。全カットインで、元の生徒による再生画面と実機映像の同じ場面を比較しました。
- **持ち上げとカフェの相手** — 単体表示の手のボタンから動作を選び、生徒をドラッグします。離すと着地し、Esc で取り消せます。カフェでは複数人用の家具と動作を選び、席ごとに相手を指定できます。
- **図解ガイドとスマートフォン表示** — `?` で全 13 ステップのガイドを開きます。縦画面ではパネルとプレビューを上下に、横画面では左右に配置します。パネルを開いたままタイムラインを操作できます。明暗のテーマと、日本語・中国語（簡体字）・韓国語・英語の自動切り替えに対応します。

---

## 🎬 ショーケース

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/showcase-halo-swap.png" alt="アルがバンドアイリのキーボードを演奏しつつミカの星空ヘイローを装着" /><br />
      <sub><strong>クロスリグ楽器連動 + 提供元 C ヘイロー交換</strong> · アル ← アイリ(バンド) <code>NonWeapon_Keyboard</code> + ミカのヘイロー</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/showcase-guide-ja.webp" alt="スクリーンショットと矢印付きの 13 ステップ使い方ガイド" /><br />
      <sub><strong>図解付き使い方ガイド（<code>?</code>）</strong> · 手順の見出しを押すと該当部分が拡大します。3～6 ページではシーンの選択、カメラの切り替え、合同勝利、共演を紹介します。</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/showcase-duo-victory.png" alt="ドレスヒナとドレスアコの合同勝利と 1:1 透過ファインダー" /><br />
      <sub><strong>合同勝利 + 自動 1:1 原寸ファインダー</strong> · ヒナ(ドレス)＆アコ(ドレス) · 透過出力</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/showcase-dark-ja.png" alt="Studio ダークモード・ソフトライト・日本語 UI" /><br />
      <sub><strong>Studio ダーク + ソフトライト + 日本語 UI</strong> · 日 / 中 / 한 / EN ワンクリック切替</sub>
    </td>
  </tr>
</table>

<div align="center">
  <img src="docs/media/demo-duo-transparent.gif" alt="実際に出力されたアル＆ムツキ合同勝利の透過 GIF" width="320" /><br />
  <sub><strong>実機出力した透過アニメーション GIF</strong> · アル＆ムツキ合同勝利（繊細な 25% 輪郭線・ヘイロー縁取りなし・クリーン透過）</sub>
</div>

---

## 🚀 クイックスタート

```bash
npm install
npm run dev
```

ブラウザで **`http://localhost:5173`** を開くだけです。ショートカット：`/` 検索フォーカス · `Space` 再生／停止 · `←` / `→` 1 フレーム送り · 左ドラッグ回転 · 右ドラッグ移動 · ホイールズーム。

オフラインのテストは `npm test`、V8 カバレッジは `npm run test:coverage` で実行できます。外部素材がない場合、日服 EX と元モデルの衣装に関するテストはスキップされます。日服 EX の統合テストには、配布先の URL を `JP_EX_FIXTURE_BASE` に、またはローカルの素材ディレクトリを `JP_EX_FIXTURE_DIR` に設定してください。[テスト素材と制作ツール](docs/jp-ex-development.md)

---

## 🪑 カフェ家具パック & ☁️ Hugging Face Spaces デプロイ

- **家具パック仕様:** [tools/README-furniture-extract.md](tools/README-furniture-extract.md)
- `npm run build:published` でビルドし、Hugging Face にログインして `python scripts/publish-space.py dist` を実行すると公開できます。静的公開環境で公式 16 種の `.joint.br` 合同勝利を使う場合は、**「合同 → オフラインファイル / プロキシ」** からファイルドロップまたは同梱の [deploy/cloudflare-worker.js](deploy/cloudflare-worker.js) の URL を設定してください。

---

## 🙏 クレジット & 免責事項

- **3D モデルソース:** [`bluearchive.wiki`](https://bluearchive.wiki/wiki/Models)、[`lihaohong6/BlueArchiveModels`](https://github.com/lihaohong6/BlueArchiveModels)、[`lihaohong6/MirahezeDevScripts`](https://github.com/lihaohong6/MirahezeDevScripts)
- **合同勝利・動作調査参考:** [`dxsworks/SD_archive`](https://github.com/dxsworks/SD_archive)

> **免責事項:** 本プロジェクトは非公式・非営利のファンメイドツールであり、NEXON Games および Yostar とは一切関係ありません。本リポジトリにはゲーム由来のモデルバイナリを一切含みません。

## 📄 ライセンス

[MIT License](LICENSE)
