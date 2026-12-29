/** The job list and the loop that works through it, one render at a time. */
import { fileName } from "./names.js";
import { pickMainIntro } from "@simplerender/core/intro.js";
import { hasBars } from "@simplerender/core/bars.js";
import { askedRate, planShots } from "@simplerender/core/pace.js";
import { outputLayout, readTwConfig } from "@simplerender/core/project.js";
import { soundMode } from "@simplerender/core/sound.js";
import { t } from "./i18n.js";
import { UserError, describeProject, downloadProject, isShare, openProject, prepareProject } from "./project.js";

/** In the order to try them: fastest first, most faithful last. */
export const ENGINES = { ttw: "TurboTurboWarp", fastwarp: "FastWarp", turbowarp: "TurboWarp" };
export const nextEngine = (engine) => Object.keys(ENGINES)[Object.keys(ENGINES).indexOf(engine) + 1];
export const SIZES = { 720: "720p", 1080: "1080p", 1440: "1440p", 2160: "4K" };
/** Besides "auto", the project's own. */
export const RATES = { 24: "24fps", 30: "30fps", 60: "60fps", 120: "120fps" };
export const CROPS = ["auto", "crop", "contain", "native"];
export const SOUNDS = ["auto", "effects", "song", "range", "all"];
const KEEP = 4; // projects whose files stay in memory
const SILENT_MS = 45000; // longer than any engine lets one step take
const FINAL = { "no-webgpu": { key: "error.webgpu" }, "no-encoder": { key: "error.encoder" } };

export const DEFAULTS = { engine: "ttw", height: 1080, fps: "auto", blur: 0.5, crop: "auto", zoom: 100, background: "original", sounds: "auto", svgUpscale: true, keepGrays: true, autoDownload: false };
const saved = () => {
  try {
    const settings = JSON.parse(localStorage.getItem("settings"));
    if (settings?.fps === 60 && !localStorage.getItem("autoRate")) { // 60 was the default
      settings.fps = DEFAULTS.fps;
      localStorage.setItem("settings", JSON.stringify(settings));
    }
    return settings;
  } catch { return null; }
};
/** Users and studios whose projects are looked through: {id, lists, title, n, more, cover}, the newest first. */
const savedExplorers = () => { try { return JSON.parse(localStorage.getItem("explorers")) ?? []; } catch { return []; } };
/** `selected`: the id of a job or an explorer. `page`: the settings page shown instead of a project, if any. `offer`: whether to ask about saving automatically. */
let state = { jobs: [], explorers: savedExplorers(), selected: null, page: null, offer: false, settings: { ...DEFAULTS, ...saved() } };
localStorage.setItem("autoRate", "known");
const listeners = new Set();
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const getState = () => state;
const set = (patch) => { state = { ...state, ...patch }; for (const fn of listeners) fn(); };
const find = (id) => state.jobs.find((j) => j.id === id);
const update = (id, patch) => set({ jobs: state.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)) });

export const select = (id) => set({ selected: id, page: null });
const setExplorers = (explorers, patch) => {
  set({ explorers, ...patch });
  localStorage.setItem("explorers", JSON.stringify(explorers));
};
export function explore(lists) {
  const id = lists.map((l) => `${l.kind}/${l.id}`.toLowerCase()).join(" ");
  const known = state.explorers.some((x) => x.id === id);
  setExplorers(known ? state.explorers : [{ id, lists, title: lists.map((l) => l.id).join(", ") }, ...state.explorers], { selected: id, page: null });
}
export function updateExplorer(id, patch) {
  const now = state.explorers.find((x) => x.id === id);
  if (now && Object.keys(patch).some((k) => patch[k] !== now[k])) setExplorers(state.explorers.map((x) => (x === now ? { ...x, ...patch } : x)));
}
export const closeExplorers = (ids) => setExplorers(state.explorers.filter((x) => !ids.includes(x.id)), { selected: ids.includes(state.selected) ? null : state.selected });
export const openSettings = (page = "general") => set({ page });
export const closeSettings = () => set({ page: null });
export function saveSettings(patch) {
  set({ settings: { ...state.settings, ...patch } });
  localStorage.setItem("settings", JSON.stringify(state.settings));
}

export const isBusy = (job) => ["queued", "loading", "scouting", "rendering"].includes(job.status);
/** Whether removing it, or closing the page, loses work. */
export { fileName };
export const isUnsaved = (job) => isBusy(job) || Boolean(job.result && !job.saved);

const downloads = new Map(); // job id -> {promise, controller}
let current = null; // {id, abort}
let host = null; // element that shows the renderer
export const attachHost = (element) => { host = element; };

