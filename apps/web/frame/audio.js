import { RATE } from "@simplerender/core/sound.js";

export async function decode(bytes) {
  if (!bytes) throw new Error("The project has no file for this sound");
  const context = new OfflineAudioContext(2, 1, RATE);
  try {
    return await context.decodeAudioData(bytes.slice().buffer);
  } catch {
    // Scratch also stores ADPCM, which browsers do not decode. FastWarp ships a decoder.
    const { decodeADPCMWav } = await import(/* @vite-ignore */ new URL("/engines/fastwarp/web/host/audio.js", location.href).href);
    const { samples, rate } = decodeADPCMWav(bytes);
    const buffer = context.createBuffer(1, samples.length, rate);
    buffer.copyToChannel(samples, 0);
    return buffer;
  }
}
