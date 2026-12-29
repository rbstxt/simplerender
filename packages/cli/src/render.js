#!/usr/bin/env node
/**
 * Universal Scratch Intro Renderer (runs on GPU host / Colab).
 *
 * Features:
 * - Virtualizes `timer`, `days since 2000` (compiled & interpreted), `current ...`,
 *   `wait`, `play sound until done`, and deterministic `Math.random`.
 * - Fixes `when timer > var` stop-sign detectors by updating `runtime.currentMSecs`
 *   only inside `stepThreads()` (exact real-TurboWarp edge-hat order).
 * - Automatically runs a fast headless Scout pass to detect the main intro sound,
 *   exact start time (skipping thumbnails / personal pre-roll), and loop duration.
 * - Auto-patches Q_okoko_E intro engine 100Hz clock quantization to fps * 100.
 * - Renders HD/4K 60fps with optional ZSMB motion blur across parallel GPU workers.
 */
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchRenderBrowser, isSoftwareWebGLRenderer } from "./browser.js";
import { startFfmpegVideoPipe, concatSegmentsWithAudio, decodeToWav, probeDecodedAudioDurationSec, wavFile } from "./ffmpeg.js";
import { hasBars } from "@simplerender/core/bars.js";
import { pickMainIntro } from "@simplerender/core/intro.js";
import { autoPatchEngineClock, inspectProjectFeatures, outputLayout, readTwConfig, resolveBgColor, solidBackdropSvg } from "@simplerender/core/project.js";
import { readScaffoldingWithVirtualClock, DEFAULT_DAYS2000_OFFSET } from "@simplerender/core/virtual-clock.js";
import { soundMode } from "@simplerender/core/sound.js";
import { attachFrameSocket } from "./ws-frames.js";
import { buildZsmbBrowserBundle } from "./zsmb-browser.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENGINES = path.resolve(__dirname, "../../engines");
const HARNESS_HTML = path.join(__dirname, "harness.html");

