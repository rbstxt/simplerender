/**
 * Runs one job in a sandboxed frame: `scout` lists what a project plays, `render` makes the video.
 * The page that opened the frame sends one message with a port and discards the frame afterwards.
 */
import { AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, Quality, canEncodeAudio, canEncodeVideo } from "mediabunny";
import { LOSS, createBudget } from "./quality.js";
import { SKIP_SPRITE_RE, soundKind } from "@simplerender/core/intro.js";
import { createLookout } from "@simplerender/core/bars.js";
import { mixSounds } from "@simplerender/core/sound.js";
import { isGray, keepGrays } from "@simplerender/core/color-effect.js";
import { createSvgDetail, matrixOf, uploadTexture } from "@simplerender/core/svg-detail.js";
import { FINER, createPace, mix, seenEnough } from "@simplerender/core/pace.js";
import { DEFAULT_DAYS2000_OFFSET, projectTime } from "@simplerender/core/clock.js";
import { decode } from "./audio.js";
import { createPostProcessor } from "./zsmb.js";

const SCOUT_SECONDS = 55;
const SCOUT_WALL_MS = 35000;
const SCOUT_FOUND_WALL_MS = 15000; // enough once a main track is known: the rest only refines it
const SILENT_END_SECONDS = 10; // nothing follows an intro after such a pause
const LOAD_MS = 90000;

// The engines fetch their own files by absolute path.
let engineBase = "";
const { fetch: realFetch } = window;
window.fetch = (url, options) =>
  realFetch(typeof url === "string" && /^\/(web|dist)\//.test(url) ? engineBase + url : url, options);

/** Lets messages and encoder output through. Unlike timers, not slowed in background tabs. */
const breathe = (() => {
  const { port1, port2 } = new MessageChannel();
  let resume = null;
  port1.onmessage = () => resume();
  return () => new Promise((resolve) => { resume = resolve; port2.postMessage(null); });
})();

/** Shows the page that a slow load is alive. A frame that crashed or hangs falls silent. */
async function loadEngine(job, ...hooks) {
  const started = performance.now();
  const beat = setInterval(() => { if (performance.now() - started < LOAD_MS) job.progress({ loading: true }); }, 1000);
  try {
    return await openEngine(job, ...hooks);
  } finally {
    clearInterval(beat);
  }
}

/** Resolves when the GPU has done everything asked of it so far. */
async function gpuIdle(gl) {
  const sync = gl?.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!sync) return;
  gl.flush();
  const status = () => gl.clientWaitSync(sync, 0, 0);
  while (!gl.isContextLost() && status() === gl.TIMEOUT_EXPIRED) await breathe();
  gl.deleteSync(sync);
}

async function openEngine(job, onSound, onPenClear) {
  let ms = 0;
  const config = {
    ...job.config,
    days2000Offset: DEFAULT_DAYS2000_OFFSET,
    randomSeed: 12345,
    maxTextureDimension: 6144,
    projectUrl: URL.createObjectURL(new Blob([job.sb3])),
    onSound: (e) => onSound(e, ms),
    onPenClear: () => onPenClear?.(ms),
    ...(job.pace && { mix }),
  };
  if (job.svgUpscale) {
    Object.assign(config, { matrixOf, uploadTexture, svgDetail: createSvgDetail({
      ...config, stamps: !job.readsColors, time: () => ms,
      // What is drawn long before the video is almost always wiped before it starts.
      fromMs: () => job.start * 1000 - 250,
    }) });
  }
  if (job.keepGrays) {
    keepGrays();
    config.isGray = isGray;
  }
  const { fps } = config;
  engineBase = `/engines/${job.engine}`;
  const { load } = job.engine === "turbowarp"
    ? await import("./turbowarp.js")
    : await import(/* @vite-ignore */ new URL(`${engineBase}/adapter.js`, location.href).href);
  const { player, webglRenderer } = await load(config, () => projectTime(ms));
  const gl = player.canvas.getContext("webgl2");
  let next = 0, last = performance.now(), picture;
  const run = async (now) => {
    ms = now;
    await player.step();
    if (player.error) throw player.error;
  };
  const stepTo = async (step) => {
    if (next === 0) player.greenFlag();
    while (next <= step) {
      await run(next++ * 1000 / fps);
      // Steps that are not captured still draw the pen. Without waits those commands pile up in
      // the GPU, which can freeze the whole browser, and the page hears nothing.
      if (performance.now() - last > 100) {
        if (job.type === "scout" || next <= step) {
          await gpuIdle(gl);
          job.progress({ seconds: ms / 1000 });
          await breathe();
        }
        last = performance.now();
      }
    }
  };
  return {
    canvas: player.canvas,
    webglRenderer,
    time: () => ms,
    /** For an engine that was loaded before it was known what to draw. */
    set penFrom(value) { config.penFrom = value; },
    stepTo,
    /** For a shot of planShots. */
    async show({ at, alone }) {
      if (!alone) return stepTo(Math.round(at * fps));
      next = Math.floor(at * fps + 1e-6) + 1;
      await run(at * 1000);
    },
    /** Whether the stage changed since it was last asked. */
    changed() {
      const before = picture;
      picture = player.picture();
      return picture !== before;
    },
    /** Goes on from `step` in smaller steps. Returns after which of them the stage changed, and the step it ends at. */
    async lookCloser(step) {
      const marks = [];
      let n = 0;
      do {
        await run((step + ++n / FINER) * 1000 / fps);
        if (this.changed()) marks.push(n);
      } while (!seenEnough(marks, n, fps));
      next = step + n / FINER + 1;
      return { marks, to: next - 1 };
    },
    draw: () => player.draw(),
    showPen: (on) => job.config.skipPen && player.showPen(on),
  };
}

