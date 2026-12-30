#!/usr/bin/env node
/**
 * Renders a project file to a video. The browser runs the same renderer as the web app (packages/renderer);
 * this opens it in one or more browsers, each for a part of the frames, and has FFmpeg encode what they hand over.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_DAYS2000_OFFSET } from "@simplerender/core/clock.js";
import { launchRenderBrowser } from "./browser.js";
import { concatSegmentsWithAudio, decodeToWav, startFfmpegVideoPipe, wavFile } from "./ffmpeg.js";
import { startServer } from "./server.js";

const SOUND_RATE = 48000;
const say = (text) => console.error(`[simplerender] ${text}`);
const number = (text) => { const n = Number(text); if (text.trim() === "" || !Number.isFinite(n)) throw new Error("a number is expected"); return n; };
const oneOf = (...choices) => (text) => { if (!choices.includes(text)) throw new Error(`${choices.join(", ")} are possible`); return text; };
const rate = (text) => (text === "auto" ? text : number(text));
/** Smaller motion is found in larger pictures: --blur-quality 0 to 3. */
const DETAIL = [4, 8, 16, 32];

/** Options with a value: what they set, and how it is read. */
const VALUES = {
  "--sb3": ["sb3"], "--out": ["out"], "-o": ["out"], "--stats-out": ["statsOut"], "--ffmpeg": ["ffmpeg"],
  "--engine": ["settings.engine"], "--engine-dir": ["engineDir"],
  "--width": ["settings.width", number], "--height": ["settings.height", number], "--fps": ["settings.fps", rate],
  "--fit": ["settings.crop", oneOf("auto", "crop", "contain", "cover", "native")], "--bg": ["settings.background"],
  "--sounds": ["settings.sounds", oneOf("auto", "effects", "song", "range", "all")],
  "--blur-amount": ["settings.blur", number], "--blur-sensitivity": ["settings.sensitivity", number],
  "--blur-quality": ["settings.detail", (text) => DETAIL[Math.max(0, Math.min(3, Math.round(number(text))))]],
  "--max-tex": ["settings.maxTexture", number], "--seed": ["settings.seed", number], "--days2000-offset": ["settings.daysOffset", number],
  "--sound": ["pick.sound"], "--start": ["pick.startSec", number], "--duration": ["pick.durationSec", number], "--scout-horizon": ["pick.horizonSec", number],
  "--workers": ["workers", number], "--crf": ["crf", number], "--maxrate": ["maxrate", number], "--video-codec": ["videoCodec"], "--gpu-backend": ["gpuBackend"],
};
const FLAGS = {
  "--no-blur": ["settings.blur", 0], "--blur": [], "--no-svg-upscale": ["settings.svgUpscale", false], "--tint-grays": ["settings.keepGrays", false],
  "--no-engine-patch": ["settings.keepClock", true], "--from-start": ["pick.fromStart", true], "--scout": ["look", true],
  "--fast-seek": ["jump", true], "--sequential": ["jump", false], "--allow-software-gpu": ["allowSoftware", true],
};
const ALIASES = { "--zsmb-amount": "--blur-amount", "--zsmb-sensitivity": "--blur-sensitivity", "--zsmb-quality": "--blur-quality", "--audio-sound": "--sound", "--scout-only": "--scout" };

export function parseArgs(args) {
  const options = {
    settings: { engine: "turbowarp", width: 1920, height: 1080, daysOffset: DEFAULT_DAYS2000_OFFSET }, pick: {},
    workers: 1, crf: 18, maxrate: null, videoCodec: null, gpuBackend: "auto", ffmpeg: "ffmpeg", look: false, jump: false, allowSoftware: false,
  };
  const set = (name, value) => {
    const [group, key] = name.split(".");
    if (key) options[group][key] = value;
    else options[name] = value;
  };
  for (let i = 0; i < args.length; i++) {
    const name = ALIASES[args[i]] ?? args[i];
    if (FLAGS[name]) {
      if (FLAGS[name].length) set(...FLAGS[name]);
    } else if (VALUES[name]) {
      if (++i >= args.length) throw new Error(`Missing value for ${name}`);
      const [target, read = String] = VALUES[name];
      try {
        set(target, read(args[i]));
      } catch (error) {
        throw new Error(`${name} ${args[i]}: ${error.message}`);
      }
    } else throw new Error(`Unknown option: ${name}`);
  }
  if (!options.sb3) throw new Error("--sb3 is required");
  if (!options.look && !options.out) throw new Error("--out is required");
  if (options.settings.engine !== "turbowarp" && !options.engineDir) throw new Error("--engine-dir is required with --engine");
  return options;
}

