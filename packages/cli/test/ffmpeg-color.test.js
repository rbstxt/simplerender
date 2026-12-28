import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startFfmpegVideoPipe } from "../src/ffmpeg.js";

test("encoding keeps BT.709 YUV values and tags them", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "color-"));
  try {
    const out = path.join(dir, "c.mp4"), w = 320, h = 180, n = w * h;
    const want = [101, 133, 210]; // rgb(234,58,110) in BT.709 limited range
    const frame = Buffer.concat([Buffer.alloc(n, want[0]), Buffer.alloc(n / 4, want[1]), Buffer.alloc(n / 4, want[2])]);
    const pipe = startFfmpegVideoPipe({ width: w, height: h, fps: 60, outPath: out, videoCodec: "h264", preferHw: false });
    for (let i = 0; i < 3; i++) await pipe.writeFrame(frame);
    await pipe.finish();
    const yuv = execFileSync("ffmpeg", ["-v", "error", "-i", out, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-"]);
    [yuv[n / 2], yuv[n + n / 8], yuv[n + n / 4 + n / 8]].forEach((v, i) => assert.ok(Math.abs(v - want[i]) <= 1, `plane ${i}: ${v} != ${want[i]}`));
    const tags = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=color_range,color_space,color_transfer,color_primaries", "-of", "csv=p=0", out], { encoding: "utf8" });
    assert.equal(tags.trim(), "tv,bt709,bt709,bt709");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
