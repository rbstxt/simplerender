# SimpleRender Web版

https://render.1zworks.com で公開しているアプリです。作品のURLを貼ると、描画から動画の保存までをそのPCのGPUで行います。動画がサーバーに送られることはありません。

Scratchのほか、[Placeholder](https://share.turbowarp.org)（`share.turbowarp.org/projects/…`）の作品も開けます。

## 開発と公開

リポジトリの一番上で実行します。Node.js 22.23以上（22系）、24.22以上（24系）、26.12以上のどれかと、Git、curlが必要です。

```bash
npm ci
npm run dev      # 開発用サーバー
npm run build    # apps/web/.cloudflare/output に出力
npm run deploy   # Cloudflareへ公開
```

自分の環境に公開するときは、[cloudflare.config.ts](cloudflare.config.ts) の名前とドメインを書き換えてください。

- WebGPUとH.264のハードウェアエンコードを使います。
- `https://render.1zworks.com/作品の番号` を開くと、その作品の画面が出ます。リンクを開いただけでは作品を実行せず、再生ボタンを押すと始まります。リンクを貼ると、作品のタイトル、説明、サムネイルがプレビューに出ます（Placeholderの作品にサムネイルはありません）。
- 入力欄はShift+Enterで改行でき、複数の作品をまとめて追加できます。`scratch.mit.edu/users/…` と `scratch.mit.edu/studios/…` のリンクか、`@ユーザー名` を入れると、作品の一覧から選べます。
- 設定は `/settings`、その各ページは `/settings/appearance`、`/settings/shortcuts`、`/settings/about` で開けます。
- FPSの標準は「自動」です。作品のTurboWarpの設定に60未満のフレームレートがあれば、それに合わせます。なければ60fpsで空回しして、タイマーを刻んでわざとfpsを落としている区間を探します（[pace.js](../../packages/core/src/pace.js)）。全体が24fpsの作品は、24fps（正確には23.976fps）の動画になります。60fpsの区間が混ざる作品は60fpsの動画になり、落としている区間は同じ絵を続けて見せます。
- 拡大されたSVGコスチュームは、画面に映る部分だけを動画の解像度で描き直します（[svg-detail.js](../../packages/core/src/svg-detail.js)、3エンジン共通）。設定の「SVGアップスケール」で切れます。
- Placeholderは他のサイトからの読み込み（CORS）を許可していないので、作品の取得だけを [worker.js](worker.js) が中継します。中継するのは作品のデータと素材の取得だけです。1人あたり1分に作品60回、素材3000回までで、素材は1年、作品のデータは1時間、題名は5分キャッシュします。
- ユーザーとスタジオの作品一覧も、同じ理由で中継します。このサイトの画面からだけ、1人あたり1分に60回までで、キャッシュは1分です。
- エンジンの標準はTurboTurboWarpです。描画がおかしいときはFastWarp、それでも安定しないときはTurboWarpで描き直せます。描画に失敗したときは、この順に自動で切り替わります。
- 配信先では、すべてのファイルに `Access-Control-Allow-Origin: *` が必要です（描画用のiframeを隔離しているため）。Cloudflareでは `public/_headers` がそのまま使えます。
- 出力の `engines/` にはGPL-3.0のエンジンが入ります。公開するときは、同梱されるLICENSEも一緒に配信してください。

## URLのパラメータ

[TurboWarpと同じ書き方](https://docs.turbowarp.org/url-parameters)で使えます。入力欄に貼るTurboWarpなどのリンクでも同じです。

| パラメータ | 内容 |
| --- | --- |
| `project_url` | sb3かproject.jsonのURL。相手のサイトがCORSを許可している必要があります |
| `project_title` | `project_url` の作品の題名 |
| `token` | 作品のトークン（`/123?token=…`、`/#123?token=…`） |
| `fps`、`60fps` | 24、30、60、120のどれか。ほかの値は使わず、設定のFPSで描きます |
| `size` | ステージの大きさ（`640x360`） |
| `username` | ユーザー名ブロックの値 |
| `clones`、`offscreen`、`limitless` | クローンの上限、画面外への移動、その他の制限の解除 |

`turbo`、`interpolate`、`stuck`、`nocompile`、`cloud_host`、`extension` は使いません。`hqpen` はいつも有効です。

## 仕組み

1. 作品をScratchから取得し、描画専用の隔離したiframeに渡します。
2. 一度空回しして、音の再生のしかたから本編の範囲を探します。ペンを消した時刻も控え、本編までに消える線は描きません。
3. 時計を1フレームずつ進めて描き、WebGPUでモーションブラーをかけ、そのままGPUでH.264にします。画素をCPUへ読み戻しません。

| 場所 | 役割 |
| --- | --- |
| `src/` | 画面（React）と、作品を順番に処理する部分 |
| `frame/` | iframeの中で動く描画、モーションブラー、書き出し |
| `worker.js` | Placeholderと作品一覧の中継、リンクのプレビュー（Cloudflare Workers） |
| `scripts/engines.mjs` | エンジン本体を取得して `public/engines/` に置く |
