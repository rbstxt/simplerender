import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { disk } from "../node/disk.js";
import { serve } from "../node/server.js";
import { sqlite } from "../node/sqlite.js";
import { s3 } from "../share/files.js";
import { PART, seal, share, tidy, unseal } from "../share/index.js";
import { watchPage } from "../share/page.js";

const SECRET = "test", HOUR = 3600, SITE = "https://render.example";
const later = () => Math.floor(Date.now() / 1000) + HOUR;
const folder = (t) => { const path = mkdtempSync(join(tmpdir(), "share-")); t.after(() => rmSync(path, { recursive: true, force: true })); return path; };
const ASSETS = { fetch: async () => new Response("<head><title>SimpleRender</title></head>") };
const base = { ASSETS, DISCORD_CLIENT_ID: "1", DISCORD_CLIENT_SECRET: "x", SESSION_SECRET: SECRET, ADMIN_TOKEN: "admin" };
/** A file that begins as an MP4 does. */
const film = (size) => { const bytes = new Uint8Array(size).map((_, i) => i % 251); bytes.set(new TextEncoder().encode("ftypisom"), 4); return bytes; };
const JPEG = new Uint8Array([255, 216, 255, 224, 1, 2]);

/** Asks the way a browser does for user `id`, or as the bot does for "admin". */
function visitor(env) {
  return async (id, method, path, value, headers = {}) => {
    const raw = value instanceof Uint8Array, body = value === undefined ? undefined : raw ? value : JSON.stringify(value);
    const signed = id === "admin" ? { Authorization: "Bearer admin" } : id ? { Cookie: `__Host-session=${await seal({ id, name: `user ${id}` }, later(), SECRET)}` } : {};
    return share(new Request(`${SITE}${path}`, { method, body, headers: { ...(body && { "Content-Length": String(raw ? body.length : Buffer.byteLength(body)) }), ...signed, ...headers } }), env);
  };
}
async function upload(ask, id, bytes, details = {}) {
  const begun = await (await ask(id, "POST", "/api/videos", { title: "Intro", author: "me", project: "/123", width: 1920, height: 1080, size: bytes.length, ...details })).json();
  await ask(id, "PUT", `/api/videos/${begun.id}/picture`, JPEG);
  const parts = [];
  for (let n = 1; (n - 1) * PART < bytes.length; n++) parts.push(await (await ask(id, "PUT", `/api/videos/${begun.id}/parts/${n}`, bytes.slice((n - 1) * PART, n * PART))).json());
  return { id: begun.id, done: await ask(id, "POST", `/api/videos/${begun.id}/done`, { parts }) };
}

test("a session cannot be changed or outlive its time", async () => {
  const sealed = await seal({ id: "1" }, later(), SECRET), [body, signature] = sealed.split(".");
  assert.deepEqual(await unseal(sealed, SECRET), { id: "1" });
  assert.equal(await unseal(sealed, "other"), null);
  assert.equal(await unseal(`${body}x.${signature}`, SECRET), null);
  assert.equal(await unseal("nonsense", SECRET), null);
  assert.equal(await unseal(await seal({ id: "1" }, 1, SECRET), SECRET), null);
});

