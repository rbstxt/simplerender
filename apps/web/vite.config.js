import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { execFileSync } from "node:child_process";
import { defineConfig } from "vite";

// The renderer frame is sandboxed and has no origin of its own, so its files need CORS.
// public/_headers does the same on Cloudflare.
const cors = { origin: "*" };

// The commit that is built, with a + if files were changed since. Empty outside of a git checkout.
const git = (...args) => execFileSync("git", args, { cwd: import.meta.dirname, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const commit = () => {
  try { return git("rev-parse", "--short=7", "HEAD") + (git("status", "--porcelain", "--untracked-files=no") && "+"); } catch { return ""; }
};

// `npm run build:node` makes plain files for any server, in dist/.
export default defineConfig(({ mode }) => ({
  plugins: [react(), mode === "node" ? null : cloudflare()],
  define: { __COMMIT__: JSON.stringify(commit()) },
  server: { cors, fs: { allow: ["../.."] } },
  preview: { cors },
  // Older targets turn light-dark() into something that only follows the system, not the visitor's choice.
  build: { target: "es2023", cssTarget: ["chrome123", "firefox141", "safari26"] },
  // Only for the pages: the relay in worker.js is built separately.
  environments: { client: { build: { rolldownOptions: { input: ["index.html", "frame.html", "watch.html"] } } } },
}));
