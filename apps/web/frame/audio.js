const RATE = 48000;

async function decode(bytes) {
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

/** The part of the sound heard between `start` and `start + duration` of the video. */
export async function cutSound(bytes, { offset, duration }) {
  const sound = await decode(bytes);
  const context = new OfflineAudioContext(2, Math.max(1, Math.round(duration * RATE)), RATE);
  const source = new AudioBufferSourceNode(context, { buffer: sound });
  source.connect(context.destination);
  source.start(Math.max(0, offset), Math.max(0, -offset));
  return context.startRendering();
}
