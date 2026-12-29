/**
 * Runs for requests that match no file. Pages opened in a browser get index.html.
 *
 * /ID gets index.html with the project's title, description and thumbnail, for link previews.
 *
 * /share passes on projects from Placeholder (share.turbowarp.org), which does not let other sites read them in the browser.
 * Only these addresses are passed on:
 *   /share/projects/ID          project.json
 *   /share/projects/ID/info     {title, assets: {file name: SHA-256}}
 *   /share/assets/SHA-256       one costume or sound
 *
 * /scratch lists projects on Scratch, whose API answers only its own site:
 *   /scratch/users/NAME?offset=0      what a user shares, newest first
 *   /scratch/studios/ID?offset=0      what is in a studio
 * Answers {title, projects: [{id, title, author, shared, views}], next}, where `next` is the following offset or null.
 *
 * Links to finished videos are in share/.
 */
import { isShare, share, tidy } from "./share/index.js";

const SITE = "https://share.turbowarp.org";
const ROUTE = /^\/share\/(?:projects\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(\/info)?|assets\/([0-9a-f]{64}))$/;
const LIST = /^\/scratch\/(users\/[\w-]{1,30}|studios\/\d{1,12})$/;
const LIST_PAGE = 40; // the most Scratch gives at once
const PAGE = /^\/(?:(\d+)|([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}))\/?$/;
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'" };

const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const attribute = (page, pattern) => page.match(pattern)?.[1].replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e]);

const property = (page, name) => attribute(page, new RegExp(`<meta property="og:${name}" content="([^"]*)"`)) ?? "";

/** The title is only on the project's page. The file list is there too, or at its own address in newer versions of the site. */
async function describe(project, response) {
  const page = await response.text();
  const title = property(page, "title");
  const listed = attribute(page, /data-md5exts-to-sha256="([^"]*)"/);
  if (listed) return Response.json({ title, assets: JSON.parse(listed) }, { headers: HEADERS });
  const list = await ask(`${SITE}/api/projects/${project}/assets`, DAY);
  if (!list.ok) return fail(502);
  return Response.json({ title, assets: await list.json() }, { headers: HEADERS });
}

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const YEAR = 365 * DAY;
/** Fetches, keeping good answers at Cloudflare for `seconds`. Failures are never kept. */
const ask = (url, seconds, signal) => fetch(url, {
  signal,
  cf: { cacheEverything: true, cacheTtlByStatus: { "200-299": seconds, "300-599": -1 } },
});
const fail = (status, headers) => new Response(null, { status, headers: { ...HEADERS, ...headers } });

/** One visitor. An IPv6 home has a whole /64 of addresses. */
const visitor = (request) => {
  const ip = request.headers.get("CF-Connecting-IP") ?? "";
  return ip.includes(":") ? ip.split(":", 4).join(":") : ip;
};

/** Lists change at any time, so they are only kept long enough for reloading and paging. */
async function list(request, env, path) {
  const { searchParams } = new URL(request.url);
  const offset = Number(searchParams.get("offset") ?? 0);
  if (!Number.isInteger(offset) || offset < 0 || offset > 10000 || offset % LIST_PAGE) return fail(400);
  const site = request.headers.get("Sec-Fetch-Site");
  if (site && site !== "same-origin") return fail(403);
  if (!(await env.LIST_LIMIT.limit({ key: visitor(request) })).success) return fail(429, { "Retry-After": "10" });

  const api = `https://api.scratch.mit.edu/${path}`;
  const signal = AbortSignal.timeout(10000);
  const isStudio = path.startsWith("studios");
  const [response, studio] = await Promise.all([
    ask(`${api}/projects?limit=${LIST_PAGE}&offset=${offset}`, MINUTE, signal),
    isStudio && !offset ? ask(api, MINUTE, signal) : null,
  ]).catch(() => []);
  const failed = !response ? 504 : [response, studio].find((r) => r && !r.ok)?.status;
  if (failed) {
    await Promise.all([response?.body?.cancel(), studio?.body?.cancel()]);
    return fail(failed === 404 || failed === 504 ? failed : 502);
  }
  const found = await response.json();
  const title = isStudio ? (await studio?.json())?.title : path.split("/")[1];
  return Response.json({
    title,
    projects: found.map((p) => ({ id: String(p.id), title: p.title, author: p.username, shared: p.history?.shared, views: p.stats?.views })),
    next: found.length === LIST_PAGE && offset < 10000 ? offset + LIST_PAGE : null,
  }, { headers: { ...HEADERS, "Cache-Control": `private, max-age=${MINUTE}` } });
}

