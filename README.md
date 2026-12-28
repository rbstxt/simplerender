# introcli

Scratchのイントロを、URLを渡すだけで1080p60の動画にするコマンドです。モーションブラーと音声が付き、作品の中から本編のイントロを自動で探します。

```bash
introcli https://scratch.mit.edu/projects/1285592106/
```

## インストール

macOS と Linux（Windows は WSL）で動きます。更新するときも同じコマンドです。

```bash
curl -fsSL https://raw.githubusercontent.com/rbstxt/introcli/main/install.sh | bash
```

Node.js 20以上、FFmpeg、Python 3、zip、unzip が必要です。Mac に Homebrew があれば、足りないものは自動で入ります。描画用の Chromium も一緒に入ります。

本体は `~/.local/share/introcli`、コマンドは `~/.local/bin/introcli`、取得した作品は `~/.cache/introcli` に置かれます。アンインストールするときは、この3つを消してください。

## 使い方

```bash
introcli 1285592106                       # 作品IDでも可
introcli ./intro.sb3 -o intro.mp4         # 手元のファイルから
introcli 1285592106 --4k
introcli 1285592106 --no-blur --bg green  # ブラーなし、背景を緑に
introcli 1285592106 --scout               # 本編の判定結果だけ表示
```

| オプション | 既定値 | 説明 |
| --- | --- | --- |
| `-o, --out <path>` | 自動 | 出力先 |
| `--720p` / `--1080p` / `--4k` | `--1080p` | 解像度 |
| `--fps <n>` | `60` | フレームレート |
| `--no-blur` | ブラーあり | モーションブラーを切る |
| `--blur-amount <0..1>` | `0.5` | ブラーの強さ |
| `--fit <auto\|contain\|cover\|native>` | `auto` | 画角。`auto` はステージの上下を切って16:9にする。`contain` は全体を残す |
| `--bg <original\|green\|#hex>` | `original` | ステージの背景色を差し替える |
| `--sound <name>` / `--start <sec>` / `--duration <sec>` | 自動判定 | 音、開始位置、長さを手動で決める |
| `--from-start` | オフ | 緑の旗から前置きごと書き出す |
| `--days2000-offset <days>` | `9496.25` | 「2000年からの日数」の開始値（既定は 2025-12-31 06:00 UTC） |
| `--workers <n>` | `1` | 並列数。速くなるがメモリを使う |

全オプションは `introcli --help` で確認できます。

## 仕組みと制限

作品を TurboWarp で実行し、時計を1フレームずつ進めて描画します。タイマー、「2000年からの日数」、現在の日時、「○秒待つ」はすべてこの時計に従い、乱数の種も固定です。そのため、PCが遅くても動画はカクつきません。

- 本編は、作品を一度空回しして、音の再生のしかたから探します。サムネイルや Alpha よりイントロを優先します。外れたときは `--sound` か `--start` で指定してください。
- キー操作が必要な作品や、特殊な分岐のある作品は自動では書き出せません。
- 共有されていない作品は取得できません。

## 追加エンジン（任意）

| オプション | エンジン |
| --- | --- |
| `--fastwarp`（`--fw`） | [FastWarp](https://github.com/rbstxt/fastwarp) |
| `--ttw` | [TurboTurboWarp](https://github.com/TurboTurboWarp/1) |

どちらも初めて使うときに固定版を取得します。`--ttw` の取得には Git も必要です。本編の判定には、どちらを選んでも TurboWarp を使います。乱数で絵柄が変わる作品では、エンジンによって違う絵になります。1フレームずれる作品もあります。

## Google Colab（任意）

Colab のGPUで描画することもできます。`colab` コマンドの用意とログインが必要です。

```bash
introcli 1285592106 --colab
introcli 1285592106 --colab --keep   # 続けて使うためにセッションを残す
introcli --stop                      # 残したセッションを止める
```

`--keep` を付けなければ、終わったあとに自動で止まります。

## ライセンス

introcli は [MIT](LICENSE) です。例外は次のとおりです。

| 部分 | ライセンス |
| --- | --- |
| [`src/zsmb/`](src/zsmb)（モーションブラー） | [MIT](src/zsmb/LICENSE)。[Zoidium](https://github.com/rbstxt/zoidium) の ZSMB です |
| [`engines/`](engines)（追加エンジンとの接続部分） | [GPL-3.0](engines/LICENSE) |

エンジン本体はこのリポジトリに含めず、`--fastwarp` か `--ttw` を使ったときだけ、それぞれの配布元から取得します。どちらも GPL-3.0 です。MIT の部分だけを使いたい場合は、`engines/` を消しても動きます。インストール時に npm から入る `@turbowarp/scaffolding` は MPL-2.0、Playwright は Apache-2.0 です。

動画にした作品の権利は、それぞれの作者にあります。

## 開発

```bash
git clone https://github.com/rbstxt/introcli && cd introcli
npm ci && npx playwright install chromium --no-shell
npm test
```