function parseArgs(argv) {
  const opts = {
    sb3: null,
    out: null,
    outRaw: null,
    outZsmb: null,
    blur: true,
    width: 1920,
    height: 1080,
    fps: 60,
    fit: "auto",
    bg: "original",
    workers: 0,
    maxTex: 6144,
    svgUpscale: true,
    keepGrays: true,
    crf: 18,
    maxrate: null,
    sequential: true,
    noEnginePatch: false,
    sound: null,
    sounds: "auto",
    startSec: null,
    durationSec: null,
    fromStart: false,
    scoutOnly: false,
    scoutHorizonSec: 55,
    days2000Offset: DEFAULT_DAYS2000_OFFSET,
    randomSeed: 12345,
    zsmbQuality: 1,
    zsmbAmount: 0.5,
    zsmbSensitivity: 0.7,
    gpuBackend: "auto",
    videoCodec: null,
    allowSoftwareGpu: false,
    ffmpegBin: "ffmpeg",
    statsOut: null,
    sampleFrames: null,
    sampleDir: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${a}`);
      return argv[++i];
    };
    if (a === "--sb3") opts.sb3 = next();
    else if (a === "--out" || a === "-o") opts.out = next();
    else if (a === "--out-raw") opts.outRaw = next();
    else if (a === "--out-zsmb") opts.outZsmb = next();
    else if (a === "--no-blur") opts.blur = false;
    else if (a === "--engine") opts.engine = next();
    else if (a === "--engine-dir") opts.engineDir = next();
    else if (a === "--blur") opts.blur = true;
    else if (a === "--width") opts.width = Number(next());
    else if (a === "--height") opts.height = Number(next());
    else if (a === "--720p") { opts.width = 1280; opts.height = 720; }
    else if (a === "--1080p") { opts.width = 1920; opts.height = 1080; }
    else if (a === "--4k") { opts.width = 3840; opts.height = 2160; }
    else if (a === "--fps") opts.fps = Number(next());
    else if (a === "--fit") {
      opts.fit = next();
      if (!["auto", "crop", "contain", "cover", "native"].includes(opts.fit)) {
        throw new Error(`--fit must be auto, crop, contain, cover, or native; got ${opts.fit}`);
      }
    }
    else if (a === "--bg") opts.bg = next();
    else if (a === "--workers") opts.workers = Number(next());
    else if (a === "--max-tex") opts.maxTex = Number(next());
    else if (a === "--no-svg-upscale") opts.svgUpscale = false;
    else if (a === "--tint-grays") opts.keepGrays = false;
    else if (a === "--crf") opts.crf = Number(next());
    else if (a === "--maxrate") opts.maxrate = Number(next());
    else if (a === "--fast-seek") opts.sequential = false;
    else if (a === "--sequential") opts.sequential = true;
    else if (a === "--no-engine-patch") opts.noEnginePatch = true;
    else if (a === "--sound" || a === "--audio-sound") opts.sound = next();
    else if (a === "--sounds") {
      opts.sounds = next();
      if (!["auto", "effects", "song", "range", "all"].includes(opts.sounds)) throw new Error(`--sounds must be auto, effects, song, range, or all; got ${opts.sounds}`);
    }
    else if (a === "--start") opts.startSec = Number(next());
    else if (a === "--duration") opts.durationSec = Number(next());
    else if (a === "--from-start") opts.fromStart = true;
    else if (a === "--scout" || a === "--scout-only") opts.scoutOnly = true;
    else if (a === "--scout-horizon") opts.scoutHorizonSec = Number(next());
    else if (a === "--days2000-offset") opts.days2000Offset = Number(next());
    else if (a === "--seed") opts.randomSeed = Number(next());
    else if (a === "--blur-quality" || a === "--zsmb-quality") opts.zsmbQuality = Number(next());
    else if (a === "--blur-amount" || a === "--zsmb-amount") opts.zsmbAmount = Number(next());
    else if (a === "--blur-sensitivity" || a === "--zsmb-sensitivity") opts.zsmbSensitivity = Number(next());
    else if (a === "--gpu-backend") opts.gpuBackend = next();
    else if (a === "--video-codec") opts.videoCodec = next();
    else if (a === "--allow-software-gpu") opts.allowSoftwareGpu = true;
    else if (a === "--ffmpeg") opts.ffmpegBin = next();
    else if (a === "--stats-out") opts.statsOut = next();
    else if (a === "--sample-frames") opts.sampleFrames = next().split(",").map((s) => Number(s.trim())).filter(Number.isFinite);
    else if (a === "--sample-dir") opts.sampleDir = next();
    else throw new Error(`Unknown option: ${a}`);
  }

  if (!opts.sb3) throw new Error("--sb3 is required");
  if (opts.out && !opts.outRaw && !opts.outZsmb) {
    if (opts.blur) opts.outZsmb = opts.out;
    else opts.outRaw = opts.out;
  }
  return opts;
}

function prepareProject({ sb3Path, outSb3Path, extractDir, fps, bg, noEnginePatch }) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "simplerender-patch-"));
  try {
    execFileSync("unzip", ["-q", "-o", path.resolve(sb3Path), "-d", tmpDir], { stdio: ["ignore", "pipe", "pipe"] });
    const pjPath = path.join(tmpDir, "project.json");
    const project = JSON.parse(fs.readFileSync(pjPath, "utf8"));
    const tw = readTwConfig(project);
    const stageWidth = Number(tw.width) || 480;
    const stageHeight = Number(tw.height) || 360;
    const features = inspectProjectFeatures(project);
    const patchedClockHz = noEnginePatch ? null : autoPatchEngineClock(project, fps);

    // Optional solid-color Stage background replacement
    const bgHex = resolveBgColor(bg);
    if (bgHex) {
      const solidSvg = solidBackdropSvg(bgHex, stageWidth, stageHeight);
      const solidBuf = Buffer.from(solidSvg, "utf8");
      const solidHash = crypto.createHash("md5").update(solidBuf).digest("hex");
      const solidMd5Ext = `${solidHash}.svg`;
      fs.writeFileSync(path.join(tmpDir, solidMd5Ext), solidBuf);
      const stage = project.targets.find((t) => t.isStage);
      if (stage) {
        stage.costumes = (stage.costumes || []).map((c) => ({
          ...c,
          assetId: solidHash,
          md5ext: solidMd5Ext,
          dataFormat: "svg",
          bitmapResolution: 1,
          rotationCenterX: stageWidth / 2,
          rotationCenterY: stageHeight / 2,
        }));
      }
    }

    // Index all sound assets in the project and copy them to extractDir for muxing
    const soundAssets = new Map();
    for (const t of project.targets) {
      for (const s of t.sounds || []) {
        const md5ext = s.md5ext || `${s.assetId}.${s.dataFormat}`;
        const src = path.join(tmpDir, md5ext);
        if (fs.existsSync(src)) {
          const dst = path.join(extractDir, md5ext);
          if (!fs.existsSync(dst)) fs.copyFileSync(src, dst);
          soundAssets.set(`${t.name}\0${s.name}`, {
            sprite: t.name,
            name: s.name,
            md5ext,
            dataFormat: s.dataFormat || path.extname(md5ext).slice(1),
            path: dst,
            jsonDurationSec: s.sampleCount && s.rate ? s.sampleCount / s.rate : 0,
          });
        }
      }
    }

    fs.writeFileSync(pjPath, JSON.stringify(project), "utf8");
    if (fs.existsSync(outSb3Path)) fs.unlinkSync(outSb3Path);
    execFileSync("zip", ["-q", "-0", "-r", path.resolve(outSb3Path), "."], { cwd: tmpDir, stdio: ["ignore", "pipe", "pipe"] });

    return {
      twconfig: tw,
      stageWidth,
      stageHeight,
      runtimeOptions: tw.runtimeOptions || null,
      features,
      patchedClockHz,
      bgHex,
      soundAssets,
      targetNames: project.targets.map((t) => t.name),
      sounds: project.targets.map((t) => (t.sounds || []).map((s) => ({ name: s.name, file: s.md5ext || `${s.assetId}.${s.dataFormat}` }))),
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function startServer({ patchedSb3Path, days2000Offset, engine, engineDir, onFrame, decodeSound }) {
  const routes = new Map([
    ["/", { type: "text/html; charset=utf-8", body: fs.readFileSync(HARNESS_HTML) }],
    ["/scaffolding-min.js", { type: "text/javascript; charset=utf-8", body: readScaffoldingWithVirtualClock({ days2000Offset }) }],
    ["/__scratch/zsmb.js", { type: "text/javascript; charset=utf-8", body: Buffer.from(buildZsmbBrowserBundle(), "utf8") }],
    ["/__scratch/clock.js", { type: "text/javascript; charset=utf-8", body: fs.readFileSync(new URL(import.meta.resolve("@simplerender/core/clock.js"))) }],
    ["/__scratch/bars.js", { type: "text/javascript; charset=utf-8", body: fs.readFileSync(new URL(import.meta.resolve("@simplerender/core/bars.js"))) }],
    ["/__scratch/intro.js", { type: "text/javascript; charset=utf-8", body: fs.readFileSync(new URL(import.meta.resolve("@simplerender/core/intro.js"))) }],
    ["/__scratch/sound.js", { type: "text/javascript; charset=utf-8", body: fs.readFileSync(new URL(import.meta.resolve("@simplerender/core/sound.js"))) }],
    ["/__scratch/svg-detail.js", { type: "text/javascript; charset=utf-8", body: fs.readFileSync(new URL(import.meta.resolve("@simplerender/core/svg-detail.js"))) }],
    ["/__scratch/color-effect.js", { type: "text/javascript; charset=utf-8", body: fs.readFileSync(new URL(import.meta.resolve("@simplerender/core/color-effect.js"))) }],
    ["/__scratch/project.sb3", { type: "application/octet-stream", body: fs.readFileSync(patchedSb3Path) }],
  ]);

  // Optional engines are separate programs: an adapter from engines/, and files the user downloaded.
  if (engine) {
    const types = {".js": "text/javascript", ".wasm": "application/wasm", ".woff2": "font/woff2"};
    const add = (url, file) => routes.set(url,
      {type: types[path.extname(file)] || "application/octet-stream", body: fs.readFileSync(file)});
    add("/__engine/adapter.js", path.join(ENGINES, engine, "adapter.js"));
    for (const dir of ["web", "dist"]) {
      for (const entry of fs.readdirSync(path.join(engineDir, dir), {recursive: true, withFileTypes: true})) {
        if (!entry.isFile()) continue;
        const file = path.join(entry.parentPath || entry.path, entry.name);
        const name = path.relative(engineDir, file).split(path.sep).join("/");
        add(`/__engine/${name}`, file); // imported by the adapter
        add(`/${name}`, file); // fetched by absolute path inside the engines
      }
    }
  }
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/favicon.ico") {
        res.writeHead(204);
        res.end();
        return;
      }
      const route = req.method === "GET" ? routes.get(url.pathname) : null;
      if (route) {
        res.writeHead(200, { "Content-Type": route.type, "Content-Length": String(route.body.length), "Cache-Control": "no-store" });
        res.end(route.body);
        return;
      }
      if (req.method === "GET" && url.pathname.startsWith("/__scratch/sounds/")) {
        const body = decodeSound(path.basename(decodeURIComponent(url.pathname)));
        res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": String(body.length) });
        res.end(body);
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    } catch (err) {
      console.error("[simplerender] server error:", err?.stack || err);
      if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain" });
      res.end(String(err?.stack || err));
    }
  });
  server.on("connection", (sock) => sock.setNoDelay(true));

  const STREAMS = ["raw", "zsmb", "both"];
  attachFrameSocket(server, "/__scratch/ws", (conn) => {
    const workerId = Number(conn.params.get("worker") || 0);
    conn.onMessage(async (buf) => {
      if (buf.length < 16 || buf.readUInt32LE(0) !== 0x5a434c49) throw new Error("bad frame header");
      const stream = STREAMS[buf.readUInt32LE(4)];
      const index = buf.readUInt32LE(8);
      const len = buf.readUInt32LE(12);
      const payload = buf.subarray(16);
      if (payload.length !== len) throw new Error(`frame length mismatch ${payload.length} != ${len}`);
      try {
        await onFrame({ stream, workerId, index, payload });
        conn.send("ok");
      } catch (err) {
        conn.send(`error ${String(err?.message || err).slice(0, 100)}`);
        throw err;
      }
    });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function openWorkerPage(browser, origin, initConfig, { label, onProgress } = {}) {
  const context = await browser.newContext({ viewport: { width: 640, height: 480 } });
  const page = await context.newPage();
  page.setDefaultTimeout(600000);
  page.on("pageerror", (e) => console.error(`[${label} pageerror]`, e.message));
  page.on("console", (m) => {
    if (m.type() === "error") console.error(`[${label} console.error]`, m.text().slice(0, 300));
  });
  if (onProgress) await page.exposeFunction("__scratchProgress", onProgress);
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  const env = await page.evaluate((cfg) => window.__init(cfg), initConfig);
  return { context, page, env };
}

export async function renderScratchProject(opts) {
  const tWallStart = performance.now();
  const tmpWork = fs.mkdtempSync(path.join(os.tmpdir(), "simplerender-work-"));
  const patchedSb3Path = path.join(tmpWork, "patched.sb3");

  const meta = prepareProject({
    sb3Path: opts.sb3,
    outSb3Path: patchedSb3Path,
    extractDir: tmpWork,
    fps: opts.fps,
    bg: opts.bg,
    noEnginePatch: opts.noEnginePatch,
  });

  let { outWidth, outHeight, renderWidth, renderHeight, fit: fitMode } = outputLayout(meta, opts);
  let expectedFrameBytes = (outWidth * outHeight * 3) / 2;

  console.error(
    `[simplerender] ${path.basename(opts.sb3)} | stage=${meta.stageWidth}x${meta.stageHeight} -> render=${renderWidth}x${renderHeight} out=${outWidth}x${outHeight}@${opts.fps} fit=${fitMode}` +
      (meta.bgHex ? ` bg=${meta.bgHex}` : "") +
      (meta.patchedClockHz ? ` engineClock=${meta.patchedClockHz}Hz` : "") +
      ` | features=${JSON.stringify(meta.features)}`,
  );

  const pipes = new Map();
  const server = await startServer({
    patchedSb3Path,
    engine: opts.engine, engineDir: opts.engineDir, days2000Offset: opts.days2000Offset,
    // FFmpeg reads every format Scratch uses, including ADPCM, which browsers do not.
    decodeSound: (name) => decodeToWav(path.join(tmpWork, name), opts.ffmpegBin),
    async onFrame({ stream, workerId, index, payload }) {
      const targets = stream === "both" ? ["raw", "zsmb"] : [stream];
      if (payload.length !== expectedFrameBytes) {
        throw new Error(`Short frame (${stream} w=${workerId} idx=${index}): got ${payload.length}, expected ${expectedFrameBytes}`);
      }
      for (const st of targets) {
        const slot = pipes.get(`${st}:${workerId}`);
        if (!slot) throw new Error(`No FFmpeg pipe registered for ${st}:${workerId}`);
        if (index !== slot.nextIndex) throw new Error(`Out-of-order frame for ${st}:${workerId}: got ${index}, expected ${slot.nextIndex}`);
        slot.nextIndex++;
      }
      await Promise.all(targets.map((st) => pipes.get(`${st}:${workerId}`).pipe.writeFrame(payload)));
    },
  });

  let browsers = [];
  try {
    const baseInit = {
      stageWidth: meta.stageWidth,
      stageHeight: meta.stageHeight,
      renderWidth,
      renderHeight,
      fps: opts.fps,
      fit: fitMode,
      maxTextureDimension: opts.maxTex,
      runtimeOptions: meta.runtimeOptions,
      targetNames: meta.targetNames,
      sequential: opts.sequential,
      randomSeed: opts.randomSeed,
      startMs: 0,
    };

    // ---- Phase 1: Scout pass (fast headless VM stepping, no heavy drawing) ----
    const scoutBrowser = await launchRenderBrowser({ gpuBackend: opts.gpuBackend });
    browsers.push(scoutBrowser);
    const scoutInit = { ...baseInit, usesPen: meta.features.usesPen, renderWidth: meta.stageWidth, renderHeight: meta.stageHeight };
    const { context: scoutCtx, page: scoutPage, env: scoutEnv } = await openWorkerPage(scoutBrowser, server.origin, scoutInit, { label: "scout" });
    if (!opts.allowSoftwareGpu && isSoftwareWebGLRenderer(scoutEnv.webglRenderer)) {
      throw new Error(`Software WebGL detected: ${scoutEnv.webglRenderer}`);
    }
    const scoutResult = await scoutPage.evaluate(
      (p) => window.__scout(p),
      { fps: opts.fps, horizonSec: opts.scoutHorizonSec, maxWallMs: 35000, skipDrawing: !meta.features.readsPixels },
    );
    await scoutCtx.close();
    await scoutBrowser.close();
    browsers = [];

    const { clearSteps, looks, ...timeline } = scoutResult;
    const soundEvents = scoutResult.events.filter((e) => !e.stop);
    console.error(`[simplerender] scout: simulated ${scoutResult.simulatedSec}s in ${(scoutResult.wallMs / 1000).toFixed(1)}s | gpu=${scoutEnv.webglRenderer} | ${soundEvents.length} sound events`);
    for (const ev of soundEvents.slice(0, 12)) {
      console.error(`  [sound] t=${(ev.tMs / 1000).toFixed(3)}s dur=${ev.durSec.toFixed(2)}s sprite='${ev.sprite}' sound='${ev.sound}'`);
    }

    const plan = pickMainIntro(scoutResult, meta, {
      ...opts,
      probeDuration: (asset) => probeDecodedAudioDurationSec(asset.path, opts.ffmpegBin),
    });
    console.error(
      `[simplerender] picked (${plan.mode}): sprite='${plan.sprite || "-"}' sound='${plan.sound || "(silent)"}' ` +
        `start=${plan.startSec.toFixed(3)}s duration=${plan.durationSec.toFixed(3)}s (audioOffset=${plan.audioOffsetSec.toFixed(3)}s)`,
    );

    const bars = hasBars(looks, plan.startSec, plan.startSec + plan.durationSec);
    if (opts.fit === "auto" && bars === false) {
      ({ outWidth, outHeight, renderWidth, renderHeight, fit: fitMode } = outputLayout(meta, { ...opts, bars }));
      expectedFrameBytes = (outWidth * outHeight * 3) / 2;
      console.error(`[simplerender] the intro uses all of its ${meta.stageWidth}x${meta.stageHeight} stage: out=${outWidth}x${outHeight}`);
    }

    if (opts.scoutOnly) {
      const report = {
        sb3: path.basename(opts.sb3),
        stage: `${meta.stageWidth}x${meta.stageHeight}`,
        features: meta.features,
        patchedClockHz: meta.patchedClockHz,
        gpu: scoutEnv.webglRenderer,
        scout: timeline,
        fit: fitMode,
        bars,
        plan: { ...plan, audioPath: undefined },
      };
      if (opts.statsOut) {
        fs.mkdirSync(path.dirname(path.resolve(opts.statsOut)), { recursive: true });
        fs.writeFileSync(opts.statsOut, JSON.stringify(report, null, 2) + "\n", "utf8");
      }
      return report;
    }

    const startMs = Math.round(plan.startSec * 1000);
    const startStep = Math.round(startMs * opts.fps / 1000);
    const resumeDrawingStep = clearSteps.findLast(step => step <= startStep) ?? 0;
    // Another engine may wipe the pen some steps apart from the one that was watched.
    const penFrom = Math.max(0, resumeDrawingStep - 5) * 1000 / opts.fps;
    const renderInit = { ...baseInit, startMs, resumeDrawingStep, penFrom, engine: opts.engine,
      outWidth, outHeight, renderWidth, renderHeight, fit: fitMode, svgUpscale: opts.svgUpscale, keepGrays: opts.keepGrays, readsColors: meta.features.readsColors,
      twconfig: meta.twconfig, days2000Offset: opts.days2000Offset };
    if (opts.engine) console.error(`[simplerender] rendering with ${opts.engine}`);

    // ---- Optional sample frames ----
    if (opts.sampleFrames && opts.sampleFrames.length) {
      const browser = await launchRenderBrowser({ gpuBackend: opts.gpuBackend });
      browsers.push(browser);
      const { context, page, env } = await openWorkerPage(browser, server.origin, renderInit, { label: "sample" });
      if (!opts.allowSoftwareGpu && isSoftwareWebGLRenderer(env.webglRenderer)) {
        throw new Error(`Software WebGL detected: ${env.webglRenderer}`);
      }
      const res = await page.evaluate(
        (p) => window.__sampleFrames(p),
        {
          frames: opts.sampleFrames,
          outWidth,
          outHeight,
          fps: opts.fps,
          zsmb: { enabled: opts.blur, quality: opts.zsmbQuality, amount: opts.zsmbAmount, sensitivity: opts.zsmbSensitivity },
        },
      );
      const outDir = path.resolve(opts.sampleDir || "./work/samples");
      fs.mkdirSync(outDir, { recursive: true });
      const stem = path.basename(opts.sb3, path.extname(opts.sb3));
      const saved = [];
      for (const r of res.results) {
        const base = path.join(outDir, `${stem}_f${String(r.frame).padStart(4, "0")}`);
        fs.writeFileSync(`${base}_raw.png`, Buffer.from(r.rawPng.split(",")[1], "base64"));
        if (r.zsmbPng) fs.writeFileSync(`${base}_zsmb.png`, Buffer.from(r.zsmbPng.split(",")[1], "base64"));
        saved.push({ frame: r.frame, sec: r.sec, raw: `${base}_raw.png`, zsmb: r.zsmbPng ? `${base}_zsmb.png` : null });
      }
      await context.close();
      return { plan: { ...plan, audioPath: undefined }, env, saved };
    }

    // ---- Phase 2: Full parallel GPU render ----
    const emitRaw = Boolean(opts.outRaw);
    const emitZsmb = Boolean(opts.outZsmb);
    if (!emitRaw && !emitZsmb) {
      throw new Error("Specify --out <file.mp4> (or --out-zsmb / --out-raw / --scout)");
    }

    const totalFrames = Math.max(1, Math.ceil(plan.durationSec * opts.fps - 1e-9));
    const workerCount = opts.workers > 0
      ? Math.min(opts.workers, totalFrames)
      : Math.min(4, Math.max(2, Math.floor(os.cpus().length / 2)), totalFrames);

    const shards = [];
    const baseLen = Math.floor(totalFrames / workerCount);
    const rem = totalFrames % workerCount;
    let cursor = 0;
    for (let w = 0; w < workerCount; w++) {
      const len = baseLen + (w < rem ? 1 : 0);
      shards.push({ workerId: w, startFrame: cursor, frameCount: len });
      cursor += len;
    }

    const rawSegs = [];
    const zsmbSegs = [];
    let encoderName = null;
    const openPipe = (segPath) =>
      startFfmpegVideoPipe({
        ffmpegBin: opts.ffmpegBin,
        width: outWidth,
        height: outHeight,
        fps: opts.fps,
        outPath: segPath,
        videoCodec: opts.videoCodec,
        crf: opts.crf,
        maxrateKbps: opts.maxrate,
        inputPixFmt: "yuv420p",
        preferHw: true,
      });

    for (const s of shards) {
      const id = String(s.workerId).padStart(3, "0");
      if (emitRaw) {
        const segPath = path.join(tmpWork, `raw_seg_${id}.mp4`);
        rawSegs.push(segPath);
        const pipe = openPipe(segPath);
        encoderName = pipe.encoder;
        pipes.set(`raw:${s.workerId}`, { pipe, nextIndex: s.startFrame });
      }
      if (emitZsmb) {
        const segPath = path.join(tmpWork, `zsmb_seg_${id}.mp4`);
        zsmbSegs.push(segPath);
        const pipe = openPipe(segPath);
        encoderName = encoderName || pipe.encoder;
        pipes.set(`zsmb:${s.workerId}`, { pipe, nextIndex: s.startFrame });
      }
    }

    console.error(`[simplerender] rendering ${totalFrames} frames across ${workerCount} workers (encoder=${encoderName}, blur=${emitZsmb ? "ZSMB" : "off"}, seq=${opts.sequential})...`);
    browsers = await Promise.all(Array.from({ length: workerCount }, () => launchRenderBrowser({ gpuBackend: opts.gpuBackend })));

    const done = new Array(workerCount).fill(0);
    let lastLogMs = 0;
    const tRenderStart = performance.now();
    const onProgress = (p) => {
      done[p.workerId] = p.done;
      const now = performance.now();
      if (now - lastLogMs > 4000 || p.done === p.total) {
        lastLogMs = now;
        const sum = done.reduce((a, b) => a + b, 0);
        const sec = (now - tRenderStart) / 1000;
        console.error(`[simplerender] ${sum}/${totalFrames} (${((sum / totalFrames) * 100).toFixed(1)}%) | ${sec.toFixed(1)}s | ${(sum / Math.max(0.001, sec)).toFixed(2)} fps`);
      }
    };

    const mixSound = async (page, heard) => {
      const files = meta.sounds.map((list) => list.map(({ name, file }) => ({ name, url: `/__scratch/sounds/${encodeURIComponent(file)}` })));
      const { rate, samples, lost } = await page.evaluate((p) => window.__mixSound(p),
        { heard, start: startStep / opts.fps, duration: totalFrames / opts.fps, files,
          mode: soundMode(opts.sounds, { ...plan, ranged: opts.startSec != null || opts.durationSec != null || opts.fromStart }),
          song: { sprite: plan.sprite, sound: plan.sound, songs: plan.songs } });
      if (lost.length) console.error(`[simplerender] WARNING: these sounds could not be read and are missing: ${lost.join(", ")}`);
      if (!samples) return null;
      const parts = [];
      for (let at = 0, step = rate * 20; at < samples; at += step) {
        parts.push(Buffer.from(await page.evaluate(([from, count]) => window.__readMix(from, count), [at, step]), "base64"));
      }
      const file = path.join(tmpWork, "sound.wav");
      fs.writeFileSync(file, wavFile(Buffer.concat(parts), rate));
      return file;
    };
    const workerResults = await Promise.all(
      shards.map(async (shard) => {
        const { context, page, env } = await openWorkerPage(browsers[shard.workerId], server.origin, renderInit, {
          label: `w${shard.workerId}`,
          onProgress,
        });
        if (!opts.allowSoftwareGpu && isSoftwareWebGLRenderer(env.webglRenderer)) {
          throw new Error(`Software WebGL detected: ${env.webglRenderer}`);
        }
        const res = await page.evaluate((p) => window.__renderShard(p), {
          workerId: shard.workerId,
          startFrame: shard.startFrame,
          frameCount: shard.frameCount,
          outWidth,
          outHeight,
          fps: opts.fps,
          emitRaw,
          emitZsmb,
          zsmb: { quality: opts.zsmbQuality, amount: opts.zsmbAmount, sensitivity: opts.zsmbSensitivity },
          hasProgress: true,
        });
        // Every worker runs the project from its start, so the last one has heard all of it.
        const sound = shard === shards.at(-1) ? await mixSound(page, res.heard) : null;
        await context.close();
        return { env, res, sound };
      }),
    );

    await Promise.all([...pipes.values()].map((slot) => slot.pipe.finish()));

    const tMuxStart = performance.now();
    const audioPath = workerResults.at(-1).sound;
    const mux = (segments, outPath) =>
      concatSegmentsWithAudio({
        segments,
        audioPath,
        outPath,
        ffmpegBin: opts.ffmpegBin,
        audioBitrateKbps: 320,
      });

    if (emitRaw) mux(rawSegs, opts.outRaw);
    if (emitZsmb) mux(zsmbSegs, opts.outZsmb);

    const muxSec = (performance.now() - tMuxStart) / 1000;
    const renderOnlySec = (tMuxStart - tRenderStart) / 1000;
    const avg = (k) => workerResults.reduce((a, w) => a + w.res[k], 0) / workerResults.length;

    const stats = {
      sb3: path.basename(opts.sb3),
      stage: `${meta.stageWidth}x${meta.stageHeight}`,
      engine: opts.engine || "turbowarp",
      render: `${renderWidth}x${renderHeight}`,
      resolution: `${outWidth}x${outHeight}`,
      fps: opts.fps,
      fit: baseInit.fit,
      bg: meta.bgHex || "original",
      blur: emitZsmb ? { amount: opts.zsmbAmount, sensitivity: opts.zsmbSensitivity, quality: opts.zsmbQuality } : false,
      features: meta.features,
      patchedClockHz: meta.patchedClockHz,
      plan: {
        mode: plan.mode,
        sprite: plan.sprite,
        sound: plan.sound,
        startSec: Number(plan.startSec.toFixed(3)),
        durationSec: Number(plan.durationSec.toFixed(3)),
        audioOffsetSec: Number(plan.audioOffsetSec.toFixed(3)),
      },
      totalFrames,
      workers: workerCount,
      encoder: encoderName,
      gpu: workerResults[0].env.webglRenderer,
      renderOnlySec: Number(renderOnlySec.toFixed(2)),
      muxSec: Number(muxSec.toFixed(2)),
      totalWallSec: Number(((performance.now() - tWallStart) / 1000).toFixed(2)),
      effectiveFps: Number((totalFrames / Math.max(0.001, renderOnlySec)).toFixed(2)),
      avgRenderMsPerFrame: Number(avg("avgRenderMs").toFixed(2)),
      avgZsmbMsPerFrame: Number(avg("avgZsmbMs").toFixed(2)),
      outRaw: opts.outRaw ? path.resolve(opts.outRaw) : null,
      outZsmb: opts.outZsmb ? path.resolve(opts.outZsmb) : null,
    };

    console.error(`[simplerender] DONE in ${stats.totalWallSec}s (render ${stats.renderOnlySec}s @ ${stats.effectiveFps} fps)`);
    if (opts.statsOut) {
      fs.mkdirSync(path.dirname(path.resolve(opts.statsOut)), { recursive: true });
      fs.writeFileSync(opts.statsOut, JSON.stringify(stats, null, 2) + "\n", "utf8");
    }
    return stats;
  } finally {
    await Promise.all(browsers.map((b) => b.close().catch(() => {})));
    await server.close().catch(() => {});
    fs.rmSync(tmpWork, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const opts = parseArgs(process.argv.slice(2));
  renderScratchProject(opts)
    .then((r) => console.log(JSON.stringify(r, null, 2)))
    .catch((err) => {
      console.error(err?.stack || err);
      process.exit(1);
    });
}
