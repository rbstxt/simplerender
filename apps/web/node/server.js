/** The whole site on Node.js, without Cloudflare: the files of `npm run build:node`, and worker.js for the rest. Its settings are in ../.env.example. */
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { isShare } from "../share/index.js";
import worker from "../worker.js";
import { answer, disk } from "./disk.js";
import { sqlite } from "./sqlite.js";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".wasm": "application/wasm",
  ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", "": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".wgsl": "text/plain; charset=utf-8",
};

/** So many requests of one visitor in a minute. */
function limiter(limit) {
  let counts = new Map(), minute = 0;
  return { async limit({ key }) {
    const current = Math.floor(Date.now() / 60000);
    if (current !== minute) { counts = new Map(); minute = current; }
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return { success: counts.get(key) <= limit };
  } };
}

/** The files of the app, with the headers of public/_headers. */
async function asset(site, { url, headers, method = "GET" }) {
  const pathname = decodeURIComponent(new URL(url).pathname);
  if (/\0|\\|\/\./.test(pathname)) return new Response(null, { status: 404 });
  let path = pathname.endsWith("/") ? `${pathname}index.html` : pathname;
  let found = await answer(join(site, path), headers, method);
  if (found.status === 404 && !extname(path)) found = await answer(join(site, path += ".html"), headers, method); // /frame
  found.headers.set("Access-Control-Allow-Origin", "*");
  found.headers.set("X-Content-Type-Options", "nosniff");
  found.headers.set("Cache-Control", path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "public, max-age=0, must-revalidate");
  if (found.status < 300) found.headers.set("Content-Type", TYPES[extname(path)] ?? "application/octet-stream");
  return found;
}

/** @param settings as in .env.example; `site` is the folder with the app */
export function serve(settings, site) {
  const data = settings.DATA_DIR || "data", origin = settings.ORIGIN?.replace(/\/$/, "") || `http://localhost:${settings.PORT || 8080}`;
  const env = {
    ...settings, DB: sqlite(join(data, "simplerender.db")), FILES: settings.S3_BUCKET ? undefined : disk(data),
    PROJECT_LIMIT: limiter(60), LIST_LIMIT: limiter(60), ASSET_LIMIT: limiter(3000),
    ASSETS: { fetch: (url) => asset(site, { url, headers: new Headers() }) },
  };
  const server = createServer(async (incoming, outgoing) => {
    try {
      const { method } = incoming, headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) headers.set(name, String(value));
      // Only a proxy of one's own can be believed. It adds the address it saw to the end.
      const passed = settings.TRUST_PROXY ? headers.get("X-Forwarded-For")?.split(",").at(-1).trim() : null;
      headers.set("CF-Connecting-IP", passed || incoming.socket.remoteAddress);
      const asked = new URL(incoming.url, "http://localhost"), url = new URL(origin), reads = method === "GET" || method === "HEAD";
      Object.assign(url, { pathname: asked.pathname, search: asked.search });
      const request = new Request(url, { method, headers, ...(!reads && { body: Readable.toWeb(incoming), duplex: "half" }) });
      let response = reads && !isShare(url.pathname) ? await asset(site, request) : null;
      if (!response || response.status === 404) response = await worker.fetch(request, env);
      outgoing.writeHead(response.status, [...response.headers].flat());
      if (response.body && method !== "HEAD") await pipeline(Readable.fromWeb(response.body), outgoing);
      else { await response.body?.cancel(); outgoing.end(); }
    } catch (error) {
      if (error.code !== "ERR_STREAM_PREMATURE_CLOSE") console.error(error); // otherwise the visitor left
      if (!outgoing.headersSent) outgoing.writeHead(500);
      outgoing.end();
    }
  });
  const hourly = setInterval(() => worker.scheduled(null, env).catch(console.error), 3600e3);
  hourly.unref();
  server.on("close", () => clearInterval(hourly));
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  serve(process.env, fileURLToPath(new URL("../dist", import.meta.url))).listen(port, () => console.log(`http://localhost:${port}`));
}