/** Title, description and thumbnail, or null when the project cannot be read in time. */
async function preview(number, uuid) {
  try {
    const signal = AbortSignal.timeout(4000);
    const response = await ask(uuid ? `${SITE}/projects/${uuid}` : `https://trampoline.turbowarp.org/api/projects/${number}`, 5 * MINUTE, signal);
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    if (uuid) {
      const page = await response.text();
      return { title: property(page, "title"), description: property(page, "description") };
    }
    const { title, instructions, description } = await response.json();
    return { title, description: instructions?.trim() || description, image: `https://uploads.scratch.mit.edu/get_image/project/${number}_480x360.png` };
  } catch (error) {
    console.error(JSON.stringify({ message: "no preview", project: number ?? uuid, error: String(error) }));
    return null;
  }
}

const escape = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const shorten = (text, length) => {
  const letters = [...text.replace(/\s+/g, " ").trim()];
  return letters.length > length ? `${letters.slice(0, length - 1).join("")}…` : letters.join("");
};

/** index.html, describing the project at this address. */
async function page(request, env) {
  const { origin, pathname } = new URL(request.url);
  const index = await env.ASSETS.fetch(new URL("/", origin));
  if (request.headers.get("Sec-Fetch-Mode") === "navigate") return index; // a visitor needs no preview, and should not wait for it
  const [, number, uuid] = pathname.match(PAGE) ?? [];
  const allowed = (number || uuid) && (await env.PROJECT_LIMIT.limit({ key: visitor(request) })).success;
  const project = allowed && await preview(number, uuid);
  if (!project?.title) return index;

  const title = shorten(project.title, 100);
  const description = shorten(project.description ?? "", 200);
  const tags = Object.entries({
    "og:site_name": "SimpleRender", "og:type": "website", "og:url": `${origin}/${number ?? uuid}`,
    "og:title": title, "og:description": description, "og:image": project.image,
    "og:image:width": project.image && "480", "og:image:height": project.image && "360",
  }).filter(([, value]) => value).map(([name, value]) => `<meta property="${name}" content="${escape(value)}">`);
  tags.push(`<meta name="twitter:card" content="${project.image ? "summary_large_image" : "summary"}">`);
  const html = (await index.text())
    .replace(/ *<meta (?:property="og:|name="twitter:)[^>]*>\n?/g, "") // those of the start page
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escape(title)} - SimpleRender</title>`)
    .replace("</head>", () => `  ${tags.join("\n  ")}\n</head>`);
  return new Response(html, { headers: {
    "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=0, must-revalidate", "X-Content-Type-Options": "nosniff",
  } });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (isShare(pathname)) return share(request, env);
    if (pathname.startsWith("/scratch/")) {
      const [, path] = pathname.match(LIST) ?? [];
      if (!path) return fail(404);
      return request.method === "GET" ? list(request, env, path) : fail(405, { Allow: "GET" });
    }
    // While a new version spreads, some servers lack its files. The page in their place would be kept for a year.
    if (/^\/(?:assets|engines|fonts)\//.test(pathname)) return fail(404);
    if (!pathname.startsWith("/share/")) return page(request, env);
    const [, project, info, asset] = pathname.match(ROUTE) ?? [];
    if (!project && !asset) return fail(404);
    if (request.method !== "GET") return fail(405, { Allow: "GET" });
    const { success } = await (asset ? env.ASSET_LIMIT : env.PROJECT_LIMIT).limit({ key: visitor(request) });
    if (!success) return fail(429, { "Retry-After": "10" });

    // An asset is named after its own content, so it can be kept for good. A project never changes
    // but can be deleted, and its title can be edited.
    const response = asset ? await ask(`${SITE}/api/assets/${asset}`, YEAR)
      : info ? await ask(`${SITE}/projects/${project}`, 5 * MINUTE)
      : await ask(`${SITE}/api/projects/${project}`, HOUR);
    if (!response.ok) {
      await response.body?.cancel();
      return fail(response.status);
    }
    if (info) return describe(project, response);
    return new Response(response.body, { headers: {
      ...HEADERS,
      "Content-Type": asset ? "application/octet-stream" : "application/json",
      "Cache-Control": asset ? `public, max-age=${YEAR}, immutable` : `public, max-age=${HOUR}`,
    } });
  },
  scheduled: (event, env) => tidy(env),
};
