<div align="center">

<img src="public/halo.svg" width="56" alt="">

# Kivotos Rig Studio

[English](README.md) · [简体中文](README.zh-CN.md) · **日本語** · [한국어](README.ko.md)

ブラウザで『ブルーアーカイブ』の生徒のモーションを入れ替え、カメラを調整して透過 GIF を作れます。

**[スタジオを開く](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/kivotos-rig-studio/index.html)**　·　[配役を試す](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/kivotos-rig-studio/index.html?library=recast)　·　[Android](https://github.com/KivotosRigStudio/android)　·　[不具合を報告](https://github.com/KivotosRigStudio/web/issues)

[![モデルのプレビューとモーション選択、タイムライン](docs/media/hero-light.png)](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/kivotos-rig-studio/index.html)

</div>

## 初めてのループ GIF

1. **キャラクター A** で出演する生徒を、**モーション B** で動きの借り元を選びます。まずは好きな生徒にキーボードを弾いてもらいましょう。
2. スペースキーで一時停止し、B を固定して A だけを変えると、同じポーズを比較できます。別の生徒のヘイローを使う場合は調整パネルで C を選びます。
3. 左ドラッグで回転、右ドラッグで移動、ホイールでズームします。タイムラインを動かして、手や小物が画面に収まるか確認します。
4. 書き出し画面で 3 秒に切り取り、正方形と透過背景を選びます。短いループには GIF、編集には PNG 連番、動画には WebM または MP4 が使えます。

`?` で図解ガイド、`/` で検索、`←` と `→` でコマ送りができます。

## ほかのシーンを試す

- **EX スキル** · B のカットインを現在の生徒で再生し、対応する戦闘モーションとつなげて編集できます。
- **配役と合同勝利** · [配役を開く](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/kivotos-rig-studio/index.html?library=recast)と、ストーリーの出演者や背景を変えられます。合同勝利では立ち位置を保ったまま一人ずつ交代できます。
- **カフェ** · 家具を選び、各席に生徒を割り当てます。手元の GLB や ZIP も読み込めます。

<details>
<summary>スクリーンショットと透過 GIF を見る</summary>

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

</details>

## ローカルで起動

WebGL 2 対応ブラウザをご利用ください。初回のモデル読み込みには通信が必要です。開発環境には Node.js 22.13 以降と npm を推奨します。

```sh
git clone https://github.com/KivotosRigStudio/web.git
cd web
npm ci
npm run dev
```

Vite が表示する URL を開きます。テストは `npm test`、ビルドは `npm run build` です。外部素材が必要なテストはスキップされることがあります。

[EX](docs/jp-ex-development.md) · [Café](docs/cafe-development.md) · [Recast](docs/recast-development.md) · [Furniture packs](tools/README-furniture-extract.md)

<details>
<summary>開発資料とデプロイ</summary>

## 🪑 カフェ家具パック & ☁️ Hugging Face Spaces デプロイ

- **家具パック仕様:** [tools/README-furniture-extract.md](tools/README-furniture-extract.md)
自分の Space に公開する場合は、[公開スクリプト](scripts/publish-space.py) の `REPO` を自分の公開先に変更してください。

- `npm run build:published` でビルドし、Hugging Face にログインして `python scripts/publish-space.py dist` を実行すると公開できます。静的公開環境で公式 16 種の `.joint.br` 合同勝利を使う場合は、**「合同 → オフラインファイル / プロキシ」** からファイルドロップまたは同梱の [deploy/cloudflare-worker.js](deploy/cloudflare-worker.js) の URL を設定してください。

</details>

## 開発に参加

[Issue](https://github.com/KivotosRigStudio/web/issues/new) には端末、ブラウザ、A と B の生徒名、モーション名、問題が起きる秒数をご記入ください。[PR](https://github.com/KivotosRigStudio/web/pulls) も歓迎します。ゲーム素材や個人情報の添付はお控えください。

## 🙏 クレジット & 免責事項

- **3D モデルソース:** [`bluearchive.wiki`](https://bluearchive.wiki/wiki/Models)、[`lihaohong6/BlueArchiveModels`](https://github.com/lihaohong6/BlueArchiveModels)、[`lihaohong6/MirahezeDevScripts`](https://github.com/lihaohong6/MirahezeDevScripts)
- **合同勝利・動作調査参考:** [`dxsworks/SD_archive`](https://github.com/dxsworks/SD_archive)

> **免責事項:** 本プロジェクトは非公式・非営利のファンメイドツールであり、NEXON Games および Yostar とは一切関係ありません。本リポジトリにはゲーム由来のモデルバイナリを一切含みません。

## 📄 ライセンス

[MIT License](LICENSE)
