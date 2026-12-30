/** The job list and the loop that works through it, one render at a time. */
import { fileName } from "./names.js";
import { DEFAULTS as RENDER_DEFAULTS, ENGINES, nextEngine, renderProject } from "@simplerender/renderer/render.js";
import { t } from "./i18n.js";
import { UserError, describeProject, downloadProject, isShare, openProject } from "./project.js";

export { ENGINES, nextEngine };
export const SIZES = { 720: "720p", 1080: "1080p", 1440: "1440p", 2160: "4K" };
/** Besides "auto", the project's own. */
export const RATES = { 24: "24fps", 30: "30fps", 60: "60fps", 120: "120fps" };
/** What can be typed, which is what browsers encode as H.264: the sides of the picture in pixels, and frames a second. */
const LEAST = 128, LONG = 4096, SHORT = 2304;
export const RATE = { min: 1, max: 120 };
const even = (n) => Math.round(n / 2) * 2; // as H.264 needs it
export const widthOf = ({ width, height }) => width ?? even(height * 16 / 9);
/** The settings for a picture of this size. Without a width it is 16:9, or what the project is. */
export function sized(width, height) {
  const scale = Math.min(1, LONG / Math.max(width, height), SHORT / Math.min(width, height)); // a smaller one of the same shape
  const [w, h] = [width, height].map((side) => Math.max(LEAST, even(side * scale)));
  return { height: h, width: w === widthOf({ height: h }) ? null : w };
}
export const CROPS = ["auto", "crop", "contain", "native"];
export const SOUNDS = ["auto", "effects", "song", "range", "all"];
const said = (error) => error.say ?? (SAID[error.code] ? { key: SAID[error.code] } : error.message);
const KEEP = 4; // projects whose files stay in memory
/** What the renderer reports, in locales/*.json. */
const SAID = { silent: "error.silent" };
const FINAL = { "no-webgpu": { key: "error.webgpu" }, "no-encoder": { key: "error.encoder" } };

export const DEFAULTS = { ...RENDER_DEFAULTS, autoDownload: false };
const saved = () => {
  try {
    const settings = JSON.parse(localStorage.getItem("settings"));
    if (settings?.fps === 60 && !localStorage.getItem("autoRate")) { // 60 was the default
      settings.fps = DEFAULTS.fps;
      localStorage.setItem("settings", JSON.stringify(settings));
    }
    if (settings?.fps > RATE.max) settings.fps = RATE.max; // more could be typed for a while
    if (settings?.height) Object.assign(settings, sized(widthOf(settings), settings.height));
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
  const { settings, source: { options } } = find(id);

  const attempt = async (engine) => {
    const { buffer, layout, plan, fps: rate, frames, seconds, speed, gpu } = await renderProject({
      source, signal,
      // Where a shape was typed, cropping fills all of it.
      settings: { ...settings, ...(settings.width && settings.crop === "crop" && { crop: "cover" }), ...options, engine },
      frame: { host, title: t("job.frame") },
      known: () => find(id),
      on: {
        scouting: () => update(id, { status: "scouting", progress: 0, activeEngine: engine }),
        scoutSeconds: (at) => update(id, { progress: at }),
        scouted({ scout, scoutedWith, autoPlan }) {
          const job = find(id);
          update(id, { scout, autoPlan, scoutedWith, plan: job.planEdited ? job.plan : autoPlan });
        },
        start({ fps }) { update(id, { status: "rendering", progress: 0, speed: 0, before: 0, activeEngine: engine, rate: fps }); },
        before: (at) => { if (at < find(id).plan.startSec) update(id, { before: at }); },
        progress: ({ done, total, fps }) => update(id, { progress: done / total, speed: fps, before: 0 }),
        lost: (n) => update(id, { notice: [...missing, { key: "notice.lostSounds", values: { n } }] }),
        software: () => update(id, { notice: { key: "notice.software" } }),
      },
    });
    const old = find(id).result;
    if (old) URL.revokeObjectURL(old.url);
    update(id, { status: "done", saved: false, result: {
      frames, rate, seconds, fps: speed, gpu, engine, settings, plan, size: buffer.byteLength, width: layout.outWidth, height: layout.outHeight,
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
      update(id, { notice: [...missing, { key: "notice.switched", values: { failed: [...failed], engine: ENGINES[next] } }], noticeDetail: said(error) });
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
        errorDetail: error.load || FINAL[error.code] ? null : said(error),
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
