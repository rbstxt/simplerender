import { bindings, defineConfig, triggers } from "cf/config";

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
      // Links to videos, see README.md. Without these lines the app has no such feature.
      DB: bindings.d1({ name: "simplerender" }),
      VIDEOS: bindings.r2({ name: "simplerender-videos" }),
      DISCORD_CLIENT_ID: bindings.secret(),
      DISCORD_CLIENT_SECRET: bindings.secret(),
      SESSION_SECRET: bindings.secret(),
      ADMIN_TOKEN: bindings.secret(),
    },
    triggers: [triggers.scheduled({ schedule: "17 * * * *" })], // deletes videos whose time is up
    assets: {
      notFoundHandling: "single-page-application", // /<project number> opens the app
      runWorkerFirst: ["/auth/*", "/api/*", "/v/*"], // pages opened in a browser get the app otherwise
    },
  },
});
