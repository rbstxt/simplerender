/** What the pages of the browser load: the renderer, the engines, the project. And where they hand in frames and sound. */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readScaffoldingWithVirtualClock } from "@simplerender/core/virtual-clock.js";
import { attachFrameSocket } from "./ws-frames.js";

const here = import.meta.dirname ?? path.dirname(fileURLToPath(import.meta.url));
const TYPES = { ".js": "text/javascript", ".html": "text/html", ".wasm": "application/wasm", ".woff2": "font/woff2" };
const sourceOf = (name) => path.dirname(fileURLToPath(import.meta.resolve(`@simplerender/${name}/project.js`)));
const IMPORTS = { "@simplerender/core/": "/modules/core/", "@simplerender/renderer/": "/modules/renderer/" };
const page = (title, script) => Buffer.from(`<!doctype html>
<meta charset="utf-8">
<title>${title}</title>
<style>html, body { margin: 0; height: 100%; background: #000; overflow: hidden; } iframe { width: 100%; height: 100%; border: 0; }</style>
<script type="importmap">${JSON.stringify({ imports: IMPORTS })}</script>
<body><script type="module" src="${script}"></script></body>
`);

/** `engine`, `engineDir`: an optional engine and where its files were downloaded. */
export async function startServer({ sb3, engine, engineDir, daysOffset, onFrame, onSound, decode }) {
  const folders = { "/modules/core/": sourceOf("core"), "/modules/renderer/": sourceOf("renderer") };
  if (engineDir) folders[`/engines/${engine}/`] = engineDir;
  const files = {
    "/": page("SimpleRender", "/page.js"),
    "/frame.html": page("SimpleRender renderer", "/modules/renderer/frame/main.js"),
    "/page.js": path.join(here, "page.js"),
    "/project.sb3": sb3,
    "/engines/turbowarp/scaffolding.js": readScaffoldingWithVirtualClock({ days2000Offset: daysOffset }),
  };
  if (engine !== "turbowarp") files[`/engines/${engine}/adapter.js`] = path.resolve(here, "../../engines", engine, "adapter.js");
  const read = (name) => {
    const file = files[name];
    if (file) return typeof file === "string" ? fs.readFileSync(file) : file;
    const folder = Object.keys(folders).find((f) => name.startsWith(f));
    if (!folder) return null;
    const at = path.join(folders[folder], name.slice(folder.length));
    return at.startsWith(folders[folder] + path.sep) && fs.statSync(at, { throwIfNoEntry: false })?.isFile() ? fs.readFileSync(at) : null;
  };
  const bodyOf = async (request) => {
    const parts = [];
    for await (const part of request) parts.push(part);
    return Buffer.concat(parts);
  };

  const server = http.createServer(async (request, response) => {
    const { pathname, searchParams } = new URL(request.url, "http://localhost");
    // The renderer runs in a frame without an origin.
    const answer = (status, type, body = "") => {
      response.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" });
      response.end(body);
    };
    try {
      if (request.method === "POST" && pathname === "/decode") return answer(200, "audio/wav", decode(await bodyOf(request)));
      if (request.method === "POST" && pathname === "/part") {
        await onSound(Number(searchParams.get("index")), await bodyOf(request));
        return answer(200, "text/plain");
      }
      const name = decodeURIComponent(pathname), body = request.method === "GET" ? read(name) : null;
      if (body) answer(200, name === "/" ? TYPES[".html"] : TYPES[path.extname(name)] ?? "application/octet-stream", body);
      else answer(name === "/favicon.ico" ? 204 : 404, "text/plain");
    } catch (error) {
      answer(500, "text/plain", String(error?.message ?? error));
    }
  });
  server.on("connection", (socket) => socket.setNoDelay(true));
  attachFrameSocket(server, "/part", (connection) => {
    const index = Number(connection.params.get("index"));
    connection.onMessage(async (message) => {
      try {
        await onFrame(index, message.readUInt32LE(0), message.subarray(4));
        connection.send("ok");
      } catch (error) {
        connection.send(String(error?.message ?? error).replace(/[^ -~]/g, "?").slice(0, 120));
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); },
  };
}