test("only people on the list share, and only the owner deletes", async (t) => {
  const env = { ...base, DB: sqlite(":memory:"), FILES: disk(folder(t)) }, ask = visitor(env);
  const [one, two] = ["100000000000000001", "100000000000000002"];
  assert.equal((await ask(one, "GET", "/api/members")).status, 401);
  assert.equal((await ask(one, "POST", "/api/videos", { size: 20, width: 100, height: 100 })).status, 403);
  assert.equal((await ask(null, "POST", "/api/videos", {})).status, 401);
  for (const id of [one, two]) assert.deepEqual(await (await ask("admin", "PUT", `/api/members/${id}`, { name: "A", by: "9" })).json(), { changed: true });
  assert.equal((await ask(one, "POST", "/api/videos", {}, { Origin: "https://elsewhere.example" })).status, 403);
  assert.deepEqual(await (await ask(one, "GET", "/api/me")).json(), { user: { id: one, name: `user ${one}` }, allowed: true });

  const bytes = film(PART + 1000), { id, done } = await upload(ask, one, bytes);
  assert.equal(done.status, 200);
  assert.equal((await (await ask(one, "GET", "/api/videos")).json())[0].id, id);
  assert.deepEqual(await (await ask(two, "GET", "/api/videos")).json(), []);

  const whole = await ask(null, "GET", `/v/${id}.mp4`);
  assert.equal(whole.headers.get("Content-Type"), "video/mp4");
  assert.deepEqual(new Uint8Array(await whole.arrayBuffer()), bytes);
  const some = await ask(null, "GET", `/v/${id}.mp4`, undefined, { Range: `bytes=${PART - 2}-${PART + 1}` });
  assert.deepEqual([some.status, some.headers.get("Content-Range")], [206, `bytes ${PART - 2}-${PART + 1}/${bytes.length}`]);
  assert.deepEqual(new Uint8Array(await some.arrayBuffer()), bytes.slice(PART - 2, PART + 2));
  assert.equal((await ask(null, "GET", `/v/${id}.jpg`)).status, 200);
  assert.match(await (await ask(null, "GET", `/v/${id}`)).text(), new RegExp(`property="og:video" content="${SITE}/v/${id}.mp4"`));

  assert.equal((await ask(two, "DELETE", `/api/videos/${id}`)).status, 404);
  const play = (agent) => ask(null, "POST", `/v/${id}/play`, undefined, { "CF-Connecting-IP": "1.2.3.4", "User-Agent": agent });
  for (const [agent, plays] of [["a", 1], ["a", 1], ["b", 2]]) assert.deepEqual(await (await play(agent)).json(), { plays });
  assert.equal((await (await ask(one, "GET", "/api/videos")).json())[0].plays, 2);
  assert.equal((await ask(null, "POST", `/v/${id}/play`, undefined, { Origin: "https://elsewhere.example" })).status, 403);

  const { members, videos } = await (await ask("admin", "GET", "/api/members")).json();
  assert.deepEqual([videos, members.find((m) => m.id === one).videos, members.find((m) => m.id === two).videos], [1, 1, 0]);
  await ask("admin", "DELETE", `/api/members/${one}`);
  assert.equal((await ask(one, "POST", "/api/videos", {})).status, 403);
  assert.equal((await ask(one, "DELETE", `/api/videos/${id}`)).status, 200);
  assert.equal((await ask(null, "GET", `/v/${id}.mp4`)).status, 404);
});

test("limits hold, other files are refused, and old videos go", async (t) => {
  const path = folder(t), env = { ...base, MEMBERS: "*", SHARE_MAX_MB: "1", SHARE_PER_DAY: "2", DB: sqlite(":memory:"), FILES: disk(path) }, ask = visitor(env);
  const large = await ask("1", "POST", "/api/videos", { size: 1e6 + 1, width: 100, height: 100 });
  assert.deepEqual([large.status, await large.json()], [413, { error: "large", limit: 1e6 }]);
  assert.equal((await upload(ask, "1", new Uint8Array(100))).done.status, 400);
  const { id } = await upload(ask, "1", film(100));
  await upload(ask, "1", film(100));
  const daily = await ask("1", "POST", "/api/videos", { size: 100, width: 100, height: 100 });
  assert.deepEqual([daily.status, await daily.json()], [429, { error: "daily", limit: 2 }]);
  const full = await visitor({ ...env, SHARE_TOTAL_GB: "0.0000001" })("2", "POST", "/api/videos", { size: 100, width: 100, height: 100 });
  assert.equal(full.status, 507);
  assert.deepEqual(readdirSync(join(path, "uploads")), []);

  await env.DB.prepare("UPDATE videos SET expires = 1 WHERE id = ?").bind(id).run();
  assert.equal((await ask(null, "GET", `/v/${id}`)).status, 404);
  await tidy(env);
  assert.equal(readdirSync(join(path, "v")).length, 2); // the other one and its picture
});

test("without its settings there is no such feature", async () => {
  const response = await share(new Request(`${SITE}/api/me`), {});
  assert.deepEqual([response.status, await response.json()], [404, { error: "off" }]);
});

