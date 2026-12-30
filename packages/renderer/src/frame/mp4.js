/** Puts the frames into an MP4 file in memory, encoded by the browser. */
import { AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, Quality, canEncodeAudio, canEncodeVideo } from "mediabunny";
import { LOSS, createBudget } from "./quality.js";

export async function openOutput({ canvas, width, height, fps, hasSound }) {
  const most = Math.round(width * height * fps * 0.16);
  // The bitrate is for encoders that know nothing else.
  const quality = new Quality({ quantizer: LOSS, bitrate: Math.round(most * 0.75), bitrateMode: "variable" });
  const budget = createBudget({ fps, most: most * 2 });
  const video = { quality, width, height, frameRate: fps, hardwareAcceleration: "prefer-hardware" };
  if (!await canEncodeVideo("avc", video)) delete video.hardwareAcceleration;
  if (!await canEncodeVideo("avc", video)) {
    throw Object.assign(new Error(`H.264 ${width}x${height} is not supported`), { code: "no-encoder" });
  }
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const picture = new CanvasSource(canvas, {
    codec: "avc", quality, keyFrameInterval: 2, latencyMode: "quality", hardwareAcceleration: video.hardwareAcceleration,
    onEncodedPacket: (packet) => budget.took(packet.byteLength),
  });
  output.addVideoTrack(picture, { frameRate: fps });
  let sound = null;
  if (hasSound) {
    const high = new Quality({ bitrate: 256000 });
    const codec = await canEncodeAudio("aac", { numberOfChannels: 2, sampleRate: 48000, quality: high }) ? "aac" : "opus";
    sound = new AudioBufferSource({ codec, quality: high });
    output.addAudioTrack(sound);
  }
  await output.start();
  return {
    /** Takes what is on the canvas. Waits while the encoder is full. */
    add: (n) => picture.add(n / fps, 1 / fps, { avc: { quantizer: budget.loss() } }),
    async finish(buffer) {
      picture.close();
      if (sound) {
        await sound.add(buffer);
        sound.close();
      }
      await output.finalize();
      return { buffer: output.target.buffer };
    },
  };
}
