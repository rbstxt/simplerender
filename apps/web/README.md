# SimpleRender Web版

https://render.1zworks.com で公開しているアプリです。作品のURLを貼ると、描画から動画の保存までをそのPCのGPUで行います。動画がサーバーに送られることはありません。

## 開発と公開

リポジトリの一番上で実行します。Node.js 22.23以上（22系）、24.22以上（24系）、26.12以上のどれかと、Git、curlが必要です。

```bash
npm ci
npm run dev      # 開発用サーバー
npm run build    # apps/web/.cloudflare/output に静的ファイルを出力
npm run deploy   # Cloudflareへ公開
```

自分の環境に公開するときは、[cloudflare.config.ts](cloudflare.config.ts) の名前とドメインを書き換えてください。

- WebGPUとH.264のハードウェアエンコードを使います。
- `https://render.1zworks.com/作品の番号` を開くと、その作品を読み込んで描画を始めます。
- エンジンの標準はTurboTurboWarpです。描画がおかしいときはFastWarp、それでも安定しないときはTurboWarpで描き直せます。描画に失敗したときは、この順に自動で切り替わります。
- 配信先では、すべてのファイルに `Access-Control-Allow-Origin: *` が必要です（描画用のiframeを隔離しているため）。Cloudflareでは `public/_headers` がそのまま使えます。
- 出力の `engines/` にはGPL-3.0のエンジンが入ります。公開するときは、同梱されるLICENSEも一緒に配信してください。

## 仕組み

1. 作品をScratchから取得し、描画専用の隔離したiframeに渡します。
2. 一度空回しして、音の再生のしかたから本編の範囲を探します。
3. 時計を1フレームずつ進めて描き、WebGPUでモーションブラーをかけ、そのままGPUでH.264にします。画素をCPUへ読み戻しません。

| 場所 | 役割 |
| --- | --- |
| `src/` | 画面（React）と、作品を順番に処理する部分 |
| `frame/` | iframeの中で動く描画、モーションブラー、書き出し |
| `scripts/engines.mjs` | エンジン本体を取得して `public/engines/` に置く |
