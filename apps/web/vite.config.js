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
  build: { target: "es2023" },
  // Only for the pages: the relay in worker.js is built separately.
  environments: { client: { build: { rolldownOptions: { input: ["index.html", "frame.html"] } } } },
});