let turn = 0; // jobs run in the order they were asked for, while the list has the newest first
function add(entries, { ready = false } = {}) {
  if (!entries.length) return;
  const jobs = entries.map(({ source, fps, ...details }) => ({
    id: crypto.randomUUID(), source, settings: { ...state.settings, ...(RATES[fps] && { fps }) },
    status: ready ? "ready" : "queued", turn: turn++, progress: 0, ...details,
  }));
  set({ jobs: [...jobs, ...state.jobs], selected: jobs[0].id, page: null });
  work();
  describe();
}

/** Jobs that wait have their title before their files. */
let describing = false;
async function describe() {
  if (describing) return;
  describing = true;
  for (let job; (job = state.jobs.find((j) => j.source.pid && !j.titled && !downloads.has(j.id)));) {
    update(job.id, { titled: true });
    const meta = await describeProject(job.source.pid, AbortSignal.timeout(8000)).catch(() => ({}));
    update(job.id, meta);
  }
  describing = false;
}
const nameOf = (url) => { try { return decodeURIComponent(new URL(url).pathname.split("/").at(-1)).replace(/\.(sb3|json)$/i, ""); } catch { return ""; } };
/** `projects`: as from links.js. `ready`: they wait until the visitor starts them. */
export const addProjects = (projects, options) => add(projects.map(({ fps, title, author, ...source }) => ({
  source, fps, author, titled: Boolean(title),
  title: title || (source.url ? nameOf(source.url) || t("job.linked") : isShare(source.pid) ? t("job.placeholder") : source.pid),
  thumbnail: !source.pid || isShare(source.pid) ? null : `https://uploads.scratch.mit.edu/get_image/project/${source.pid}_480x360.png`,
})), options);
export const addFiles = (files) => add(files.map((file) => ({ source: { file }, title: file.name.replace(/\.sb3$/i, "") })));

function fetchSource(id) {
  const { source } = find(id);
  const controller = new AbortController();
  const promise = source.file ? openProject(source.file) : downloadProject(source, {
    signal: controller.signal,
    onMeta: (meta) => update(id, meta),
    onProgress: (progress) => { if (find(id)?.status === "loading") update(id, { progress }); },
  });
  promise.catch(() => {}); // reported when the job runs
  downloads.set(id, { promise, controller });
}

export function removeAll(ids) {
  const gone = new Set(ids);
  const kept = (j) => !gone.has(j.id);
  for (const { id, result } of state.jobs.filter((j) => gone.has(j.id))) {
    downloads.get(id)?.controller.abort();
    downloads.delete(id);
    if (result) URL.revokeObjectURL(result.url);
  }
  const at = state.jobs.findIndex((j) => j.id === state.selected); // -1 for an explorer, which stays
  const next = kept({ id: state.selected }) ? state.selected : (state.jobs.slice(at).find(kept) ?? state.jobs.slice(0, at).findLast(kept))?.id ?? null;
  set({ jobs: state.jobs.filter(kept), selected: next });
  if (gone.has(current?.id)) current.abort();
}
export const remove = (id) => removeAll([id]);

export function changeJob(id, patch) {
  const job = find(id);
  update(id, { settings: { ...job.settings, ...patch } });
}
export const changePlan = (id, patch) => update(id, { plan: { ...find(id).plan, ...patch }, planEdited: true, rate: null });
export const resetPlan = (id) => update(id, { plan: find(id).autoPlan, planEdited: false, rate: null });

export function rerun(id, patch) {
  const job = find(id);
  if (current?.id === id) current.abort();
  if (job.failedLoad) downloads.delete(id);
  update(id, { settings: { ...job.settings, ...patch }, status: "queued", turn: turn++, error: null, notice: null, failedLoad: false });
  work();
}

/**
 * Runs one phase in a fresh sandboxed frame, and discards it with everything it allocated.
 * `rest`: a promise of what the frame gets when it is known, for a message with `ahead`.
 */
function runFrame(message, onProgress, signal, rest) {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.sandbox = "allow-scripts";
    frame.title = t("job.frame");
    frame.tabIndex = -1;
    frame.src = "/frame.html";
    const { port1, port2 } = new MessageChannel();
    let watchdog, waiting = Boolean(rest);
    rest?.then((value) => { waiting = false; port1.postMessage(value); alive(); });
    const settle = (fn, value) => {
      clearTimeout(watchdog);
      window.removeEventListener("message", ready);
      signal.removeEventListener("abort", abort);
      port1.close();
      frame.remove();
      fn(value);
    };
    const alive = () => {
      clearTimeout(watchdog);
      if (!waiting) watchdog = setTimeout(() => settle(reject, new UserError("error.silent")), SILENT_MS);
    };
    const abort = () => settle(reject, signal.reason);
    const ready = (e) => { if (e.source === frame.contentWindow) frame.contentWindow.postMessage(message, "*", [port2]); };
    port1.onmessage = ({ data }) => {
      alive();
      if (data.type === "progress") onProgress(data);
      else if (data.type === "done") settle(resolve, data.result);
      else settle(reject, Object.assign(new Error(data.message), { code: data.code }));
    };
    window.addEventListener("message", ready);
    signal.addEventListener("abort", abort);
    alive();
    host.append(frame);
  });
}

