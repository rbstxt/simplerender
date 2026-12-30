# レンダラー

作品を再生してコマにする部分です。[Web版](../../apps/web)と[コマンド](../cli)が同じものを使います。

`renderProject`（[render.js](src/render.js)）が、本編を探し、画角とfpsを決め、描画までを行います。呼ぶ側は、設定と、途中経過を受け取る関数を渡します。

| 場所 | 役割 |
| --- | --- |
| `src/project.js` | sb3を開き、エンジンに渡す形にする |
| `src/render.js` | 全体の流れ |
| `src/frame/` | 隔離したiframeの中で動く部分。エンジンの起動、モーションブラー（`zsmb.js`）、音 |
| `src/frame/mp4.js` | コマをブラウザで圧縮して、mp4にする（Web版） |
| `src/frame/raw.js` | コマを圧縮せずに外へ渡す（コマンド） |

ページを用意する側は、`/frame.html` で `frame/main.js` を読み込み、エンジンを `/engines/` に置きます。