export async function render(options) {
  const { settings, pick, ffmpeg } = options, began = performance.now();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "simplerender-"));
  const browsers = [], pipes = [];
  let decoded = 0, wav = null;
  const server = await startServer({
    sb3: options.sb3, engine: settings.engine, engineDir: options.engineDir, daysOffset: settings.daysOffset,
    async onFrame(part, frame, picture) {
      const pipe = pipes[part];
      if (picture.length !== pipe.size || frame !== pipe.next) throw new Error(`Frame ${frame} of part ${part} is not the expected one`);
      pipe.next++;
      await pipe.writeFrame(picture);
    },
    onSound(_part, samples) {
      wav = path.join(work, "sound.wav");
      fs.writeFileSync(wav, wavFile(samples, SOUND_RATE));
    },
    // FFmpeg reads every format Scratch uses, including ADPCM, which browsers do not.
    decode(bytes) {
      const file = path.join(work, `sound-${decoded++}`);
      fs.writeFileSync(file, bytes);
      return decodeToWav(file, ffmpeg);
    },
  });

  let drawing = 0, told = 0, others = [];
  const done = [];
  const openPart = async (index, knowledge) => {
    const browser = await launchRenderBrowser({ gpuBackend: options.gpuBackend });
    browsers.push(browser);
    const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
    page.setDefaultTimeout(0);
    page.on("pageerror", (error) => console.error(`[browser ${index}]`, error.message));
    page.on("console", (message) => { if (message.type() === "error") console.error(`[browser ${index}]`, message.text().slice(0, 300)); });
    const tell = {
      tellScouting: () => say("looking for the main intro..."),
      tellLost: (n) => say(`WARNING: ${n} sound(s) could not be read and are missing`),
      tellStart: (about, found) => begin(index, about, found),
      tellProgress(value) {
        done[index] = value.done;
        const now = performance.now(), sum = done.reduce((a, b) => a + b, 0);
        if (now - told < 4000 && sum < total) return;
        told = now;
        const seconds = (now - drawing) / 1000;
        say(`${sum}/${total} (${(sum / total * 100).toFixed(1)}%) | ${seconds.toFixed(1)}s | ${(sum / seconds).toFixed(1)} fps`);
      },
    };
    for (const [name, fn] of Object.entries(tell)) await page.exposeFunction(name, fn);
    await page.goto(server.origin);
    return page.evaluate((job) => window.renderPart(job), {
      knowledge, settings, pick, look: options.look, jump: options.jump, allowSoftware: options.allowSoftware,
      output: { url: `${server.origin}/part?index=${index}`, decoder: `${server.origin}/decode` },
    });
  };

  let total = 0, count = 1;
  /** Called once a page knows what to draw. The first one says it for all. */
  const begin = (index, about, found) => {
    if (index === 0) {
      const { plan, layout: { outWidth, outHeight }, fps } = about;
      total = about.total;
      count = Math.max(1, Math.min(options.workers, total));
      say(`main intro (${plan.mode}): '${plan.sound ?? "(silent)"}' from ${plan.startSec.toFixed(3)}s for ${plan.durationSec.toFixed(3)}s`);
      for (let i = 0; i < count; i++) {
        const pipe = startFfmpegVideoPipe({
          ffmpegBin: ffmpeg, width: outWidth, height: outHeight, fps, outPath: path.join(work, `part-${i}.mp4`),
          videoCodec: options.videoCodec, crf: options.crf, maxrateKbps: options.maxrate,
        });
        pipes.push(Object.assign(pipe, { size: outWidth * outHeight * 1.5, next: 0, file: path.join(work, `part-${i}.mp4`) }));
      }
      say(`${total} frames, ${outWidth}x${outHeight}, ${Math.round(fps * 100) / 100} fps, ${settings.engine}, ${count} browser(s), ${pipes[0].encoder}`);
      drawing = performance.now();
      others = Array.from({ length: count - 1 }, (_, i) => openPart(i + 1, found));
      for (const other of others) other.catch(() => browsers[0].close()); // reported below
    }
    return { index, count };
  };

  try {
    const first = openPart(0);
    first.catch(() => {});
    const result = await first.catch(async (error) => { throw (await Promise.allSettled(others)).find((o) => o.status === "rejected")?.reason ?? error; });
    if (result.missing.length) say(`WARNING: ${result.missing.length} costume or sound file(s) are missing`);
    const { stage: { stageWidth, stageHeight }, features, clockHz, plan, bars, layout, engine, scout } = result;
    const about = { sb3: path.basename(options.sb3), stage: `${stageWidth}x${stageHeight}`, engine, features, patchedClockHz: clockHz, fit: layout.fit, bars, fps: result.fps, plan };
    if (options.look) {
      const { events, simulatedSec, wallMs } = scout;
      return { ...about, scout: { events, simulatedSec, wallMs } };
    }
    await Promise.all(others);
    await Promise.all(pipes.map((pipe) => pipe.finish()));
    concatSegmentsWithAudio({ segments: pipes.map((pipe) => pipe.file), audioPath: wav, outPath: options.out, ffmpegBin: ffmpeg });
    const now = performance.now(), seconds = (from) => Number(((now - from) / 1000).toFixed(2));
    say(`done in ${seconds(began)}s`);
    return {
      ...about, resolution: `${layout.outWidth}x${layout.outHeight}`, blur: settings.blur ?? 0.5, totalFrames: total, workers: count,
      encoder: pipes[0].encoder, gpu: result.gpu, renderSec: seconds(drawing), totalSec: seconds(began), effectiveFps: Number((total / seconds(drawing)).toFixed(2)), out: path.resolve(options.out),
    };
  } finally {
    for (const pipe of pipes) pipe.abort();
    await Promise.all(browsers.map((browser) => browser.close().catch(() => {})));
    await server.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url).pathname)) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const text = `${JSON.stringify(await render(options), null, 2)}\n`;
    if (options.statsOut) fs.writeFileSync(options.statsOut, text);
    process.stdout.write(text);
  } catch (error) {
    console.error(`Error: ${error?.message ?? error}`);
    process.exit(1);
  }
}
