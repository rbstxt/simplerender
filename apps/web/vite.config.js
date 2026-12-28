import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The renderer frame is sandboxed and has no origin of its own, so its files need CORS.
// public/_headers does the same on Cloudflare.
const cors = { origin: "*" };

export default defineConfig({
  plugins: [react(), cloudflare()],
  server: { cors, fs: { allow: ["../.."] } },
  preview: { cors },
  // Older targets turn light-dark() into something that only follows the system, not the visitor's choice.
  build: { target: "es2023", cssTarget: ["chrome123", "firefox141", "safari26"] },
  // Only for the pages: the relay in worker.js is built separately.
  environments: { client: { build: { rolldownOptions: { input: ["index.html", "frame.html"] } } } },
});
