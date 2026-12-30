# SimpleRender CLI

Scratchのイントロを、URLを渡すだけで1080pの動画にするコマンドです。モーションブラーと音声が付き、作品の中から本編のイントロを自動で探します。

```bash
simplerender https://scratch.mit.edu/projects/1285592106/
```

## インストール

macOS と Linux（Windows は WSL）で動きます。更新するときも同じコマンドです。

```bash
curl -fsSL https://raw.githubusercontent.com/rbstxt/simplerender/main/install.sh | bash
```

Node.js 20以上、FFmpeg、Python 3 が必要です。Mac に Homebrew があれば、足りないものは自動で入ります。描画用の Chromium も一緒に入ります。

本体は `~/.local/share/simplerender`、コマンドは `~/.local/bin/simplerender`、取得した作品は `~/.cache/simplerender` に置かれます。アンインストールするときは、この3つを消してください。

## 使い方

```bash
simplerender 1285592106                       # 作品IDでも可
simplerender https://share.turbowarp.org/projects/…   # Placeholderの作品も可
simplerender ./intro.sb3 -o intro.mp4         # 手元のファイルから
simplerender 1285592106 --4k
simplerender 1285592106 --no-blur --bg green  # ブラーなし、背景を緑に
simplerender 1285592106 --scout               # 本編の判定結果だけ表示
```

| オプション | 既定値 | 説明 |
| --- | --- | --- |
| `-o, --out <path>` | 自動 | 出力先 |
| `--720p` / `--1080p` / `--4k` | `--1080p` | 解像度 |
| `--fps <auto\|n>` | `auto` | フレームレート。`auto` は作品に合わせる（最大60） |
| `--no-blur` | ブラーあり | モーションブラーを切る |
| `--blur-amount <0..1>` | `0.5` | ブラーの強さ |
| `--fit <auto\|crop\|contain\|cover\|native>` | `auto` | 画角。`auto` は黒帯のある作品だけ上下を切って16:9にし、4:3の作品はその比率のまま。`crop` は必ず16:9に切る。`contain` は全体を残す |
| `--bg <original\|green\|#hex>` | `original` | ステージの背景色を差し替える |
| `--sound <name>` / `--start <sec>` / `--duration <sec>` | 自動判定 | 音、開始位置、長さを手動で決める |
| `--no-svg-upscale` | オン | 拡大されたSVGコスチュームを、映る大きさで描き直す機能を切る |
| `--tint-grays` | オフ | 「色」の効果をかけた白、灰色、黒に、Scratchと同じように色を乗せる |
| `--sounds <auto\|effects\|song\|range\|all>` | `auto` | 動画に入れる音。`effects` は選んだ曲と、本編で鳴る効果音、`song` は選んだ曲だけ、`range` は大部分が範囲に入る音、`all` は範囲で鳴る音すべて。`auto` は `effects` と同じで、開始位置か長さを決めたときは `range` |
| `--from-start` | オフ | 緑の旗から前置きごと書き出す |
| `--days2000-offset <days>` | `9496.25` | 「2000年からの日数」の開始値（既定は 2025-12-31 06:00 UTC） |
| `--workers <n>` | `1` | 並列数。速くなるがメモリを使う |

全オプションは `simplerender --help` で確認できます。

## 仕組みと制限

[Web版](../../apps/web)と同じ[レンダラー](../renderer)を、画面に出ない Chromium の中で動かし、できたコマを FFmpeg で動画にします。作品は TurboWarp で実行し、時計を1フレームずつ進めて描画します。タイマー、「2000年からの日数」、現在の日時、「○秒待つ」はすべてこの時計に従い、乱数の種も固定です。そのため、PCが遅くても動画はカクつきません。

- 本編は、作品を一度空回しして、音の再生のしかたから探します。サムネイルや Alpha よりイントロを優先します。外れたときは `--sound` か `--start` で指定してください。
- キー操作が必要な作品や、特殊な分岐のある作品は自動では書き出せません。
- 共有されていない作品は取得できません。

## 追加エンジン（任意）

| オプション | エンジン |
| --- | --- |
| `--fastwarp`（`--fw`） | [FastWarp](https://github.com/rbstxt/fastwarp) |
| `--ttw` | [TurboTurboWarp](https://github.com/TurboTurboWarp/1) |

どちらも初めて使うときに固定版を取得します。`--ttw` の取得には Git も必要です。乱数で絵柄が変わる作品では、エンジンによって違う絵になります。1フレームずれる作品もあります。

## Google Colab（任意）

Colab のGPUで描画することもできます。`colab` コマンドの用意とログインが必要です。

```bash
simplerender 1285592106 --colab
simplerender 1285592106 --colab --keep   # 続けて使うためにセッションを残す
simplerender --stop                      # 残したセッションを止める
```

`--keep` を付けなければ、終わったあとに自動で止まります。
