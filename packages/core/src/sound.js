/** Rebuilds the sound of a project from what its engine played. Runs in browsers. */
export const RATE = 48000;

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

/**
 * Whether a sound belongs to a range, or only reaches into it from the part before or after: most of the
 * sound has to be inside, or it has to fill a good part of the range (a short range cut out of a long song).
 */
export function belongsTo(sound, start, end) {
  const inside = Math.min(sound.end, end) - Math.max(sound.start, start);
  return inside > 0 && (inside >= (sound.end - sound.start) / 2 || inside >= (end - start) / 4);
}

/** `auto` is the song the range was made from with its effects, until somebody sets the range by hand (`plan.ranged`). */
export function soundMode(setting, plan) {
  if (plan.sound == null && setting !== "all") return "range";
  return setting === "auto" ? (plan.ranged ? "range" : "effects") : setting;
}

/**
 * Whether a sound goes into the video. Modes: `song` (only the chosen ones), `effects` (also what is played
 * over them), `range` (see belongsTo), `all`. `kind`: see soundKind in intro.js.
 */
export function isWanted(mode, sound, kind, start, end) {
  if (mode === "range") return belongsTo(sound, start, end);
  if (sound.end <= start || sound.start >= end) return false;
  if (mode === "all" || kind === "song") return true;
  if (mode !== "effects" || kind === "skip") return false;
  // What began before the video is the end of another section, unless the intro itself led in with it.
  if (kind === "own") return sound.start >= start - 1;
  return sound.start >= start - 0.1 && belongsTo(sound, start, end);
}

/** The wanted sounds of a range, as heard in the project. `kindOf` tells what a voice is (see isWanted). `load` returns the AudioBuffer of a voice's sound. */
export async function mixSounds(events, { start, duration, mode, kindOf, load, onLost }) {
  const context = new OfflineAudioContext(2, Math.max(1, Math.round(duration * RATE)), RATE);
  const buffers = new Map();
  for (const voice of voicesOf(events)) {
    if (voice.end <= start || voice.start >= start + duration || (mode === "song" && kindOf(voice) !== "song")) continue;
    const key = `${voice.target}:${voice.sound}`;
    if (!buffers.has(key)) {
      buffers.set(key, await load(voice).catch((error) => { console.warn(error); onLost(voice); return null; }));
    }
    const buffer = buffers.get(key);
    if (!buffer) continue;
    const last = voice.states.at(-1);
    const over = last.at + (buffer.duration - positionAt(voice, last.at).position) / last.rate;
    if (!isWanted(mode, { start: voice.start, end: Math.min(voice.end, over) }, kindOf(voice), start, start + duration)) continue;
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