test("the page behind a link cannot be broken by a title", () => {
  const page = watchPage("<title>x</title></head>", { id: "a", title: `"></script><script>`, author: "", project: null, width: 1920, height: 1080 }, SITE);
  assert.ok(page.match(/<\/?script/g).length === 2);
  assert.match(page, /og:image:width" content="1280"/);
});

test("any storage that speaks S3 will do", async (t) => {
  const store = disk(folder(t)), seen = [];
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://s3"), key = url.pathname.replace("/bucket/", ""), upload = url.searchParams.get("uploadId"), n = url.searchParams.get("partNumber"), { method } = request;
    const bytes = Buffer.concat(await Array.fromAsync(request));
    seen.push(request.headers.authorization);
    const send = (status, body = "", headers = {}) => { response.writeHead(status, headers); response.end(body); };
    if (method === "POST" && url.searchParams.has("uploads")) return send(200, `<UploadId>${await store.begin()}</UploadId>`);
    if (method === "PUT" && upload) return send(200, "", { ETag: `"${await store.part(key, upload, n, bytes)}"` });
    if (method === "POST") {
      const parts = [...String(bytes).matchAll(/<PartNumber>(\d+)<\/PartNumber><ETag>"(\d+)"<\/ETag>/g)].map(([, partNumber]) => ({ partNumber: Number(partNumber) }));
      await store.finish(key, upload, parts);
      return send(200, "<CompleteMultipartUploadResult/>");
    }
    if (method === "DELETE") { await (upload ? store.abort(key, upload) : store.remove([key])); return send(204); }
    if (method === "PUT") { await store.put(key, bytes); return send(200); }
    const found = await store.read(key, new Headers(request.headers), method);
    send(found.status, found.body ? Buffer.from(await found.arrayBuffer()) : "", Object.fromEntries(found.headers));
  });
  await new Promise((resolve) => server.listen(0, resolve));
  t.after(() => server.close());
  const env = { ...base, MEMBERS: "1", DB: sqlite(":memory:"), S3_ENDPOINT: `http://localhost:${server.address().port}`, S3_BUCKET: "bucket", S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "key" };
  const ask = visitor(env), bytes = film(PART + 10), { id, done } = await upload(ask, "1", bytes);
  assert.equal(done.status, 200);
  const some = await ask(null, "GET", `/v/${id}.mp4`, undefined, { Range: "bytes=-10" });
  assert.deepEqual([some.status, new Uint8Array(await some.arrayBuffer())], [206, bytes.slice(-10)]);
  assert.equal((await ask(null, "HEAD", `/v/${id}.mp4`)).headers.get("Content-Length"), String(bytes.length));
  assert.equal((await ask("1", "DELETE", `/api/videos/${id}`)).status, 200);
  assert.equal((await s3({ endpoint: env.S3_ENDPOINT, bucket: "bucket", accessKeyId: "id", secretAccessKey: "key" }).read(`v/${id}.mp4`, new Headers())).status, 404);
  assert.ok(seen.every((a) => /^AWS4-HMAC-SHA256 Credential=id\//.test(a)));
});

test("the server for Node.js serves the app and the rest", async (t) => {
  const site = folder(t);
  writeFileSync(join(site, "index.html"), "<title>app</title>");
  writeFileSync(join(site, "frame.html"), "frame");
  const server = serve({ ...base, MEMBERS: "1", DATA_DIR: folder(t), ORIGIN: SITE }, site);
  await new Promise((resolve) => server.listen(0, resolve));
  t.after(() => server.close());
  const get = (path, options) => fetch(`http://localhost:${server.address().port}${path}`, options);
  const home = await get("/");
  assert.deepEqual([await home.text(), home.headers.get("Access-Control-Allow-Origin"), home.headers.get("Content-Type")], ["<title>app</title>", "*", "text/html; charset=utf-8"]);
  assert.equal(await (await get("/frame")).text(), "frame");
  assert.equal(await (await get("/settings/about")).text(), "<title>app</title>");
  assert.equal((await get("/assets/none.js")).status, 404);
  assert.equal((await get("/%2e%2e/%2e%2e/etc/passwd")).headers.get("Content-Type"), "text/html; charset=utf-8");
  const login = await get("/auth/login", { redirect: "manual" });
  assert.equal(new URL(login.headers.get("Location")).searchParams.get("redirect_uri"), `${SITE}/auth/callback`);
  const Cookie = `__Host-session=${await seal({ id: "1", name: "A" }, later(), SECRET)}`;
  assert.equal((await (await get("/api/me", { headers: { Cookie } })).json()).allowed, true);
  const made = await get("/api/videos", { method: "POST", headers: { Cookie }, body: JSON.stringify({ size: 100, width: 100, height: 100 }) });
  assert.equal(made.status, 201);
});
