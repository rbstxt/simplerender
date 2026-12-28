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

const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
/** Projects on Placeholder (share.turbowarp.org) have a UUID, those on Scratch a number. */
export const isShare = (id) => id.includes("-");
export const pageOf = (id) => (isShare(id) ? `https://share.turbowarp.org/projects/${id}` : `https://scratch.mit.edu/projects/${id}`);
export const idInPath = (path) => path.match(new RegExp(`^/(\\d+|${UUID})/?$`))?.[1];

const PROJECT = new RegExp([
  new RegExp(`share\\.turbowarp\\.org/projects/(${UUID})`),
  /scratch\.mit\.edu\/projects\/(\d+)/,
  /(?:turbowarp|fastwarp)\.org\/(?:[^\s#]*#)?(\d+)/,
  /ttw\.kobajin\.com\/?[^\s#]*#(\d+)/, // e.g. /?fps=250#123
  /(?<![\w/.#=&?%-])(\d{4,})(?![\w.-])/,
].map((r) => r.source).join("|"), "g");

/** Finds every project in pasted text: links to Scratch, Placeholder and the players, or bare numbers. Other URL parameters are ignored. */
export const projectIds = (text) => [...new Set([...text.matchAll(PROJECT)].map((m) => m.slice(1).find(Boolean)))];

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

/** TurboWarp's proxy supplies the token Scratch asks for. */
async function openScratch(id, { signal, onMeta }) {
  const meta = await get(`https://trampoline.turbowarp.org/api/projects/${id}`, signal);
  if (meta.status === 404) throw new UserError("作品が見つかりません。共有されているか確認してください。");
  if (!meta.ok) throw new UserError(`作品の情報を取得できませんでした（HTTP ${meta.status}）。時間をおいて再試行してください。`);
  const { title, author, project_token: token } = await meta.json();
  onMeta({ title, author: author?.username });
  const response = await get(`https://projects.scratch.mit.edu/${id}?token=${token}`, signal);
  if (!response.ok) throw new UserError(`作品をダウンロードできませんでした（HTTP ${response.status}）。`);
  return {
    buffer: await response.arrayBuffer(),
    assetUrl: (name) => `https://assets.scratch.mit.edu/internalapi/asset/${encodeURIComponent(name)}/get/`,
  };
}

/** Downloads a shared project with all its costumes and sounds. */
export async function downloadProject(id, { signal, onMeta, onProgress }) {
  const { buffer, assetUrl } = await (isShare(id) ? openShare : openScratch)(id, { signal, onMeta });
  // Scratch sometimes wraps project.json in a zip.
  const zipped = new Uint8Array(buffer, 0, 2).join() === "80,75";
  const files = zipped ? await unzip(buffer) : new Map([["project.json", new Uint8Array(buffer)]]);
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

/** Builds the .sb3 given to the engines, with the backdrop replaced when `background` is a color. */
export function prepareProject({ project: original, files: originals }, { background, fps }) {
  const project = structuredClone(original);
  const files = new Map(originals);
  const twconfig = readTwConfig(project);
  const stageWidth = Number(twconfig.width) || 480;
  const stageHeight = Number(twconfig.height) || 360;
  autoPatchEngineClock(project, fps);
  const stage = project.targets.find((t) => t.isStage);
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
