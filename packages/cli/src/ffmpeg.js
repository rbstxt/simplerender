import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

let cachedEncoders = null;

export function detectFfmpegEncoders(ffmpegBin = "ffmpeg") {
  if (cachedEncoders && ffmpegBin === "ffmpeg") return cachedEncoders;
  try {
    const out = execFileSync(ffmpegBin, ["-hide_banner", "-encoders"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const set = new Set();
    for (const line of out.split("\n")) {
      const m = /^\s*[VASFXBD.]{6}\s+([a-zA-Z0-9_-]+)/.exec(line);
      if (m) set.add(m[1]);
    }
    if (ffmpegBin === "ffmpeg") cachedEncoders = set;
    return set;
  } catch {
    return new Set();
  }
}

export function probeNvencAvailable(ffmpegBin = "ffmpeg") {
  const encoders = detectFfmpegEncoders(ffmpegBin);
  if (!encoders.has("h264_nvenc")) return false;
  try {
    execFileSync(
      ffmpegBin,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=256x256:r=30:d=0.1",
        "-c:v",
        "h264_nvenc",
        "-f",
        "null",
        "-",
      ],
      { stdio: ["ignore", "ignore", "pipe"], timeout: 15000 },
    );
    return true;
  } catch {
    return false;
  }
}

export function probeDecodedAudioDurationSec(audioPath, ffmpegBin = "ffmpeg") {
  const r = spawnSync(ffmpegBin, ["-hide_banner", "-i", audioPath, "-f", "null", "-"], {
    encoding: "utf8",
  });
  const matches = (r.stderr || "").match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g);
  if (!matches || !matches.length) return null;
  const last = matches[matches.length - 1];
  const m = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(last);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

export function resolveVideoEncoder({ videoCodec, ffmpegBin = "ffmpeg", preferHw = true }) {
  const encoders = detectFfmpegEncoders(ffmpegBin);
  const codec = (videoCodec || "h264").toLowerCase();

  if (codec === "h264_nvenc") return { encoder: "h264_nvenc", hw: true };
  if (codec === "hevc_nvenc") return { encoder: "hevc_nvenc", hw: true };
  if (codec === "h264_videotoolbox") return { encoder: "h264_videotoolbox", hw: true };

  if (codec === "h264" || codec === "avc") {
    if (preferHw && probeNvencAvailable(ffmpegBin)) {
      return { encoder: "h264_nvenc", hw: true };
    }
    if (encoders.has("libx264")) return { encoder: "libx264", hw: false };
    if (encoders.has("h264_videotoolbox")) return { encoder: "h264_videotoolbox", hw: true };
    throw new Error("No H.264 encoder available in ffmpeg.");
  }
  if (codec === "h265" || codec === "hevc") {
    if (preferHw && encoders.has("hevc_nvenc") && probeNvencAvailable(ffmpegBin)) {
      return { encoder: "hevc_nvenc", hw: true };
    }
    if (encoders.has("libx265")) return { encoder: "libx265", hw: false };
    throw new Error("No H.265 encoder available in ffmpeg.");
  }
  throw new Error(`Unsupported video codec: ${videoCodec}`);
}

export function defaultMaxrateKbps(width, height, fps) {
  const pixelScale = (width * height) / (1920 * 1080);
  const fpsScale = fps > 35 ? 1.5 : 1.0;
  return Math.max(12000, Math.round(pixelScale * fpsScale * 14000));
}

export function startFfmpegVideoPipe({
  ffmpegBin = "ffmpeg",
  width,
  height,
  fps,
  outPath,
  videoCodec = null,
  crf = 18,
  maxrateKbps = null,
  inputPixFmt = "yuv420p",
  preferHw = true,
}) {
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  const encInfo = resolveVideoEncoder({ videoCodec, ffmpegBin, preferHw });
  const effectiveMaxrate = maxrateKbps === 0 ? null : maxrateKbps || defaultMaxrateKbps(width, height, fps);

  const args = [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-f",
    "rawvideo",
    "-pix_fmt",
    inputPixFmt,
    "-s",
    `${width}x${height}`,
    "-r",
    String(fps),
    "-i",
    "pipe:0",
    // The packed frames are already BT.709 limited. Untagged input makes newer FFmpeg
    // assume BT.601 and convert again, which shifts every saturated colour.
    "-vf",
    "setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv",
    "-c:v",
    encInfo.encoder,
    "-pix_fmt",
    "yuv420p",
  ];

  if (encInfo.encoder === "h264_nvenc" || encInfo.encoder === "hevc_nvenc") {
    args.push("-preset", "p4", "-tune", "hq", "-rc", "vbr", "-cq", String(crf), "-b:v", "0");
    if (effectiveMaxrate) {
      args.push("-maxrate", `${effectiveMaxrate}k`, "-bufsize", `${effectiveMaxrate * 2}k`);
    }
    if (encInfo.encoder === "h264_nvenc") {
      args.push("-profile:v", "high", "-level:v", "5.2");
    }
  } else if (encInfo.encoder === "libx264" || encInfo.encoder === "libx265") {
    args.push("-preset", "medium", "-crf", String(crf));
    if (effectiveMaxrate) {
      args.push("-maxrate", `${effectiveMaxrate}k`, "-bufsize", `${effectiveMaxrate * 2}k`);
    }
    if (encInfo.encoder === "libx264") {
      args.push("-profile:v", "high", "-level:v", "5.2");
    }
  } else if (encInfo.encoder === "h264_videotoolbox") {
    const cap = effectiveMaxrate || 30000;
    args.push("-q:v", "72", "-maxrate", `${cap}k`, "-bufsize", `${cap * 2}k`, "-profile:v", "high", "-level:v", "5.2", "-allow_sw", "1");
  }

  args.push(
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-color_range",
    "tv",
    "-video_track_timescale",
    "60000",
    "-movflags",
    "+faststart",
    "-an",
    outPath,
  );

  const proc = spawn(ffmpegBin, args, { stdio: ["pipe", "pipe", "pipe"] });
  let stderr = "";
  proc.stderr.on("data", (chunk) => {
    stderr += chunk.toString("utf8");
  });

  const done = new Promise((resolve, reject) => {
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.trim()}`));
    });
  });

  return {
    proc,
    encoder: encInfo.encoder,
    hw: encInfo.hw,
    async writeFrame(buf) {
      if (!proc.stdin.write(buf)) {
        await new Promise((resolve, reject) => {
          const onDrain = () => {
            proc.stdin.off("error", onError);
            resolve();
          };
          const onError = (err) => {
            proc.stdin.off("drain", onDrain);
            reject(err);
          };
          proc.stdin.once("drain", onDrain);
          proc.stdin.once("error", onError);
        });
      }
    },
    async finish() {
      proc.stdin.end();
      await done;
    },
    abort() {
      try {
        proc.kill("SIGTERM");
      } catch {}
    },
  };
}

/** Any sound file as a WAV that browsers can read. */
export function decodeToWav(file, ffmpegBin = "ffmpeg") {
  const out = `${file}.decoded.wav`; // a file, not a pipe: the header needs the length
  execFileSync(ffmpegBin, ["-y", "-v", "error", "-i", file, "-vn", "-c:a", "pcm_s16le", out], { stdio: ["ignore", "pipe", "pipe"] });
  return fs.readFileSync(out);
}

/** 16-bit stereo samples with a WAV header. */
export function wavFile(samples, rate) {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + samples.length, 4); head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 4, 28); head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34);
  head.write("data", 36); head.writeUInt32LE(samples.length, 40);
  return Buffer.concat([head, samples]);
}

/** Joins the rendered segments. The sound, if any, is as long as the video. */
export function concatSegmentsWithAudio({ segments, audioPath = null, outPath, ffmpegBin = "ffmpeg", audioBitrateKbps = 320 }) {
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  const listFile = path.join(path.dirname(segments[0]), `concat_${Date.now()}_${Math.random().toString(16).slice(2)}.txt`);
  const content = segments.map((s) => `file '${path.resolve(s).replace(/'/g, "'\\''")}'`).join("\n") + "\n";
  fs.writeFileSync(listFile, content, "utf8");
  try {
    const args = ["-y", "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", listFile];
    if (audioPath) args.push("-i", audioPath, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", `${audioBitrateKbps}k`);
    else args.push("-c:v", "copy", "-an");
    args.push("-movflags", "+faststart", outPath);
    execFileSync(ffmpegBin, args, { stdio: ["ignore", "pipe", "pipe"] });
  } finally {
    fs.rmSync(listFile, { force: true });
  }
}
