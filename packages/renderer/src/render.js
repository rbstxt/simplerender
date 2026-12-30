/**
 * Renders a project to video frames: finds its main intro, then draws it. The web app and the command
 * both call this; they only differ in what they show meanwhile and in where the frames go.
 */
import { hasBars } from "@simplerender/core/bars.js";
import { pickMainIntro } from "@simplerender/core/intro.js";
import { askedRate, planShots } from "@simplerender/core/pace.js";
import { outputLayout, readTwConfig } from "@simplerender/core/project.js";
import { soundMode } from "@simplerender/core/sound.js";
import { prepareProject } from "./project.js";

/** In the order to try them: fastest first, most faithful last. */
export const ENGINES = { ttw: "TurboTurboWarp", fastwarp: "FastWarp", turbowarp: "TurboWarp" };
export const nextEngine = (engine) => Object.keys(ENGINES)[Object.keys(ENGINES).indexOf(engine) + 1];
const SILENT_MS = 45000; // longer than any engine lets one step take

/** What to draw and how. `width`: 16:9 without one. `blur`: its strength, 0 for none. `zoom`: percent. */
export const DEFAULTS = { engine: "ttw", width: null, height: 1080, fps: "auto", blur: 0.5, crop: "auto", zoom: 100, background: "original", sounds: "auto", svgUpscale: true, keepGrays: true };

/**
 * Runs one phase in a fresh sandboxed frame, and discards it with everything it allocated.
 * `frame`: {host, title, silentMs}. `rest`: a promise of what the frame gets when it is known, for a message with `ahead`.
 */
