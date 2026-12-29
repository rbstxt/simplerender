/**
 * Links to finished videos. Only people on a list may make them, after signing in with Discord.
 *
 *   /auth/login, /auth/callback, /auth/logout   signing in, in a small window so that no finished work is lost
 *   /api/me                                     who is signed in, and whether they may share
 *   /api/videos...                              what they shared: list, upload in parts, delete
 *   /api/members...                             the list of people, for whoever has ADMIN_TOKEN
 *   /v/ID, /v/ID.mp4, /v/ID.jpg                 the page behind a link, the video and a picture of it
 *   /v/ID/play                                  counts that somebody plays it, once a day for each visitor
 *
 * It needs nothing of Cloudflare: `env` has the settings in .env.example, and
 *   DB      a database with the interface of D1, for people and videos (../node/sqlite.js is another)
 *   FILES   where the files go, as described in files.js. Without it S3_* or an R2 bucket, VIDEOS, are used
 */
import { signInAt, whoIs } from "./discord.js";
import { r2, s3 } from "./files.js";
import { watchPage } from "./page.js";
import { visitor } from "./visitor.js";

const DAY = 86400;
export const PART = 5 * 1024 * 1024; // the least S3 and R2 take, except for the last part
const PICTURE_MOST = 2e6;
const SESSION = "session", SESSION_DAYS = 30, STATE = "login";
const VIDEO = /^\/v\/([A-Za-z0-9]{12})(\.mp4|\.jpg|\/play)?$/;

const SAFE = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
const json = (value, status = 200, headers) => Response.json(value, { status, headers: { ...SAFE, ...headers } });
const fail = (status, error, limit) => json({ error, limit }, status);
const now = () => Math.floor(Date.now() / 1000);

const number = (text, standard) => (text && Number(text) >= 0 ? Number(text) : standard);
const limitsOf = (env) => ({
  days: number(env.SHARE_DAYS, 30), bytes: number(env.SHARE_MAX_MB, 200) * 1e6, aDay: number(env.SHARE_PER_DAY, 20), total: number(env.SHARE_TOTAL_GB, 50) * 1e9,
});
const filesOf = (env) => env.FILES ?? (env.S3_BUCKET
  ? s3({ endpoint: env.S3_ENDPOINT, bucket: env.S3_BUCKET, region: env.S3_REGION || undefined, accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY })
  : r2(env.VIDEOS));
const isOn = (env) => Boolean(env.DB && env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET && env.SESSION_SECRET);

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
/** 62 letters do not divide 256: the bytes above are skipped, so that every letter is as likely. */
export function randomId(length) {
  let id = "";
  while (id.length < length) for (const byte of crypto.getRandomValues(new Uint8Array(length))) if (byte < 248 && id.length < length) id += LETTERS[byte % 62];
  return id;
}

