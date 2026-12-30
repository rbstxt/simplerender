# SimpleRender

Scratchのイントロを、再生時間の約3倍短い時間でレンダリングします。処理はローカルで行います。

https://render.1zworks.com を開けば、インストールなしで使えます。描画はすべて自分のPCのGPUで行います。動画がサーバーに送られるのは、「共有」を押したときだけです（許可されたユーザーのみ）。

自分のサーバーでも動かせます。Cloudflareでも、Node.jsだけでも動き、動画の保存先はS3互換のストレージに替えられます（[手順](apps/web#自分の環境で動かす)）。

## コマンドで使う

macOS と Linux（Windows は WSL）で動きます。

```bash
curl -fsSL https://raw.githubusercontent.com/rbstxt/simplerender/main/install.sh | bash
simplerender https://scratch.mit.edu/projects/1285592106/
```

オプションは [packages/cli](packages/cli) にあります。

## 構成

| 場所 | 内容 | ライセンス |
| --- | --- | --- |
| [`apps/web`](apps/web) | Web版（React、WebGPU、WebCodecs） | MIT |
| [`packages/cli`](packages/cli) | `simplerender` コマンド（Chromium、FFmpeg） | MIT |
| [`packages/renderer`](packages/renderer) | レンダラー本体。作品の再生、描画、モーションブラー、音のミックス | MIT |
| [`packages/core`](packages/core) | 判定と計算。本編、fps、黒帯、画角、作品の時計 | MIT |
| [`packages/engines`](packages/engines) | FastWarp、TurboTurboWarpとの接続部分 | **GPL-3.0** |

## 開発

```bash
git clone https://github.com/rbstxt/simplerender && cd simplerender
npm ci
npm test         # すべてのテスト（FFmpeg、Python 3、zip、unzipが必要）
npm run dev      # Web版の開発用サーバー
```

レンダラーはWeb版とコマンドで同じものです。`packages/renderer` か `packages/core` を直すと、両方に反映されます。片方だけにあるのは、作品の取得、画面とオプション、動画の書き出し（Web版はWebCodecs、コマンドはFFmpeg）です。

コマンドを試すときは、先に `npx playwright install chromium --no-shell` でブラウザを入れ、`packages/cli/bin/simplerender` を実行します。

## クレジット

Web版のUIは、[OpenCode](https://github.com/anomalyco/opencode)（MIT）のデスクトップ版を大いに参考にしています。サイドバー、設定画面、メニュー、タイムラインの見た目と動きがそうです。OpenCodeの公式プロジェクトではなく、提携もしていません。

## ライセンス

[MIT](LICENSE) です。例外は次のとおりです。

- [`packages/engines`](packages/engines) は [GPL-3.0](packages/engines/LICENSE) です。
- [`zsmb.js`](packages/renderer/src/frame/zsmb.js)（モーションブラー）は [Zoidium](https://github.com/rbstxt/zoidium) の ZSMB をもとにしていて、[MIT](packages/renderer/src/frame/zsmb.LICENSE) です。
- [`apps/web/public/fonts`](apps/web/public/fonts) の [OpenMono](https://openmono.com/) は [SIL OFL 1.1](apps/web/public/fonts/OpenMono-OFL.txt) です。

エンジン本体はこのリポジトリに含めていません。必要になったときに配布元から取得します。FastWarp と TurboTurboWarp は GPL-3.0、`@turbowarp/scaffolding` は MPL-2.0 です。Web版をビルドした出力にはエンジンが入るので、公開するときは同梱の LICENSE も一緒に配信してください。

動画にした作品の権利は、それぞれの作者にあります。

以前の [introcli](https://github.com/rbstxt/introcli) を引き継いだものです。