async function scout(job) {
  const events = [], penClears = [];
  const engine = await loadEngine(job, (e, tMs) => {
    if (e.stop) return e.sound === undefined && events.push({ tMs, stop: true });
    const target = job.sounds[e.target];
    const sound = target?.sounds[e.sound];
    if (sound) events.push({ tMs, sprite: target.name, sound: sound.name, durSec: sound.duration });
  }, (tMs) => { if (penClears.at(-1) !== tMs) penClears.push(tMs); });
  const { fps } = job.config;
  const started = performance.now();
  const lookout = createLookout(engine, { fps, width: job.config.stageWidth, height: job.config.stageHeight });
  const pace = job.pace ? createPace(fps) : null;
  let step = 0;
  for (; step <= SCOUT_SECONDS * fps; step++) {
    lookout.before(step);
    await engine.stepTo(step);
    lookout.after(step);
    if (pace?.step(step, engine.changed())) {
      const { marks, to } = await engine.lookCloser(step);
      pace.looked(step, to, marks);
      step = to;
    }
    const wallMs = performance.now() - started;
    if (wallMs > SCOUT_WALL_MS) break;
    if (step % 16) continue;
    // A main track that started twice shows the whole loop.
    const music = events.filter((e) => !e.stop && e.durSec >= 2 && !SKIP_SPRITE_RE.test(e.sprite));
    const again = music.find((e, i) => music.findIndex((o) => o.sprite === e.sprite && o.sound === e.sound) < i);
    if (again && engine.time() >= again.tMs + 1000) break;
    if (music.length && wallMs > SCOUT_FOUND_WALL_MS) break;
    if (music.length && engine.time() / 1000 > SILENT_END_SECONDS + Math.max(...events.map((e) => (e.stop ? 0 : e.tMs / 1000 + e.durSec)))) break;
  }
  return { events, penClears, looks: lookout.looks, pace: pace?.result(step), simulatedSec: step / fps, wallMs: performance.now() - started };
}

async function openOutput(canvas, job) {
  const { fps, config: { outWidth, outHeight } } = job;
  const most = Math.round(outWidth * outHeight * fps * 0.16);
  // The bitrate is for encoders that know nothing else.
  const quality = new Quality({ quantizer: LOSS, bitrate: Math.round(most * 0.75), bitrateMode: "variable" });
  const budget = createBudget({ fps, most: most * 2 });
  const video = { quality, width: outWidth, height: outHeight, hardwareAcceleration: "prefer-hardware" };
  if (!await canEncodeVideo("avc", video)) delete video.hardwareAcceleration;
  if (!await canEncodeVideo("avc", video)) {
    throw Object.assign(new Error(`H.264 ${outWidth}x${outHeight} is not supported`), { code: "no-encoder" });
  }
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const picture = new CanvasSource(canvas, {
    codec: "avc", quality, keyFrameInterval: 2, latencyMode: "quality", hardwareAcceleration: video.hardwareAcceleration,
    onEncodedPacket: (packet) => budget.took(packet.byteLength),
  });
  output.addVideoTrack(picture, { frameRate: fps });
  let sound = null;
  if (job.sounds.some((t) => t.sounds.length)) {
    const high = new Quality({ bitrate: 256000 });
    const codec = await canEncodeAudio("aac", { numberOfChannels: 2, sampleRate: 48000, quality: high }) ? "aac" : "opus";
    sound = new AudioBufferSource({ codec, quality: high });
    output.addAudioTrack(sound);
  }
  await output.start();
  return { output, picture, sound, budget };
}

