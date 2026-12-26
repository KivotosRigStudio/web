<div align="center">

<img src="public/halo.svg" width="56" alt="">

# Kivotos Rig Studio

[English](README.md) · [简体中文](README.zh-CN.md) · **日本語** · [한국어](README.ko.md)

『ブルーアーカイブ』の生徒を別の生徒の演出に登場させてみましょう。カメラや音量を調整し、ブラウザーから透過 GIF や動画に書き出せます。

**[GitHub Pages](https://kivotosrigstudio.github.io/web/)**　·　**[Hugging Face](https://8cx4sqbvjjyvlt-kivotos-studio.static.hf.space/)**　·　**[Android 版 APK をダウンロード](https://github.com/KivotosRigStudio/android/releases/latest/download/KivotosRigStudio-Android-universal.apk)**

Android 11+ · ARM64 / x86_64 · [インストール手順とアカウントに関する注意事項](https://github.com/KivotosRigStudio/android#readme)

共通 APK には Unity の EX プレイヤーが含まれています。端末内のゲームデータを読み込むには Shizuku の許可が必要です。

[![ヒナの目とアルの口でアルの EX を演じるアイリ](public/guide/ja/face.webp)](https://kivotosrigstudio.github.io/web/?jp=10000&actor=Airi&sequence=Exs&t=1.2&play=0)

[EX の 1.2 秒目を開く](https://kivotosrigstudio.github.io/web/?jp=10000&actor=Airi&sequence=Exs&t=1.2&play=0)　·　[制御室の 3D 演出を開く](https://kivotosrigstudio.github.io/web/#timeline/1302429)

</div>

## アイリでアルの EX を再生する

1. **キャラクター** でアイリを検索し、通常衣装のカードを選びます。左上にはモデルと動作元が並びます。
2. **EX 演出** でアルを検索し、EX を選ぶとアイリが演じます。上のリンクから 1.2 秒目も開けます。右端の **↺** で元のキャラや配役に戻せます。
3. **調整 → 顔と表情** で表情の同期をオンにします。目と口をともに「他のキャラ」にし、同じキャラから借りる設定をオフにします。目にはヒナ、口にはアルを指定します。
4. **元のカメラ** で背景とエフェクトを有効にし、戦闘への接続でスキルを選びます。カットインと戦闘の境目をまたいで書き出し範囲を指定できます。

`?` キーか上部の本のボタンで全 16 ページのガイドを開けます。青い番号か項目名を押すと拡大し、**全体を表示** で戻ります。

![共通の絞り込み画面と拡大できる 4 つの番号](docs/media/showcase-guide-ja.webp)

## 出演者もパーツも同じ画面で選択

| 目的 | 操作 |
| --- | --- |
| 同じポーズを比べる | 動作や EX を選んでスペースで一時停止します。「モデル」からキャラを変更しても再生位置は同じです。PC ではカードにカーソルを合わせて「動作」を押すと動作元だけ変わります。 |
| 衣装や EX を探す | `/` で名前、衣装、ID を検索。絞り込みで学園、衣装、キャラの種類、アセットを組み合わせ、結果を表示します。星でお気に入りに登録できます。 |
| 動作を探す | 「モーション」には現在の動作元の内蔵クリップが EX カットインから並びます。名前を押して絞り込み、× で全員に戻せます。キャラ名や動作名で検索して選ぶと再生します。 |
| ヘイローだけ借りる | ヘイローの行でミカを選んで鍵を閉じ、ランダムに組み合わせます。体、頭、武器も個別に選べます。武器とヘイローは非表示や位置調整も可能です。 |
| ポーズと画面を調整する | 調整では部位別の合成、ルート、物理、左右反転、ボーン対応、取付位置を変更。ステージではシェーディング、輪郭、照明、影、グリッドを確認します。 |
| つまみ上げる | 編成のつまみ上げを選び、キャラをドラッグして離します。余白からドラッグすると視点が回ります。 |

## 2 人の勝利演出から 3D シーンまで

- **共演 → 合同・勝利** でヒナ（ドレス）とアコ（ドレス）を開きます。「調整 → 配役と交代」で各枠のアイコンから体を選びます。別の枠の入れ替えボタンで位置と動作を保ったまま交代できます。上部の ＋ と × で枠を増減します。
- **共演 → 自由編成** では 1～4 本のクリップを追加します。同じカットや同じ勝利グループなら元の配置を使えます。手元の `.joint.br` や `.glb` はファイル読込から組ごとに指定します。
- **カフェ** で複数人用に絞り、お正月のテーブルを選びます。主役にアル、相手役 1 にアカネを指定して交流を再生します。GLB、家具の ZIP パック、関連ファイル一式を読込欄にドロップすることもできます。
- **家具と小物 → 武器と小物** ではモデルのメッシュを読み込み、グループと左手のボーンを選んで小物だけを取り付けます。対応する姿勢も使うときは動作と一緒に読み込みます。
- **3D 演出** で制御室の全編を 2 秒目で停止し、右のホシノの枠で体をアイリに変更します。2 枠目はヒナのままです。元のカメラで再生し、自由カメラで背面を確認します。対応カットはスタジオで細かく調整できます。

![制御室のカメラと 2 人の出演枠](public/guide/ja/story.webp)

## 透過 GIF や音声付き動画を保存する

1. 左ドラッグで回転、右ドラッグで移動、ホイールで拡大縮小します。スペースで停止し、`←` / `→` で 1 コマずつ移動します。スマホでは縦向きなら下、横向きなら上のバーでモードを切り替えます。丸い点で再生位置を、青いハンドルで範囲を調整し、四隅の矢印でプレビューを拡大します。
2. **書き出し** を開きます。3D 演出では右の **画像と動画の書き出し** を使います。構図を決め、元の解像度、プリセット、任意の幅と高さから選びます。アイコンには 1∶1 が便利です。
3. まず **480 px、15 fps、透過、3 秒** を試します。開始と終了を確認し、詳細設定で GIF のパレットと画質を調整して保存します。静止画は PNG、連番は PNG ZIP を使います。
4. **音楽** で試聴してから BGM に設定し、曲、ボイス、効果音の音量を調整します。音声を含めて、ブラウザーが対応する MP4 または WebM で書き出します。MP4 の透明部分には背景色が入ります。GIF は無音です。

![透過背景と 3 秒の範囲を指定した書き出し画面](public/guide/ja/export.webp)

## 手元の PC で開く

WebGL 2 対応のブラウザーを使います。モデル、音楽、シーンは選択時に読み込むため、大きな演出は初回に時間がかかります。公開版と同じ構成を試すには Node.js 25 と npm を用意します。

```sh
git clone https://github.com/KivotosRigStudio/web.git
cd web
npm ci
npm run build:published
npm run preview -- --mode published --base=/kivotos-rig-studio/
```

Vite が表示した URL を開きます。公開テストは `npm test`、GitHub Pages 用のビルドは `npm run build -- --mode published --base=/web/` です。両サイトで同じ[データのリビジョン](vite.config.ts)を参照します。対応素材のフォルダーがリポジトリと同じ階層にある場合は `npm run build:local` と `npm run preview:local` を使い、`npm run test:local` で素材を確認できます。ゲーム素材一式はソースに付属しません。

[GitHub Pages](.github/workflows/pages.yml) · [Space](https://huggingface.co/spaces/8Cx4SQBvJJYvLt/kivotos-studio) · [実行用データ](https://huggingface.co/datasets/8Cx4SQBvJJYvLt/kivotos-studio-data) · [ソースのミラー](https://huggingface.co/datasets/8Cx4SQBvJJYvLt/kivotos-studio-source)

[EX](docs/jp-ex-development.md) · [Cafe](docs/cafe-development.md) · [Recast](docs/recast-development.md) · [pack.json](tools/README-furniture-extract.md) · [Proxy](deploy/cloudflare-worker.js)

## フィードバック、クレジット、ライセンス

[不具合の報告](https://github.com/KivotosRigStudio/web/issues)にはブラウザー、モデルと動作元の名前、モーション名、発生した秒数を添えてください。書き出しの問題には形式、サイズ、フレームレートも記載してください。[PR](https://github.com/KivotosRigStudio/web/pulls) も歓迎します。個人情報やゲーム素材の添付はお控えください。

[bluearchive.wiki](https://bluearchive.wiki/wiki/Models) · [BlueArchiveModels](https://github.com/lihaohong6/BlueArchiveModels) · [MirahezeDevScripts](https://github.com/lihaohong6/MirahezeDevScripts) · [SD_archive](https://github.com/dxsworks/SD_archive)

[Three.js](https://threejs.org/) · [React](https://react.dev/) · [Zustand](https://zustand-demo.pmnd.rs/) · [gifenc](https://github.com/mattdesl/gifenc) · [fflate](https://github.com/101arrowz/fflate) · [Mediabunny](https://mediabunny.dev/) · [Lucide](https://lucide.dev/)

本プロジェクトは非公式・非営利のファン作品で、NEXON Games および Yostar とは関係ありません。『ブルーアーカイブ』のキャラクター、モデル、イラスト、モーション、音声の権利はそれぞれの権利者に帰属します。MIT ライセンスは本プロジェクトのコードに適用されます。

[MIT License](LICENSE)
