# 追加エンジン

このフォルダーは GPL-3.0（[LICENSE](LICENSE)）です。ほかの部分は MIT です。コマンドは、このフォルダーがなくても標準のTurboWarpで動きます。

各エンジンは2つのファイルでつながります。

- `setup.sh <保存先>`: エンジン本体の固定版を取得し、`web/` と `dist/` を置きます。本体はこのリポジトリに含まれません。
- `adapter.js`: `load(config, time)` を公開し、`{player, webglRenderer}` を返します。`player` は `canvas`、`greenFlag()`、`step()`、`draw()`、`error` を持ちます。

`config.svgDetail` があれば、拡大されたSVGを細かく描き直します（計算は MIT の `packages/core/src/svg-detail.js`）。

`config.isGray` があれば、「色」の効果が白や灰色に色を乗せないようにします。シェーダーは `packages/core/src/color-effect.js` が書き換えるので、アダプターはシェーダーを通らない計算だけを直します。

コマンドでは `--fastwarp` か `--ttw` を指定したときだけ取得します。Web版はビルドするときに両方を取得します。

| 名前 | 本体 | ライセンス |
| --- | --- | --- |
| `fastwarp` | [rbstxt/fastwarp](https://github.com/rbstxt/fastwarp) | GPL-3.0（一部は別ライセンス。取得先の `LICENSES/` を参照） |
| `ttw` | [TurboTurboWarp/1](https://github.com/TurboTurboWarp/1) | GPL-3.0 |