async function render(job) {
  const { outWidth, outHeight } = job.config;
  const canvas = document.getElementById("out");
  canvas.width = outWidth;
  canvas.height = outHeight;
  const heard = [];
  const [engine, post] = await Promise.all([
    loadEngine(job, (e, tMs) => heard.push({ ...e, at: tMs / 1000 })),
    createPostProcessor(canvas, { width: outWidth, height: outHeight, amount: job.blur }),
  ]);
  if (/swiftshader|llvmpipe|basic render/i.test(engine.webglRenderer)) job.progress({ software: true });
  if (job.rest) {
    Object.assign(job, await job.rest);
    engine.penFrom = job.penFrom;
  }
  const { output, picture, sound, budget } = await openOutput(canvas, job);
  const { fps, shots } = job; // from planShots
  const total = shots.reduce((n, s) => n + s.hold, 0);

  const holds = []; // for how many frames each picture is shown
  let next = 0;
  /** Goes on to the next picture, if there is one. A frame can take its motion from it. */
  const capture = async () => {
    while (next < shots.length) {
      const { hold, loose } = shots[next];
      await engine.show(shots[next++]);
      if (loose && !engine.changed() && holds.at(-1) < loose) { holds[holds.length - 1] += hold; continue; }
      engine.draw(); // same task as the copy: the canvas does not keep its picture after that
      post.capture(engine.canvas, holds.length);
      holds.push(hold);
      return true;
    }
    return false;
  };
  const started = performance.now();
  await capture();
  const drawing = performance.now();
  for (let i = 0, done = 0, told = 0; i < holds.length; i++) {
    const last = !await capture();
    for (let n = 0; n < holds[i]; n++) {
      post.draw(i, last); // again for each frame: the canvas does not keep its picture
      await picture.add(done++ / fps, 1 / fps, { avc: { quantizer: budget.loss() } }); // waits while the encoder is full
    }
    const now = performance.now();
    if (now - told > 50 || last) {
      told = now;
      job.progress({ done, total, fps: done / (now - drawing) * 1000 });
      await breathe();
    }
  }
  picture.close();
  if (sound) {
    const fileOf = ({ target, sound: at }) => job.sounds[target]?.sounds[at];
    let lost = 0;
    await sound.add(await mixSounds(heard, {
      start: shots[0].at, duration: total / fps, mode: job.soundMode,
      kindOf: (voice) => soundKind(job.song, job.sounds[voice.target]?.name, fileOf(voice)?.name),
      load: (voice) => decode(job.soundFiles.get(fileOf(voice)?.file)),
      onLost: (voice) => { if (fileOf(voice)?.duration > 0) job.progress({ lostSounds: ++lost }); },
    }));
    sound.close();
  }
  await output.finalize();
  const seconds = (performance.now() - started) / 1000;
  return { buffer: output.target.buffer, frames: total, rate: fps, seconds, fps: total / seconds, gpu: engine.webglRenderer };
}

window.addEventListener("message", async ({ data, ports: [port], source }) => {
  if (source !== parent || !port) return;
  const job = { ...data, progress: (value) => port.postMessage({ type: "progress", ...value }) };
  // Loaded ahead while another frame still finds out what to draw.
  if (job.ahead) job.rest = new Promise((resolve) => { port.onmessage = (e) => resolve(e.data); });
  try {
    const result = await (job.type === "scout" ? scout(job) : render(job));
    port.postMessage({ type: "done", result }, result.buffer ? [result.buffer] : []);
  } catch (error) {
    console.error(error);
    port.postMessage({ type: "error", message: String(error?.message || error), code: error?.code });
  }
}, { once: true });
parent.postMessage("ready", "*");
