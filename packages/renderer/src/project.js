/** Opens an .sb3 file and gets it ready for the engines. */
import { autoPatchEngineClock, inspectProjectFeatures, readTwConfig, resolveBgColor, solidBackdropSvg } from "@simplerender/core/project.js";
import { unzip, zip } from "./zip.js";

/** `code`: "not-sb3", "no-json" or "format". */
export class ProjectError extends Error {
  constructor(code) {
    super({ "not-sb3": "This is not an .sb3 file", "no-json": "No project.json in this .sb3 file", format: "Only Scratch 3 projects work" }[code]);
    this.code = code;
  }
}

const assetName = (a) => a.md5ext || `${a.assetId}.${a.dataFormat}`;
export const assetsOf = (project) => new Set(project.targets.flatMap((t) => [...t.costumes, ...t.sounds]).map(assetName));

export function parseProject(bytes) {
  let project;
  try {
    project = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new ProjectError("format");
  }
  if (!project.targets) throw new ProjectError("format");
  return project;
}

/** `buffer`: the bytes of an .sb3 file. */
export async function openProject(buffer) {
  let files;
  try {
    files = await unzip(buffer);
  } catch {
    throw new ProjectError("not-sb3");
  }
  if (!files.has("project.json")) throw new ProjectError("no-json");
  const project = parseProject(files.get("project.json"));
  return { project, files, missing: [...assetsOf(project)].filter((name) => !files.has(name)) };
}

/** Builds the .sb3 given to the engines, with the backdrop replaced when `background` is a color. `size`, `runtimeOptions`: instead of the project's own. `keepClock`: leaves the 100 Hz clock of some intros alone. */
export function prepareProject({ project: original, files: originals }, { background = "original", fps, size, runtimeOptions, keepClock }) {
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
  const clockHz = keepClock ? null : autoPatchEngineClock(project, fps);
  const color = resolveBgColor(background);
  if (color) {
    const assetId = color.slice(1).padStart(32, "0");
    files.set(`${assetId}.svg`, new TextEncoder().encode(solidBackdropSvg(color, stageWidth, stageHeight)));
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
  const features = inspectProjectFeatures(project);
  return { sb3: new Blob(zip(files)), features, clockHz, twconfig, stageWidth, stageHeight, sounds };
}
