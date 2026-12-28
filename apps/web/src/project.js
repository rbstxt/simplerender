import { autoPatchEngineClock, inspectProjectFeatures, readTwConfig, solidBackdropSvg } from "@simplerender/core/project.js";
import { unzip, zip } from "./zip.js";

export class UserError extends Error {}

const assetName = (a) => a.md5ext || `${a.assetId}.${a.dataFormat}`;
const assetsOf = (project) => new Set(project.targets.flatMap((t) => [...t.costumes, ...t.sounds]).map(assetName));

async function get(url, signal, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const response = await fetch(url, { signal });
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

const PROJECT = new RegExp([
  /scratch\.mit\.edu\/projects\/(\d+)/,
  /(?:turbowarp|fastwarp)\.org\/(?:[^\s#]*#)?(\d+)/,
  /ttw\.kobajin\.com\/?[^\s#]*#(\d+)/, // e.g. /?fps=250#123
  /(?<![\w/.#=&?%-])(\d{4,})(?![\w.-])/,
].map((r) => r.source).join("|"), "g");

/** Finds every project in pasted text: links to Scratch and the players, or bare numbers. Other URL parameters are ignored. */
export const projectIds = (text) => [...new Set([...text.matchAll(PROJECT)].map((m) => m.slice(1).find(Boolean)))];

/** Downloads a shared project. TurboWarp's proxy supplies the token Scratch asks for. */
export async function downloadProject(id, { signal, onMeta, onProgress }) {
  const meta = await get(`https://trampoline.turbowarp.org/api/projects/${id}`, signal);
  if (meta.status === 404) throw new UserError("作品が見つかりません。共有されているか確認してください。");
  if (!meta.ok) throw new UserError(`作品の情報を取得できませんでした（HTTP ${meta.status}）。時間をおいて再試行してください。`);
  const { title, author, project_token: token } = await meta.json();
  onMeta({ title, author: author?.username });
  const response = await get(`https://projects.scratch.mit.edu/${id}?token=${token}`, signal);
  if (!response.ok) throw new UserError(`作品をダウンロードできませんでした（HTTP ${response.status}）。`);
  const buffer = await response.arrayBuffer();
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
      const asset = await get(`https://assets.scratch.mit.edu/internalapi/asset/${encodeURIComponent(name)}/get/`, signal);
      if (asset.ok) files.set(name, new Uint8Array(await asset.arrayBuffer()));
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
  return { sb3: new Blob(zip(files)), readsPixels: inspectProjectFeatures(project).readsPixels, twconfig, stageWidth, stageHeight, sounds };
}