const text = new TextEncoder();
const base64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const bytesOf = (code) => Uint8Array.from(atob(code.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const signer = (secret) => crypto.subtle.importKey("raw", text.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

/** A value that only this site can have written, until `until` (seconds). */
export async function seal(value, until, secret) {
  const body = base64(text.encode(JSON.stringify({ value, until })));
  return `${body}.${base64(await crypto.subtle.sign("HMAC", await signer(secret), text.encode(body)))}`;
}
export async function unseal(sealed, secret) {
  try {
    const [body, signature] = sealed.split(".");
    if (!await crypto.subtle.verify("HMAC", await signer(secret), bytesOf(signature), text.encode(body))) return null;
    const { value, until } = JSON.parse(new TextDecoder().decode(bytesOf(body)));
    return until > now() ? value : null;
  } catch {
    return null;
  }
}

async function sameSecret(a, b) {
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest("SHA-256", text.encode(s))));
  const [p, q] = [new Uint8Array(x), new Uint8Array(y)];
  return p.reduce((difference, byte, i) => difference | (byte ^ q[i]), 0) === 0;
}
const isAdmin = async (request, env) => {
  const [, token] = request.headers.get("Authorization")?.match(/^Bearer (.+)$/) ?? [];
  return Boolean(token && env.ADMIN_TOKEN) && sameSecret(token, env.ADMIN_TOKEN);
};

// "__Host-" cookies belong to this host alone and need https, which the development server lacks.
const nameOf = (url, name) => (url.protocol === "https:" ? `__Host-${name}` : name);
const readCookie = (request, name) => request.headers.get("Cookie")?.split(/; */).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
const cookie = (url, name, value, seconds) => `${nameOf(url, name)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${url.protocol === "https:" ? "; Secure" : ""}`;

const userOf = async (request, env) => {
  const sealed = readCookie(request, nameOf(new URL(request.url), SESSION));
  return sealed && env.SESSION_SECRET ? unseal(sealed, env.SESSION_SECRET) : null;
};
/** Those in MEMBERS ("*" for everybody) need no place in the database. */
const isMember = async (env, id) => (env.MEMBERS ?? "").split(/[\s,]+/).some((m) => m === "*" || m === id)
  || Boolean(await env.DB.prepare("SELECT 1 FROM members WHERE id = ?").bind(id).first());

async function auth(request, env, url) {
  if (url.pathname === "/auth/logout") {
    if (request.method !== "POST") return fail(405);
    return new Response(null, { status: 204, headers: { ...SAFE, "Set-Cookie": cookie(url, SESSION, "", 0) } });
  }
  if (request.method !== "GET") return fail(405);
  const back = `${url.origin}/auth/callback`;
  if (url.pathname === "/auth/login") {
    const state = randomId(32);
    return new Response(null, { status: 302, headers: { ...SAFE, Location: signInAt(env, back, state), "Set-Cookie": cookie(url, STATE, state, 600) } });
  }
  if (url.pathname !== "/auth/callback") return fail(404);

  const state = readCookie(request, nameOf(url, STATE)), code = url.searchParams.get("code");
  let session = null;
  if (code && state && url.searchParams.get("state") === state) {
    try {
      session = await seal(await whoIs(env, back, code), now() + SESSION_DAYS * DAY, env.SESSION_SECRET);
    } catch (error) {
      console.error(JSON.stringify({ message: "sign-in failed", error: String(error) }));
    }
  }
  // The window closes itself. Where it cannot, or was not a window of its own, it goes back to the app.
  const nonce = randomId(16);
  const headers = new Headers({ ...SAFE, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'` });
  headers.append("Set-Cookie", cookie(url, STATE, "", 0));
  if (session) headers.append("Set-Cookie", cookie(url, SESSION, session, SESSION_DAYS * DAY));
  return new Response(`<!doctype html><meta charset="utf-8"><title>SimpleRender</title><script nonce="${nonce}">
new BroadcastChannel("account").postMessage(${session ? '"in"' : '"failed"'}); window.close(); setTimeout(() => location.replace("/settings"), 400);
</script>`, { headers });
}

async function body(request) {
  try { return await request.json(); } catch { return {}; }
}
const short = (value, length) => (typeof value === "string" ? [...value.replace(/\s+/g, " ").trim()].slice(0, length).join("") : "");
const within = (value, least, most) => (Number.isFinite(value) && value >= least && value <= most ? value : null);

const remove = async (env, { id, upload }) => {
  const files = filesOf(env);
  if (upload) await files.abort(`v/${id}.mp4`, upload).catch(() => {}); // it may be gone already
  await files.remove([`v/${id}.mp4`, `v/${id}.jpg`]);
  await env.DB.prepare("DELETE FROM videos WHERE id = ?").bind(id).run();
};

/** Deletes what is over: videos whose time is up, and uploads that nobody finished. To be called every hour or so. */
export async function tidy(env) {
  if (!env.DB) return;
  await env.DB.prepare("DELETE FROM plays WHERE day < ?").bind(Math.floor(now() / DAY)).run();
  const { results } = await env.DB.prepare("SELECT id, upload FROM videos WHERE expires < ? OR (upload IS NOT NULL AND created < ?) LIMIT 10").bind(now(), now() - 7200).all();
  for (const video of results) await remove(env, video);
}

const listed = ({ id, title, created, expires, size, plays }) => ({ id, title, created, expires, size, plays });

async function begin(request, env, user) {
  const asked = await body(request), limits = limitsOf(env), files = filesOf(env);
  const size = within(asked.size, 1, Infinity), width = within(asked.width, 16, 8192), height = within(asked.height, 16, 8192);
  const fps = within(asked.fps, 1, 1000), frames = within(asked.frames, 1, 1e7);
  if (!Number.isInteger(size) || !width || !height) return fail(400, "bad");
  if (size > limits.bytes) return fail(413, "large", limits.bytes);
  await tidy(env);
  const id = randomId(12), key = `v/${id}.mp4`, upload = await files.begin(key, "video/mp4"), at = now();
  const project = /^\/[\w-]{1,40}$/.test(asked.project ?? "") ? asked.project : null;
  // One statement, so that uploads at the same time cannot pass the limits together.
  const made = await env.DB.prepare(`INSERT INTO videos (id, owner, title, author, project, width, height, fps, frames, size, upload, created, expires)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE (SELECT COUNT(*) FROM videos WHERE owner = ? AND created > ?) < ? AND (SELECT COALESCE(SUM(size), 0) FROM videos) + ? <= ?`)
    .bind(id, user.id, short(asked.title, 100) || "SimpleRender", short(asked.author, 40), project, width, height, fps, frames, size, upload, at, at + limits.days * DAY,
      user.id, at - DAY, limits.aDay, size, limits.total).run();
  if (made.meta.changes) return json({ id, part: PART }, 201);
  await files.abort(key, upload).catch(() => {});
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM videos WHERE owner = ? AND created > ?").bind(user.id, at - DAY).first();
  return n >= limits.aDay ? fail(429, "daily", limits.aDay) : fail(507, "full");
}

/** Whether there is an MP4 file of the announced size. */
async function isVideo(env, { id, size }) {
  const file = await filesOf(env).read(`v/${id}.mp4`, new Headers({ Range: "bytes=0-11" }));
  return file.headers.get("Content-Range")?.endsWith(`/${size}`) && new TextDecoder("latin1").decode(await file.arrayBuffer()).slice(4, 8) === "ftyp";
}

async function videos(request, env, url) {
  const { method } = request, [id, what, n] = url.pathname.split("/").slice(3);
  const admin = await isAdmin(request, env), user = admin ? null : await userOf(request, env);
  if (!admin && !user) return fail(401);
  if (id === undefined && user) {
    if (method === "GET") {
      const { results } = await env.DB.prepare("SELECT * FROM videos WHERE owner = ? AND upload IS NULL AND expires > ? ORDER BY created DESC").bind(user.id, now()).all();
      return json(results.map(listed));
    }
    if (method !== "POST") return fail(405);
    return await isMember(env, user.id) ? begin(request, env, user) : fail(403);
  }
  const video = id && await env.DB.prepare("SELECT * FROM videos WHERE id = ?").bind(id).first();
  if (!video || (user && video.owner !== user.id)) return fail(404);
  if (what === undefined && method === "DELETE") {
    await remove(env, video);
    return json({});
  }
  const files = filesOf(env);
  // The rest is for an upload that is not finished yet.
  if (!user || !video.upload || !await isMember(env, user.id)) return fail(403);
  const length = Number(request.headers.get("Content-Length"));
  if (what === "parts" && method === "PUT") {
    const partNumber = Number(n), count = Math.ceil(video.size / PART), due = partNumber < count ? PART : video.size - PART * (count - 1);
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > count || length !== due) return fail(400, "bad");
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength !== due) return fail(400, "bad");
    return json({ partNumber, etag: await files.part(`v/${id}.mp4`, video.upload, partNumber, bytes) });
  }
  if (what === "picture" && method === "PUT") {
    if (!(length > 0 && length <= PICTURE_MOST)) return fail(413, "large");
    const picture = await request.arrayBuffer(), head = new Uint8Array(picture, 0, Math.min(3, picture.byteLength));
    if (picture.byteLength > PICTURE_MOST || head.join() !== "255,216,255") return fail(400, "bad");
    await files.put(`v/${id}.jpg`, picture, "image/jpeg");
    return json({});
  }
  if (what === "done" && method === "POST") {
    const { parts } = await body(request);
    try {
      await files.finish(`v/${id}.mp4`, video.upload, parts.map(({ partNumber, etag }) => ({ partNumber: Number(partNumber), etag: String(etag) })));
      if (!await isVideo(env, video)) throw new Error("not the video that was announced");
    } catch (error) {
      console.error(JSON.stringify({ message: "upload failed", id, error: String(error) }));
      await remove(env, video);
      return fail(400, "bad");
    }
    await env.DB.prepare("UPDATE videos SET upload = NULL WHERE id = ?").bind(id).run();
    return json(listed(video));
  }
  return fail(404);
}

/** The people who may share. For the bot. */
async function members(request, env, url) {
  if (!await isAdmin(request, env)) return fail(401);
  const { method } = request, [id] = url.pathname.split("/").slice(3);
  if (id === undefined) {
    if (method !== "GET") return fail(405);
    const [{ results }, total] = await env.DB.batch([
      env.DB.prepare("SELECT m.id, m.name, m.added_by, m.added, COUNT(v.id) AS videos, COALESCE(SUM(v.size), 0) AS bytes FROM members m LEFT JOIN videos v ON v.owner = m.id AND v.upload IS NULL AND v.expires > ? GROUP BY m.id ORDER BY m.added DESC, m.id").bind(now()),
      env.DB.prepare("SELECT COUNT(*) AS videos, COALESCE(SUM(size), 0) AS bytes FROM videos WHERE upload IS NULL AND expires > ?").bind(now()),
    ]);
    return json({ members: results, ...total.results[0], most: limitsOf(env).total });
  }
  if (!/^\d{15,21}$/.test(id)) return fail(400, "bad");
  if (method === "DELETE") {
    const { meta } = await env.DB.prepare("DELETE FROM members WHERE id = ?").bind(id).run();
    return json({ changed: meta.changes > 0 });
  }
  if (method !== "PUT") return fail(405);
  const { name, by } = await body(request);
  const { meta } = await env.DB.prepare("INSERT INTO members (id, name, added_by, added) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING").bind(id, short(name, 80), short(by, 21), now()).run();
  return json({ changed: meta.changes > 0 });
}

async function file(request, env, key, id) {
  if (request.method !== "GET" && request.method !== "HEAD") return fail(405);
  const video = await env.DB.prepare("SELECT 1 FROM videos WHERE id = ? AND upload IS NULL AND expires > ?").bind(id, now()).first();
  if (!video) return fail(404);
  const found = await filesOf(env).read(key, request.headers, request.method);
  if (!found.ok && found.status !== 304) return fail(found.status);
  const headers = new Headers(found.headers);
  for (const [name, value] of Object.entries({
    "Content-Type": key.endsWith(".mp4") ? "video/mp4" : "image/jpeg", "Accept-Ranges": "bytes", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex",
    "Cache-Control": "public, max-age=3600", "Content-Security-Policy": "default-src 'none'", "Cross-Origin-Resource-Policy": "cross-origin",
  })) headers.set(name, value);
  return new Response(found.body, { status: found.status, headers });
}

/** Plays inside Discord are not seen here: it keeps a copy of the video. */
async function play(request, env, url, id) {
  if (request.method !== "POST") return fail(405);
  if (request.headers.has("Origin") && request.headers.get("Origin") !== url.origin) return fail(403);
  const who = visitor(request);
  if (env.PROJECT_LIMIT && !(await env.PROJECT_LIMIT.limit({ key: `play ${who}` })).success) return fail(429);
  const video = await env.DB.prepare("SELECT plays FROM videos WHERE id = ? AND upload IS NULL AND expires > ?").bind(id, now()).first();
  if (!video) return fail(404);
  const day = Math.floor(now() / DAY), about = [id, day, who, request.headers.get("User-Agent")].join("\n");
  const hash = base64(await crypto.subtle.sign("HMAC", await signer(env.SESSION_SECRET), text.encode(about)));
  const { meta } = await env.DB.prepare("INSERT INTO plays (id, day) VALUES (?, ?) ON CONFLICT (id) DO NOTHING").bind(hash, day).run();
  if (!meta.changes) return json({ plays: video.plays });
  await env.DB.prepare("UPDATE videos SET plays = plays + 1 WHERE id = ?").bind(id).run();
  return json({ plays: video.plays + 1 });
}

async function watch(request, env, url) {
  const [, id, kind] = url.pathname.match(VIDEO) ?? [];
  if (!id) return fail(404);
  if (kind === "/play") return play(request, env, url, id);
  if (kind) return file(request, env, `v/${id}${kind}`, id);
  const video = await env.DB.prepare("SELECT * FROM videos WHERE id = ? AND upload IS NULL AND expires > ?").bind(id, now()).first();
  if (!video) return new Response("404", { status: 404, headers: SAFE });
  const html = await (await env.ASSETS.fetch(new URL("/watch", url.origin))).text();
  return new Response(watchPage(html, video, url.origin), { headers: {
    ...SAFE, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=0, must-revalidate", "X-Robots-Tag": "noindex",
    "Content-Security-Policy": "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  } });
}

export const isShare = (pathname) => /^\/(?:auth|api|v)\//.test(pathname);

/** Answers requests for the addresses above. */
export async function share(request, env) {
  const url = new URL(request.url), { pathname } = url;
  if (!isOn(env)) return fail(404, "off");
  if (pathname.startsWith("/v/")) return watch(request, env, url);
  // Cookies are sent along with requests that other sites make visitors send.
  if (request.method !== "GET" && request.headers.has("Origin") && request.headers.get("Origin") !== url.origin) return fail(403);
  if (pathname.startsWith("/auth/")) return auth(request, env, url);
  if (/^\/api\/videos(\/|$)/.test(pathname)) return videos(request, env, url);
  if (/^\/api\/members(\/|$)/.test(pathname)) return members(request, env, url);
  if (pathname !== "/api/me") return fail(404);
  const user = await userOf(request, env);
  return json(user ? { user, allowed: await isMember(env, user.id) } : { user: null, allowed: false });
}
