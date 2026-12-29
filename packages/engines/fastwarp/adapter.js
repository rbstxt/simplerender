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

// The engine works out what the color effect makes of a costume of one color by itself, and tints grays.
// Its shader, which does not here, draws them when it is not told their color.
function hideGrays(costumes, isGray) {
  for (const make of ["_addBitmap", "_svgCostume"]) {
    const original = costumes[make];
    const watch = (costume) => {
      let cover = costume.cover;
      return Object.defineProperty(costume, "cover", {
        get: () => cover,
        set(value) {
          if (value?.color && isGray(value.color)) value.color = null;
          cover = value;
        },
      });
    };
    costumes[make] = function (...args) {
      const made = original.apply(this, args);
      return made instanceof Promise ? made.then(watch) : watch(made);
    };
  }
}

// Draws the visible part of an enlarged SVG costume finely, in place of the costume's own texture.
function sharpen(renderer, svgDetail, uploadTexture) {
  const {gl} = renderer;
  const detail = svgDetail(gl, {
    upload(picture) {
      renderer.costumes.onSpare?.();
      return uploadTexture(gl, picture);
    },
    release({texture}) { renderer.costumes.onDeleteTexture?.(texture); },
  });
  const {_addInstance, _drawStamps} = renderer;
  renderer._addInstance = function (state) {
    const {costume, variant, nearest, affine: a} = state;
    if (costume.type === "bitmap" || !state.fbScaleX || state.fx[6] < 0.0019 || (state === this._stampState && !detail.stamps)) {
      return _addInstance.call(this, state);
    }
    const entry = detail.find({
      image: costume.source, width: costume.width, height: costume.height, pixels: state.fbScaleX,
      matrix: [a.m0, a.m1, a.m4, a.m5, a.m12, a.m13], scale: costume.maxTextureScale, effects: state.mask,
    });
    if (!entry) return _addInstance.call(this, state);
    // As in CostumeStore._store: where the whole costume would lie in the texture, and the part that is there.
    const {part: [u0, v0, u1, v1], width, height, texture} = entry, across = 1 / (u1 - u0), down = 1 / (v1 - v0);
    state.variant = {
      ...variant, texture, width, height, inAtlas: false, partial: true, textureWidth: width, textureHeight: height,
      u: -u0 * across, v: -v0 * down, uw: across, vh: down,
      u0: 0.5 / width, v0: 0.5 / height, u1: 1 - 0.5 / width, v1: 1 - 0.5 / height,
    };
    state.nearest = false;
    try {
      _addInstance.call(this, state);
    } finally {
      state.variant = variant;
      state.nearest = nearest;
    }
  };
  // Stamps are usually prepared in WebAssembly, past the function above. Only those that need it take the slower way.
  const FEW = 8;
  if (detail.stamps) renderer._drawStamps = function (v, ptr, first, count) {
    const {rt} = this, {costumes} = this.costumes;
    const views = () => (rt ? this._memoryViews(rt.memory) : v); // the memory can grow while drawing
    let {f32} = v;
    const draw = (from, to, slow) => {
      if (from === to) return;
      if (slow) this.rt = null;
      try { _drawStamps.call(this, views(), ptr, first + from, to - from); } finally { this.rt = rt; }
      ({f32} = views());
    };
    let done = 0, from = -1, to = 0; // stamps from..to go the slow way
    for (let n = 0, i = (ptr >>> 2) + first * 16; n < count; n++, i += 16) {
      const costume = costumes[Math.round(f32[i])];
      if (!costume || costume.type === "bitmap" || !detail.wants(Math.abs(f32[i + 4]) * this.penQuality / 100, costume.maxTextureScale)) continue;
      if (from >= 0 && n - to > FEW) {
        draw(done, from); draw(from, to, true);
        done = to; from = n;
      } else if (from < 0) from = n;
      to = n + 1;
    }
    if (from >= 0) { draw(done, from); draw(from, to, true); done = to; }
    draw(done, count);
  };
  return () => {
    if (detail.begins()) renderer.penLost = true; // as when a picture was not open yet
    detail.tick();
  };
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
    // Images have a new address each. The text tells which ones show the same drawing.
    const {_svgCostume} = this.costumes;
    if (config.svgDetail) this.costumes._svgCostume = function (text, ...rest) {
      const costume = _svgCostume.call(this, text, ...rest);
      costume.source.svgText = text;
      return costume;
    };
    if (config.isGray) hideGrays(this.costumes, config.isGray);
  };
  const blob = await (await fetch(config.projectUrl || "/__scratch/project.sb3")).blob();
  const {runtime, info, missing} = await loadSB3File(blob, {
    renderer,
    audio: new LoggedAudio({headless: true, now}, config.onSound),
    env: {now, random: seededRandom(config.randomSeed), username: () => config.username ?? "", online: () => true, log() {}},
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
  const tick = config.svgDetail && sharpen(renderer, config.svgDetail, config.uploadTexture);
  // Steps only bring the pen up to date; sprites are drawn once, for the frames that are captured.
  runtime.deferDraw = true;
  // `skipPen`: finding the main intro needs no picture, unless scripts look at its pixels.
  // `penFrom`: nor does what is drawn before the pen is wiped for the last time before the video.
  let skipping = config.skipPen || config.penFrom > 0;
  let pen = 0, sprites = 0;
  if (skipping || config.onPenClear) {
    const {flushPen} = renderer, LINE = 10, STAMP = 16; // web/render/index.js: _consumePen
    renderer.flushPen = function (memory, commands) {
      const {i32, u32} = this._memoryViews(memory), at = commands >>> 2;
      if (i32[at + 9]) { config.onPenClear?.(); pen = 0; }
      if (config.mix) for (const [list, size] of [[at, LINE], [at + 3, STAMP]]) pen = config.mix(pen, i32, u32[list] >>> 2, (u32[list] >>> 2) + u32[list + 1] * size);
      return skipping || flushPen.call(this, memory, commands);
    };
  }
  virtualizeDate(now);

  const player = {
    canvas, runtime, error: null,
    greenFlag() { runtime.greenFlag(); },
    // With `mix`: a number that changes when the stage does, found without drawing.
    picture() {
      if (!renderer._unchanged(renderer._memoryViews(runtime.memory), runtime.targetPointersBackToFront())) sprites++;
      return `${pen} ${sprites}`;
    },
    // With `skipPen`, for a look at the stage.
    showPen(on) { skipping = !on; if (on) renderer.penLost = true; },
    step() {
      stepStart = performance.now();
      tick?.();
      if (skipping && !config.skipPen && time() >= config.penFrom) {
        skipping = false;
        renderer.penLost = true;
      }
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