async function runJob(id, signal) {
  update(id, { status: "loading", progress: 0 });
  let source;
  try {
    source = await downloads.get(id).promise;
  } catch (error) {
    if (!signal.aborted) update(id, { failedLoad: true });
    throw error instanceof UserError ? error : new UserError("error.download");
  }
  signal.throwIfAborted();
  const { settings } = find(id);
  const auto = settings.fps === "auto", asked = auto && askedRate(readTwConfig(source.project));
  const fps = auto ? asked || 60 : settings.fps, pace = auto && !asked;
  const { sb3, sounds, readsPixels, readsColors, ...stage } = prepareProject(source, { background: settings.background, fps, ...find(id).source.options });
  const config = { ...stage, runtimeOptions: stage.twconfig.runtimeOptions, fps, username: find(id).source.options?.username, strict: true, targetNames: sounds.map((t) => t.name) };

  const attempt = async (engine) => {
    const base = { engine, sb3, sounds, config, pace };
    const layoutFor = (bars) => {
      const layout = outputLayout(stage, { height: settings.height, width: settings.height * 16 / 9, fit: settings.crop, bars });
      // The renderer cuts whatever does not fit, so drawing the stage larger zooms in without blurring it.
      for (const side of ["renderWidth", "renderHeight"]) layout[side] = Math.round(layout[side] * settings.zoom / 100);
      return layout;
    };
    const draw = (layout, frameSignal, rest) => runFrame({
      ...base, config: { ...config, ...layout, penFrom: Infinity }, type: "render", ahead: true, blur: settings.blur, svgUpscale: settings.svgUpscale, keepGrays: settings.keepGrays, readsColors,
      soundFiles: new Map(sounds.flatMap((t) => t.sounds.map((s) => [s.file, source.files.get(s.file)]))),
    }, ({ done, total, fps: speed, seconds, software, lostSounds }) => {
      if (lostSounds) update(id, { notice: [...missing, { key: "notice.lostSounds", values: { n: lostSounds } }] });
      else if (software) update(id, { notice: { key: "notice.software" } });
      else if (total) update(id, { progress: done / total, speed, before: 0 });
      else if (seconds && seconds < find(id).plan.startSec) update(id, { before: seconds });
    }, frameSignal, rest);

    let layout = layoutFor(), ahead = null;
    const scoutKey = `${engine}@${fps}${pace ? " with pace" : ""}`; // how a project plays can depend on both
    if (find(id).scoutedWith !== scoutKey) {
      update(id, { status: "scouting", progress: 0, activeEngine: engine });
      // Loading takes long: the engine that draws loads meanwhile, and is told what to draw afterwards.
      const { promise, resolve } = Promise.withResolvers(), stop = new AbortController();
      const early = { start: resolve, stop: () => stop.abort(new Error("not needed")), result: draw(layout, AbortSignal.any([signal, stop.signal]), promise) };
      early.result.catch(() => { early.failed = true; });
      ahead = early;
      try {
        const scout = await runFrame({ ...base, type: "scout", config: { ...config, renderWidth: stage.stageWidth, renderHeight: stage.stageHeight, skipPen: !readsPixels } },
          ({ seconds }) => { if (seconds) update(id, { progress: seconds }); }, signal);
        const assets = new Map(sounds.flatMap((t) => t.sounds.map((s) => [`${t.name}\0${s.name}`,
          { sprite: t.name, name: s.name, path: s.file, jsonDurationSec: s.duration }])));
        scout.files = Object.fromEntries([...assets].map(([key, { path }]) => [key, path]));
        const autoPlan = pickMainIntro(scout, { soundAssets: assets }, { fps });
        const job = find(id);
        update(id, { scout, autoPlan, scoutedWith: scoutKey, plan: job.planEdited ? job.plan : autoPlan });
      } catch (error) {
        ahead.stop();
        throw error;
      }
    }
    const { plan, scout } = find(id);
    const wanted = layoutFor(hasBars(scout.looks, plan.startSec, plan.startSec + plan.durationSec));
    if (ahead && (ahead.failed || Object.keys(wanted).some((key) => wanted[key] !== layout[key]))) {
      ahead.stop();
      ahead = null;
    }
    layout = wanted;
    // What the pen draws before it is wiped for the last time before the video is never seen.
    const firstMs = Math.round(plan.startSec * fps) * 1000 / fps;
    // A project that does not draw on every step may wipe it a little earlier or later than when it was looked at.
    const margin = scout.pace?.parts.some((p) => p.fps) ? 130 : 0;
    const penFrom = readsPixels ? 0 : Math.max(0, (scout.penClears.findLast((ms) => ms <= firstMs - margin + 1e-6) ?? 0) - margin);
    update(id, { status: "rendering", progress: 0, speed: 0, before: 0, activeEngine: engine });
    const start = Math.round(plan.startSec * fps) / fps;
    const rest = { penFrom, start, ...planShots(scout.pace, { start, duration: plan.durationSec, fps }),
      soundMode: soundMode(settings.sounds, plan), song: { sprite: plan.sprite, sound: plan.sound, songs: plan.songs } };
    update(id, { rate: rest.fps });
    ahead?.start(rest);
    const result = await (ahead ? ahead.result : draw(layout, signal, Promise.resolve(rest)));
    const { buffer, ...stats } = result;
    const old = find(id).result;
    if (old) URL.revokeObjectURL(old.url);
    update(id, { status: "done", saved: false, result: {
      ...stats, engine, settings, plan, size: buffer.byteLength, width: layout.outWidth, height: layout.outHeight,
      url: URL.createObjectURL(new Blob([buffer], { type: "video/mp4" })),
    } });
    if (state.settings.autoDownload) save(id);
  };

  const missing = source.missing.length ? [{ key: "notice.missing", values: { n: source.missing.length } }] : [];
  if (missing.length) update(id, { notice: missing });
  for (let engine = settings.engine, failed = []; ;) {
    try {
      return await attempt(engine);
    } catch (error) {
      const next = nextEngine(engine);
      if (signal.aborted || FINAL[error.code] || !next) throw error;
      console.warn(`${engine} failed, using ${next}:`, error);
      failed.push(ENGINES[engine]);
      update(id, { notice: [...missing, { key: "notice.switched", values: { failed: [...failed], engine: ENGINES[next] } }], noticeDetail: error.say ?? error.message });
      engine = next;
    }
  }
}

