import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ZSMB_DIR = path.join(__dirname, "zsmb");

/**
 * Build a self-contained browser JS bundle exposing Zoidium's exact
 * `smart-motion-blur-lite` modules on `window.ZSMB`:
 * - analysisPlan
 * - createEstimator
 * - createSmoothEstimator
 * - reconstructGlsl
 */
export function buildZsmbBrowserBundle() {
  const analysisMode = fs.readFileSync(path.join(ZSMB_DIR, "analysis-mode.js"), "utf8");
  const fastFilter = fs.readFileSync(path.join(ZSMB_DIR, "fast-filter.js"), "utf8");
  const fastScore = fs.readFileSync(path.join(ZSMB_DIR, "fast-score.js"), "utf8");
  const estimator = fs.readFileSync(path.join(ZSMB_DIR, "estimator.js"), "utf8");
  const reconstructGlsl = fs.readFileSync(path.join(ZSMB_DIR, "reconstruct.glsl"), "utf8");

  return `(function () {
  "use strict";
  const modules = {};
  function define(name, factory) {
    const mod = { exports: {} };
    factory(mod, mod.exports, req);
    modules[name] = mod.exports;
  }
  function req(id) {
    if (modules[id]) return modules[id];
    throw new Error("Unknown ZSMB module: " + id);
  }
  define("./analysis-mode.js", function (module, exports, require) {
${analysisMode}
  });
  define("./fast-filter.js", function (module, exports, require) {
${fastFilter}
  });
  define("./fast-score.js", function (module, exports, require) {
${fastScore}
  });
  define("./estimator.js", function (module, exports, require) {
${estimator}
  });
  window.ZSMB = {
    analysisPlan: modules["./analysis-mode.js"].analysisPlan,
    createEstimator: modules["./estimator.js"].createEstimator,
    createSmoothEstimator: modules["./estimator.js"].createSmoothEstimator,
    reconstructGlsl: ${JSON.stringify(reconstructGlsl)},
  };
})();
`;
}
