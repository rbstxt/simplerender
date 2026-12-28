import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "render-1zworks-com",
    compatibilityDate: "2026-12-07",
    domains: ["render.1zworks.com"],
    workersDev: false,
    entrypoint: "./worker.js",
    env: {
      ASSETS: bindings.assets(),
      // per visitor
      PROJECT_LIMIT: bindings.rateLimit({ namespace: "7301", simple: { limit: 60, period: 60 } }),
      LIST_LIMIT: bindings.rateLimit({ namespace: "7303", simple: { limit: 60, period: 60 } }),
      ASSET_LIMIT: bindings.rateLimit({ namespace: "7302", simple: { limit: 3000, period: 60 } }),
    },
    assets: {
      notFoundHandling: "single-page-application", // /<project number> opens the app
    },
  },
});
