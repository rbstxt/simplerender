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
      // R2 has 10 GB for nothing, then takes $0.0185 for each GB a month: at most about $9 here.
      SHARE_DAYS: bindings.text("365"),
      SHARE_MAX_MB: bindings.text("1000"),
      SHARE_PER_DAY: bindings.text("100"),
      SHARE_TOTAL_GB: bindings.text("500"),
      DISCORD_CLIENT_ID: bindings.secret(),
      DISCORD_CLIENT_SECRET: bindings.secret(),
      SESSION_SECRET: bindings.secret(),
      ADMIN_TOKEN: bindings.secret(),
    },
    triggers: [triggers.scheduled({ schedule: "17 * * * *" })], // deletes videos whose time is up
    // Whatever is not a file goes to worker.js, which also opens the app at /<project number> and the like.
    assets: { notFoundHandling: "none" },
  },
});
