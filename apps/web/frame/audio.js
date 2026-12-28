const RATE = 48000;

async function decode(bytes) {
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

/**
 * Turns what an engine reported into sounds with a start, an end and their changes in volume, speed and
 * pan. Like in Scratch, a sprite plays each of its sounds once at a time: playing it again restarts it.
 */
export function voicesOf(events) {
  const voices = [], playing = new Map();
  const end = (key, at) => {
    if (playing.has(key)) playing.get(key).end = at;
    playing.delete(key);
  };
  const state = (at, { volume = 100, pitch = 0, pan = 0 }) =>
    ({ at, gain: Math.max(0, Math.min(1, volume / 100)), rate: 2 ** (pitch / 120), pan: Math.max(-1, Math.min(1, pan / 100)) });
  for (const e of events) {
    const key = `${e.target}:${e.sound}`;
    if (e.stop) for (const k of e.sound === undefined ? [...playing.keys()] : [key]) end(k, e.at);
    else if (e.sound === undefined) for (const v of playing.values()) { if (v.voice === e.voice) v.states.push(state(e.at, e)); }
    else {
      end(key, e.at);
      const voice = { target: e.target, sound: e.sound, voice: e.voice, start: e.at, end: Infinity, states: [state(e.at, e)] };
      voices.push(voice);
      playing.set(key, voice);
    }
  }
  return voices;
}

/** How far into the sound a voice is at a time, and what it sounds like then. */
export function positionAt({ states }, time) {
  let position = 0, now = states[0];
  for (const next of states.slice(1)) {
    if (next.at > time) break;
    position += (next.at - now.at) * now.rate;
    now = next;
  }
  return { position: position + Math.max(0, time - now.at) * now.rate, state: now };
}

/** Everything heard from `start` on, as in the project. `load` returns the bytes of a voice's sound. */
export async function mixSounds(events, { start, duration, load, onLost }) {
  const context = new OfflineAudioContext(2, Math.max(1, Math.round(duration * RATE)), RATE);
  const buffers = new Map();
  for (const voice of voicesOf(events)) {
    if (voice.end <= start || voice.start >= start + duration) continue;
    const key = `${voice.target}:${voice.sound}`;
    if (!buffers.has(key)) {
      buffers.set(key, await decode(load(voice)).catch((error) => { console.warn(error); onLost(voice); return null; }));
    }
    const buffer = buffers.get(key);
    if (!buffer) continue;
    const from = Math.max(voice.start, start);
    const { position, state } = positionAt(voice, from);
    if (position >= buffer.duration) continue;

    const source = new AudioBufferSourceNode(context, { buffer });
    const gain = source.connect(new GainNode(context));
    const changes = [{ ...state, at: from }, ...voice.states.filter((s) => s.at > from)];
    const set = (param, value) => { for (const s of changes) param.setValueAtTime(value(s), s.at - start); };
    set(source.playbackRate, (s) => s.rate);
    set(gain.gain, (s) => s.gain);
    if (changes.some((s) => s.pan)) {
      // Scratch pans by mixing both channels into one and spreading it at equal power.
      const merger = new ChannelMergerNode(context, { numberOfInputs: 2 });
      [Math.cos, Math.sin].forEach((curve, side) => {
        const channel = gain.connect(new GainNode(context, { channelCount: 1, channelCountMode: "explicit" }));
        set(channel.gain, (s) => curve((s.pan + 1) * Math.PI / 4));
        channel.connect(merger, 0, side);
      });
      merger.connect(context.destination);
    } else {
      gain.connect(context.destination);
    }
    source.start(from - start, position);
    if (voice.end < start + duration) source.stop(voice.end - start);
  }
  return context.startRendering();
}
