import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "render-1zworks-com",
    compatibilityDate: "2026-12-07",
    domains: ["render.1zworks.com"],
    workersDev: false,
    assets: { notFoundHandling: "single-page-application" }, // /<project number> opens the app
  },
});