const waiting = () => state.jobs.filter((j) => j.status === "queued").sort((a, b) => a.turn - b.turn);

/** Keeps the files of the jobs that ran last, for drawing them again. */
function tidy(id) {
  const done = downloads.get(id);
  if (!done) return;
  downloads.delete(id);
  downloads.set(id, done);
  const needed = new Set(waiting().map((j) => j.id));
  for (const old of [...downloads.keys()].filter((key) => !needed.has(key)).slice(0, -KEEP)) downloads.delete(old);
}

async function work() {
  const [job, following] = waiting();
  for (const j of [job, !current && following]) if (j && !downloads.has(j.id)) fetchSource(j.id); // one ahead
  if (current || !job) return;
  const controller = new AbortController();
  current = { id: job.id, abort: () => controller.abort(new Error("cancelled")) };
  try {
    await runJob(job.id, controller.signal);
  } catch (error) {
    if (!controller.signal.aborted && find(job.id)) {
      update(job.id, {
        status: "error",
        error: error.load ?? FINAL[error.code] ?? { key: "error.render" },
        errorDetail: error.load || FINAL[error.code] ? null : error.say ?? error.message,
      });
    }
  }
  current = null;
  tidy(job.id);
  work();
}

export function cancel(id) {
  update(id, { status: find(id).result ? "done" : "stopped" });
  if (current?.id === id) current.abort();
}

window.addEventListener("beforeunload", (e) => {
  if (state.jobs.some(isUnsaved)) e.preventDefault();
});
function save(id) {
  const job = find(id);
  Object.assign(document.createElement("a"), { href: job.result.url, download: `${fileName(job)}.mp4` }).click();
  markSaved(id);
}
const markSaved = (id) => update(id, { saved: true });

/** Who saves one video after another by hand is asked once whether that should happen by itself. */
const OFFER_AT = 3;
const byHand = new Set();
export function saveByHand(id) {
  markSaved(id);
  byHand.add(id);
  if (byHand.size >= OFFER_AT && !state.settings.autoDownload && !localStorage.getItem("autoDownloadAsked")) set({ offer: true });
}
export function answerOffer(yes) {
  localStorage.setItem("autoDownloadAsked", "yes");
  set({ offer: false });
  if (yes) saveSettings({ autoDownload: true });
}
