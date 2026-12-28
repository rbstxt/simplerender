import { autoPatchEngineClock, inspectProjectFeatures, readTwConfig, solidBackdropSvg } from "@simplerender/core/project.js";
import { unzip, zip } from "./zip.js";

export class UserError extends Error {}

const assetName = (a) => a.md5ext || `${a.assetId}.${a.dataFormat}`;
const assetsOf = (project) => new Set(project.targets.flatMap((t) => [...t.costumes, ...t.sounds]).map(assetName));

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

function parse(bytes) {
  let project;
  try {
    project = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new UserError("Scratch 3の形式ではないため、読み込めません。");
  }
  if (!project.targets) throw new UserError("Scratch 3の形式ではないため、読み込めません。");
  return project;
}

/** Projects on Placeholder (share.turbowarp.org) have a UUID, those on Scratch a number. */
export const isShare = (id) => id.includes("-");
export const pageOf = (id) => (isShare(id) ? `https://share.turbowarp.org/projects/${id}` : `https://scratch.mit.edu/projects/${id}`);

/** Placeholder allows no reading from other sites, so its files come through worker.js. */
async function openShare(id, { signal, onMeta }) {
  const base = `/share/projects/${id}`;
  const [project, info] = await Promise.all(["", "/info"].map((part) => get(base + part, signal)));
  if (project.status === 404) throw new UserError("作品が見つかりません。Placeholderの公開期限が切れたか、削除された可能性があります。");
  const failed = [project, info].find((r) => !r.ok);
  if (failed) throw new UserError(`Placeholderから作品を取得できませんでした（HTTP ${failed.status}）。時間をおいて再試行してください。`);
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
    if (meta.status === 404) throw new UserError("作品が見つかりません。共有されているか確認してください。");
    if (!meta.ok) throw new UserError(`作品の情報を取得できませんでした（HTTP ${meta.status}）。時間をおいて再試行してください。`);
  }
  if (meta.ok) {
    const { title, author, project_token } = await meta.json();
    token ||= project_token;
    onMeta({ title, author: author?.username });
  }
  const response = await get(`https://projects.scratch.mit.edu/${id}?${new URLSearchParams({ token })}`, signal);
  if (!response.ok) throw new UserError(`作品をダウンロードできませんでした（HTTP ${response.status}）。`);
  return { buffer: await response.arrayBuffer(), assetUrl: scratchAsset };
}

/** A project file anywhere, as in TurboWarp. Read directly, so its site has to allow that. */
async function openUrl(url, { signal }) {
  let response;
  try {
    response = await get(url, signal, 1);
  } catch (error) {
    if (signal.aborted) throw error;
    throw new UserError("リンク先のファイルを読み込めません。URLが間違っているか、相手のサイトが他のサイトからの読み込み（CORS）を許可していません。");
  }
  if (!response.ok) throw new UserError(`リンク先のファイルを取得できませんでした（HTTP ${response.status}）。`);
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
  if (!files.has("project.json")) throw new UserError("Scratchの作品ファイルではないため、読み込めません。");
  const project = parse(files.get("project.json"));

  const wanted = [...assetsOf(project)].filter((name) => !files.has(name));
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

export async function openProject(file) {
  let files;
  try {
    files = await unzip(await file.arrayBuffer());
  } catch {
    throw new UserError("sb3ファイルとして読み込めません。");
  }
  if (!files.has("project.json")) throw new UserError("sb3ファイルの中にproject.jsonがありません。");
  const project = parse(files.get("project.json"));
  return { project, files, missing: [...assetsOf(project)].filter((name) => !files.has(name)) };
}

/** Builds the .sb3 given to the engines, with the backdrop replaced when `background` is a color. `size`, `runtimeOptions`: instead of the project's own. */
export function prepareProject({ project: original, files: originals }, { background, fps, size, runtimeOptions }) {
  const project = structuredClone(original);
  const files = new Map(originals);
  const twconfig = readTwConfig(project);
  const stage = project.targets.find((t) => t.isStage);
  if (size || runtimeOptions) {
    if (size) [twconfig.width, twconfig.height] = size;
    if (runtimeOptions) twconfig.runtimeOptions = { ...twconfig.runtimeOptions, ...runtimeOptions };
    // Engines read the first one, so it takes the place of the project's own.
    const others = Object.entries(stage.comments ?? {}).filter(([, c]) => !String(c?.text).includes(" // _twconfig_"));
    stage.comments = Object.fromEntries([...others, ["simplerender", {
      blockId: null, x: 0, y: 0, width: 350, height: 170, minimized: true, text: `${JSON.stringify(twconfig)} // _twconfig_`,
    }]]);
  }
  const stageWidth = Number(twconfig.width) || 480;
  const stageHeight = Number(twconfig.height) || 360;
  autoPatchEngineClock(project, fps);
  if (background !== "original") {
    const assetId = background.slice(1).padStart(32, "0");
    files.set(`${assetId}.svg`, new TextEncoder().encode(solidBackdropSvg(background, stageWidth, stageHeight)));
    stage.costumes = stage.costumes.map(({ name }) => ({
      name, assetId, md5ext: `${assetId}.svg`, dataFormat: "svg", bitmapResolution: 1,
      rotationCenterX: stageWidth / 2, rotationCenterY: stageHeight / 2,
    }));
  }
  files.set("project.json", new TextEncoder().encode(JSON.stringify(project)));
  const sounds = project.targets.map((t) => ({
    name: t.name,
    sounds: t.sounds.map((s) => ({ name: s.name, file: assetName(s), duration: s.rate ? s.sampleCount / s.rate : 0 })),
  }));
  const { readsPixels, readsColors } = inspectProjectFeatures(project);
  return { sb3: new Blob(zip(files)), readsPixels, readsColors, twconfig, stageWidth, stageHeight, sounds };
}