function runFrame({ host, title = "", silentMs = SILENT_MS }, message, onProgress, signal, rest) {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.sandbox = "allow-scripts";
    frame.title = title;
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
      if (!waiting) watchdog = setTimeout(() => settle(reject, Object.assign(new Error("The renderer stopped answering"), { code: "silent" })), silentMs);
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

/**
 * @param source {project, files} from project.js
 * @param settings see DEFAULTS, and for some projects or tests: username, size, runtimeOptions, keepClock, seed, daysOffset, maxTexture, sensitivity, detail
 * @param pick what pickMainIntro is told: sound, startSec, durationSec, fromStart
 * @param known () => {scout, scoutedWith, plan}: what `on.scouted` was told by an earlier run, with the plan to draw
 * @param on what happens: scouting(), scoutSeconds(seconds), scouted({scout, scoutedWith, autoPlan}),
 *   start({fps, total, layout, plan, bars}), which is waited for and can return {index, count} to draw only that part of the frames,
 *   before(seconds) while the project plays up to the start, progress({done, total, fps}), lost(sounds), software()
 * @param output see frame/main.js: an mp4 file by default
 * @param jump leave out what comes before the first frame, for projects that draw only by the clock
 * @param look only find the main intro
 */
export async function renderProject({ source, settings: given, pick = {}, known, on = {}, output, jump = false, look = false, frame, signal }) {
  const settings = { ...DEFAULTS, ...given }, { engine } = settings;
  const auto = settings.fps === "auto", asked = auto && askedRate(readTwConfig(source.project));
  const fps = auto ? asked || 60 : settings.fps, pace = auto && !asked;
  const { sb3, sounds, features, clockHz, ...stage } = prepareProject(source, { ...settings, fps });
  const { readsPixels, readsColors } = features;
  const config = {
    ...stage, runtimeOptions: stage.twconfig.runtimeOptions, fps, username: settings.username, strict: true, targetNames: sounds.map((t) => t.name),
    ...(settings.seed != null && { randomSeed: settings.seed }), ...(settings.daysOffset != null && { days2000Offset: settings.daysOffset }),
    ...(settings.maxTexture && { maxTextureDimension: settings.maxTexture }),
  };
  const base = { engine, sb3, sounds, config, pace };
  const layoutFor = (bars) => {
    const layout = outputLayout(stage, { height: settings.height, width: settings.width ?? settings.height * 16 / 9, fit: settings.crop, bars, multiple: output?.url ? 4 : 2 });
    // The renderer cuts whatever does not fit, so drawing the stage larger zooms in without blurring it.
    for (const side of ["renderWidth", "renderHeight"]) layout[side] = Math.round(layout[side] * settings.zoom / 100);
    return layout;
  };
  const draw = (layout, frameSignal, rest) => runFrame(frame, {
    ...base, config: { ...config, ...layout, penFrom: Infinity }, type: "render", ahead: true, output, jump,
    blur: settings.blur, sensitivity: settings.sensitivity, detail: settings.detail,
    svgUpscale: settings.svgUpscale, keepGrays: settings.keepGrays, readsColors,
    soundFiles: new Map(sounds.flatMap((t) => t.sounds.map((s) => [s.file, source.files.get(s.file)]))),
  }, ({ done, total, fps: speed, seconds, software, lostSounds }) => {
    if (lostSounds) on.lost?.(lostSounds);
    else if (software) on.software?.();
    else if (total) on.progress?.({ done, total, fps: speed });
    else if (seconds) on.before?.(seconds);
  }, frameSignal, rest);

  let layout = layoutFor(), ahead = null;
  const scoutedWith = `${engine}@${fps}${pace ? " with pace" : ""}`; // how a project plays can depend on both
  if (known().scoutedWith !== scoutedWith) {
    on.scouting?.();
    // Loading takes long: the engine that draws loads meanwhile, and is told what to draw afterwards.
    if (!look) {
      const { promise, resolve } = Promise.withResolvers(), stop = new AbortController();
      const early = { start: resolve, stop: () => stop.abort(new Error("not needed")), result: draw(layout, AbortSignal.any([signal, stop.signal]), promise) };
      early.result.catch(() => { early.failed = true; });
      ahead = early;
    }
    try {
      const scout = await runFrame(frame, { ...base, type: "scout", horizon: pick.horizonSec,
        config: { ...config, renderWidth: stage.stageWidth, renderHeight: stage.stageHeight, skipPen: !readsPixels } },
      ({ seconds, software }) => { if (software) on.software?.(); else if (seconds) on.scoutSeconds?.(seconds); }, signal);
      const assets = new Map(sounds.flatMap((t) => t.sounds.map((s) => [`${t.name}\0${s.name}`,
        { sprite: t.name, name: s.name, path: s.file, jsonDurationSec: s.duration }])));
      scout.files = Object.fromEntries([...assets].map(([key, { path }]) => [key, path]));
      const autoPlan = pickMainIntro(scout, { soundAssets: assets }, { ...pick, fps });
      if (pick.startSec != null || pick.durationSec != null || pick.fromStart) autoPlan.ranged = true;
      on.scouted({ scout, scoutedWith, autoPlan });
    } catch (error) {
      ahead?.stop();
      throw error;
    }
  }
  const { plan, scout } = known();
  const bars = hasBars(scout.looks, plan.startSec, plan.startSec + plan.durationSec);
  const wanted = layoutFor(bars);
  const start = Math.round(plan.startSec * fps) / fps;
  const shots = planShots(scout.pace, { start, duration: plan.durationSec, fps });
  const about = { engine, layout: wanted, plan, bars, fps: shots.fps, total: shots.shots.reduce((n, s) => n + s.hold, 0), stage, features, clockHz };
  if (look) return about;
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
  const shard = await on.start?.(about);
  const part = shard ? { from: Math.floor(about.total * shard.index / shard.count), to: Math.floor(about.total * (shard.index + 1) / shard.count) } : null;
  const rest = { penFrom, start, ...shots, part, soundMode: soundMode(settings.sounds, plan), song: { sprite: plan.sprite, sound: plan.sound, songs: plan.songs } };
  ahead?.start(rest);
  return { ...about, ...await (ahead ? ahead.result : draw(layout, signal, Promise.resolve(rest))) };
}
