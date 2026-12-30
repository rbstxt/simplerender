/** Gets projects from Scratch, Placeholder, links and files. */
import * as sb3 from "@simplerender/renderer/project.js";
import { unzip } from "@simplerender/renderer/zip.js";

/** `key`: what to tell the visitor, in locales/*.json. */
export class UserError extends Error {
  constructor(key, values) {
    super(key);
    this.say = { key, values };
  }
}

async function get(url, signal, tries = 3) {
  for (let i = 1, waits = 0; ; i++) {
    try {
      const response = await fetch(url, { signal });
      const wait = response.status === 429 && response.headers.get("Retry-After"); // the limit in worker.js
      if (wait && waits++ < 12) {
        await new Promise((r) => setTimeout(r, wait * 1000));
        i--;
        continue;
      }
      if (response.ok || response.status === 404 || response.status === 403 || i === tries) return response;
    } catch (error) {
      if (signal.aborted || i === tries) throw error;
    }
    await new Promise((r) => setTimeout(r, 400 * i));
  }
}

const PROBLEMS = { "not-sb3": "error.notSb3", "no-json": "error.noJson", format: "error.format" };
const explain = (error) => { throw PROBLEMS[error.code] ? new UserError(PROBLEMS[error.code]) : error; };

/** Projects on Placeholder (share.turbowarp.org) have a UUID, those on Scratch a number. */
export const isShare = (id) => id.includes("-");
export const picture = (id, size) => `https://uploads.scratch.mit.edu/get_image/project/${id}_${size}.png`;
export const pageOf = (id) => (isShare(id) ? `https://share.turbowarp.org/projects/${id}` : `https://scratch.mit.edu/projects/${id}`);

/** Placeholder allows no reading from other sites, so its files come through worker.js. */
async function openShare(id, { signal, onMeta }) {
  const base = `/share/projects/${id}`;
  const [project, info] = await Promise.all(["", "/info"].map((part) => get(base + part, signal)));
  if (project.status === 404) throw new UserError("error.shareGone");
  const failed = [project, info].find((r) => !r.ok);
  if (failed) throw new UserError("error.share", { status: failed.status });
  const { title, assets } = await info.json();
  if (title) onMeta({ title });
  return {
    buffer: await project.arrayBuffer(),
    assetUrl: (name) => (Object.hasOwn(assets, name) ? `/share/assets/${assets[name]}` : null),
  };
}

const scratchAsset = (name) => `https://assets.scratch.mit.edu/internalapi/asset/${encodeURIComponent(name)}/get/`;

/** TurboWarp's proxy supplies the token Scratch asks for. A link can bring one, for a project that is not shared. */
async function openScratch(id, { signal, onMeta, token }) {
  const meta = await get(`https://trampoline.turbowarp.org/api/projects/${id}`, signal);
  if (!token) {
    if (meta.status === 404) throw new UserError("error.notFound");
    if (!meta.ok) throw new UserError("error.info", { status: meta.status });
  }
  if (meta.ok) {
    const { title, author, project_token } = await meta.json();
    token ||= project_token;
    onMeta({ title, author: author?.username });
  }
  const response = await get(`https://projects.scratch.mit.edu/${id}?${new URLSearchParams({ token })}`, signal);
  if (!response.ok) throw new UserError("error.project", { status: response.status });
  return { buffer: await response.arrayBuffer(), assetUrl: scratchAsset };
}

/** A project file anywhere, as in TurboWarp. Read directly, so its site has to allow that. */
async function openUrl(url, { signal }) {
  let response;
  try {
    response = await get(url, signal, 1);
  } catch (error) {
    if (signal.aborted) throw error;
    throw new UserError("error.cors");
  }
  if (!response.ok) throw new UserError("error.link", { status: response.status });
  return { buffer: await response.arrayBuffer(), assetUrl: scratchAsset };
}

/** Title and author, without the project itself. */
export async function describeProject(id, signal) {
  const response = await fetch(isShare(id) ? `/share/projects/${id}/info` : `https://trampoline.turbowarp.org/api/projects/${id}`, { signal });
  if (!response.ok) return {};
  const { title, author } = await response.json();
  return { ...(title && { title }), author: author?.username };
}

/** Downloads a project with all its costumes and sounds. */
export async function downloadProject({ pid, url, token }, { signal, onMeta, onProgress }) {
  const open = url ? openUrl(url, { signal }) : (isShare(pid) ? openShare : openScratch)(pid, { signal, onMeta, token });
  const { buffer, assetUrl } = await open;
  // Scratch sometimes wraps project.json in a zip.
  const zipped = new Uint8Array(buffer, 0, 2).join() === "80,75";
  const files = zipped ? await unzip(buffer) : new Map([["project.json", new Uint8Array(buffer)]]);
  if (!files.has("project.json")) throw new UserError("error.notProject");
  let project;
  try { project = sb3.parseProject(files.get("project.json")); } catch (error) { explain(error); }

  const wanted = [...sb3.assetsOf(project)].filter((name) => !files.has(name));
  const total = wanted.length;
  const missing = [];
  let done = 0;
  await Promise.all(Array.from({ length: 24 }, async () => {
    for (let name; (name = wanted.pop());) {
      const url = assetUrl(name);
      const asset = url && await get(url, signal);
      if (asset?.ok) files.set(name, new Uint8Array(await asset.arrayBuffer()));
      else missing.push(name);
      onProgress(++done / total);
    }
  }));
  return { project, files, missing };
}

export const openProject = async (file) => sb3.openProject(await file.arrayBuffer()).catch(explain);
