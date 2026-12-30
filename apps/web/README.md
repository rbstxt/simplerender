# SimpleRender Web版

https://render.1zworks.com で公開しているアプリです。作品のURLを貼ると、描画から動画の保存までをそのPCのGPUで行います。動画がサーバーに送られるのは、「共有」を押したときだけです。

Scratchのほか、[Placeholder](https://share.turbowarp.org)（`share.turbowarp.org/projects/…`）の作品も開けます。

## 開発と公開

リポジトリの一番上で実行します。Node.js 22.23以上（22系）、24.22以上（24系）、26.12以上のどれかと、Git、curlが必要です。

```bash
npm ci
npm run dev      # 開発用サーバー
npm run build    # apps/web/.cloudflare/output に出力
npm run deploy   # Cloudflareへ公開
```

- WebGPUとH.264のハードウェアエンコードを使います。ビットレートではなく劣化の量をそろえて書き出すので（[quality.js](../../packages/renderer/src/frame/quality.js)）、単純な絵ほど小さくなります。固定品質に対応しないエンコーダーでは可変ビットレートになります。
- `https://render.1zworks.com/作品の番号` を開くと、その作品の画面が出ます。リンクを開いただけでは作品を実行せず、再生ボタンを押すと始まります。リンクを貼ると、作品のタイトル、説明、サムネイルがプレビューに出ます（Placeholderの作品にサムネイルはありません）。
- 入力欄はShift+Enterで改行でき、複数の作品をまとめて追加できます。`scratch.mit.edu/users/…` と `scratch.mit.edu/studios/…` のリンクか、ユーザー名（`@` は付けても付けなくても可）を入れると、作品の一覧から選べます。数字だけの行は作品の番号として読むので、数字だけのユーザー名には `@` を付けてください。
- 設定は `/settings`、その各ページは `/settings/appearance`、`/settings/shortcuts`、`/settings/about` で開けます。
- FPSの標準は「自動」です。作品のTurboWarpの設定に60未満のフレームレートがあれば、それに合わせます。なければ60fpsで空回しして、タイマーを刻んでわざとfpsを落としている区間を探します（[pace.js](../../packages/core/src/pace.js)）。全体が24fpsの作品は、24fps（正確には23.976fps）の動画になります。60fpsの区間が混ざる作品は60fpsの動画になり、落としている区間は同じ絵を続けて見せます。
- 解像度とFPSは「カスタム」で数値を指定できます（解像度は128px以上の偶数で、長い辺は4096px、短い辺は2304pxまで。FPSは1〜120で小数も可）。16:9以外の大きさにしたときは、作品の絵を切らずに収めて余りを空けます。埋めたいときは「切り抜き」で切り抜きを選びます。
- 拡大されたSVGコスチュームは、画面に映る部分だけを動画の解像度で描き直します（[svg-detail.js](../../packages/core/src/svg-detail.js)、3エンジン共通）。設定の「SVGアップスケール」で切れます。
- Scratchの「色」の効果は、白、灰色、黒にもわずかに色を乗せます。標準ではこれを防ぎます（[color-effect.js](../../packages/core/src/color-effect.js)、3エンジン共通）。設定の「白の色かぶり補正」で切れます。
- Placeholderは他のサイトからの読み込み（CORS）を許可していないので、作品の取得だけを [worker.js](worker.js) が中継します。中継するのは作品のデータと素材の取得だけです。1人あたり1分に作品60回、素材3000回までで、素材は1年、作品のデータは1時間、題名は5分キャッシュします。
- ユーザーとスタジオの作品一覧も、同じ理由で中継します。このサイトの画面からだけ、1人あたり1分に60回までで、キャッシュは1分です。
- エンジンの標準はTurboTurboWarpです。描画がおかしいときはFastWarp、それでも安定しないときはTurboWarpで描き直せます。描画に失敗したときは、この順に自動で切り替わります。
- 配信先では、すべてのファイルに `Access-Control-Allow-Origin: *` が必要です（描画用のiframeを隔離しているため）。Cloudflareでは `public/_headers` がそのまま使えます。
- 出力の `engines/` にはGPL-3.0のエンジンが入ります。公開するときは、同梱されるLICENSEも一緒に配信してください。

## 自分の環境で動かす

設定は環境変数にまとまっていて、一覧は [.env.example](.env.example) にあります。どちらの方法でも、描画の機能に外部サービスの契約は要りません。

### Node.js

Node.js 24.22以上で動き、Cloudflareのアカウントは要りません。データベースはSQLite、動画は `data/` に保存します。

```bash
npm ci
npm run build:node -w apps/web
cp apps/web/.env.example apps/web/.env   # ORIGINなどを書く
npm start -w apps/web                    # http://localhost:8080
```

WebGPUを使うので、localhost以外ではHTTPSが必要です。nginxやCaddyを前に置き、`TRUST_PROXY=1` にしてください。`dist/` だけを普通のWebサーバーに置くこともできます。見つからないパスに `index.html` を返し、`dist/_headers` のヘッダーを付けてください。その場合、Placeholderの作品、ユーザーとスタジオの一覧、リンクのプレビュー、共有リンクは使えません。

### Cloudflare

1. [cloudflare.config.ts](cloudflare.config.ts) の `name` と `domains` を書き換えます。共有リンクが要らなければ、`DB` から `ADMIN_TOKEN` までの行と `triggers` を消して `npm run deploy` すれば終わりです。
2. 共有リンクを使うなら、`npx cf d1 create --name simplerender` と `npx cf r2 buckets create --name simplerender-videos` を実行し、`npx cf d1 migrations apply データベースのID` を `apps/web` で実行します（更新で `migrations/` が増えたときも）。
3. `.env.example` の最初の4つを書いたファイルを用意し、`npm run deploy -w apps/web -- --secrets-file ファイル` で公開します。

### 共有リンク

Discordでログインした、許可されたユーザーだけが動画をアップロードしてリンクを作れます。4つの値（`DISCORD_CLIENT_ID`、`DISCORD_CLIENT_SECRET`、`SESSION_SECRET`、`ADMIN_TOKEN`）がなければ、機能ごと画面に出ません。

- 許可するユーザーは、環境変数 `MEMBERS` に書くか、APIで足します。`MEMBERS=*` なら全員です。

  ```bash
  curl -H "Authorization: Bearer $ADMIN_TOKEN" https://example.com/api/members                                  # 一覧
  curl -H "Authorization: Bearer $ADMIN_TOKEN" -X PUT -d '{"name":"名前"}' https://example.com/api/members/ID     # 追加
  curl -H "Authorization: Bearer $ADMIN_TOKEN" -X DELETE https://example.com/api/members/ID                      # 削除
  ```
- 標準では30日で消え、1本200MB、1人1日20本、全体で50GBまでです。`SHARE_` で始まる変数で変えられ、Cloudflareでは [cloudflare.config.ts](cloudflare.config.ts) に書きます（365日、1000MB、100本、500GBにしてあり、R2の料金は最大で月9ドルほどです）。
- リンク先のページは、アプリと同じプレイヤーです。再生回数は動画ごとに、同じ人（IPアドレスとブラウザの組）なら1日1回だけ数えます。IPアドレスは残さず、当日分のハッシュだけを持ちます。Discordの中での再生は、Discordが動画の写しを配るので数えられません。
- Cloudflareに置くときの1本の上限は、分割して送るのでリクエストの上限（100MB）に縛られません。

### 差し替えられる部分

サーバー側の処理は標準のRequestとResponseだけで書いてあり、次の部品を取り替えられます。

| 部品 | 標準 | 替え方 |
| --- | --- | --- |
| 動画の保存先 | CloudflareではR2、Node.jsではフォルダ | `S3_*` を設定すると、S3互換のストレージ（R2、AWS、MinIO、Backblaze B2など）になります。ほかの保存先は、[share/files.js](share/files.js) の7つの関数を持つものを `env.FILES` に渡します |
| データベース | CloudflareではD1、Node.jsではSQLite | D1と同じ呼び方のものを `env.DB` に渡します（例: [node/sqlite.js](node/sqlite.js)） |
| ログイン | Discord | [share/discord.js](share/discord.js) の2つの関数を書き換えます |
| サーバー | Cloudflare Workers、Node.js | [worker.js](worker.js) の `fetch(request, env)` を呼びます（例: [node/server.js](node/server.js)） |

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
| [`packages/renderer`](../../packages/renderer) | iframeの中で動く描画、モーションブラー、書き出し。コマンドと共通 |
| `worker.js` | Placeholderと作品一覧の中継、リンクのプレビュー |
| `share/`、`migrations/` | 共有リンク（ログイン、アップロード、`/v/…` のページ）とデータベースの表 |
| `node/` | Cloudflareを使わずに動かすためのサーバー |
| `scripts/engines.mjs` | エンジン本体を取得して `public/engines/` に置く |
