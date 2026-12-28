// SPDX-License-Identifier: GPL-3.0-only
import {loadSB3File} from "./web/host/loader.js";
import HostAudio from "./web/host/audio.js";
import {createRenderer} from "./web/render/index.js";

const S_PASSES = 14; // scheduler.js: passes run in this frame
const PASSES_PER_FRAME = 1000;
const STUCK_MS = 30000;

function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The "current year/hour/..." blocks read `new Date()`: give them the virtual time in UTC.
function virtualizeDate(now) {
  const RealDate = Date;
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      if (args.length) super(...args);
      else super(now());
    }
    static now() { return now(); }
  };
  for (const part of ["FullYear", "Month", "Date", "Day", "Hours", "Minutes", "Seconds"]) {
    globalThis.Date.prototype["get" + part] = RealDate.prototype["getUTC" + part];
  }
}

// Reports what is heard. Scripts wait for sounds in virtual time.
class LoggedAudio extends HostAudio {
  constructor(options, onSound) { super(options); this.onSound = onSound; }
  play(target, spriteIndex, soundIndex) {
    this.onSound?.({target: spriteIndex, sound: soundIndex, ...this.state(target)});
    return super.play(target, spriteIndex, soundIndex);
  }
  state(target) {
    const {pitch = 0, pan = 0} = target.soundEffects || {};
    return {voice: target, volume: target.volume, pitch, pan};
  }
  updateTarget(target) { this.onSound?.(this.state(target)); super.updateTarget(target); }
  stopTarget(target) {
    for (const player of this.players) {
      if (player.target !== target || !player.waiting) continue;
      const [sprite, sound] = player.key.split(":").map(Number);
      this.onSound?.({stop: true, target: sprite, sound});
    }
    super.stopTarget(target);
  }
  stopAll() { this.onSound?.({stop: true}); super.stopAll(); }
}

export async function load(config, time) {
  const now = () => 946684800000 + config.days2000Offset * 86400000 + time();
  const canvas = document.createElement("canvas");
  const renderer = createRenderer(canvas, {width: config.stageWidth, height: config.stageHeight, hq: true});
  const reset = renderer.reset;
  renderer.reset = function (...args) {
    reset.apply(this, args);
    this.costumes.maxTextureDimension =
      Math.min(config.maxTextureDimension || 6144, this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE));
  };
  const blob = await (await fetch(config.projectUrl || "/__scratch/project.sb3")).blob();
  const {runtime, info, missing} = await loadSB3File(blob, {
    renderer,
    audio: new LoggedAudio({headless: true, now}, config.onSound),
    env: {now, random: seededRandom(config.randomSeed), username: () => "", online: () => true, log() {}},
    config: {...config.runtimeOptions, width: config.stageWidth, height: config.stageHeight,
      framerate: config.fps, hq: true, turbo: false, interpolation: false, quickWaits: true},
  });
  if (info.unsupported?.length) {
    throw new Error(`FastWarp does not support: ${JSON.stringify(info.unsupported)}`);
  }
  if (missing.length) throw new Error(`FastWarp could not load assets: ${missing.join(", ")}`);
  // The renderer multiplies its size by this. A video has the size asked for on every screen.
  Object.defineProperty(window, "devicePixelRatio", {configurable: true, get: () => 1});
  renderer.resize(config.renderWidth, config.renderHeight);
  await renderer.costumes.openAll();
  runtime.onAsk = q => { if (q != null) queueMicrotask(() => runtime.submitAnswer("")); };

  // A frame normally runs scripts until 75% of its real time is spent. Count passes instead, so
  // the video does not depend on how fast this machine is.
  const {scheduler} = runtime;
  const spent = () => scheduler.i32[scheduler.s + S_PASSES] / PASSES_PER_FRAME * 0.75 * runtime.currentStepTime;
  scheduler.timer.timeElapsed = spent;
  Object.defineProperty(scheduler, "inRealTime", {value: true});
  let stepStart = 0, calls = 0;
  runtime.warpNow = () => {
    if ((++calls & 4095) === 0 && performance.now() - stepStart > STUCK_MS) {
      throw new Error("a script did not finish its frame within 30 seconds");
    }
    return now() + spent();
  };
  // Steps only bring the pen up to date; sprites are drawn once, for the frames that are captured.
  runtime.deferDraw = true;
  // Finding the main intro needs no picture, unless scripts look at its pixels.
  if (config.skipPen) renderer.flushPen = () => true;
  virtualizeDate(now);

  const player = {
    canvas, runtime, error: null,
    greenFlag() { runtime.greenFlag(); },
    step() {
      stepStart = performance.now();
      runtime.step();
      if (runtime.errors.length) this.error = new Error(`FastWarp script error: ${runtime.errors[0]}`);
    },
    // Runs in the same task as the capture: the canvas does not keep its picture after that.
    draw() {
      renderer.stale = true;
      runtime.deferDraw = false;
      runtime.drawFrame();
      runtime.deferDraw = true;
      if (runtime.held) throw new Error("FastWarp: a costume was not ready");
    },
  };
  const {gl} = renderer;
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  return {player, webglRenderer: gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER)};
}
