/**
 * Finds out how often a project changes its picture. Many hold every picture for a while on purpose: they round the timer
 * to 24ths of a second, or draw only when enough time has passed. Must not import Node modules.
 */
const COMMON = [8, 10, 12, 12.5, 15, 16, 18, 20, 24, 25, 30, 36, 40, 45, 48, 50];
/** Steps of a closer look for each normal one. With 11, no two common rates look the same. */
export const FINER = 11;
/**
 * Slightly slower than the project, as in films on television. A project that waits "more than 1/24 s" draws on every step
 * then, and one that rounds the timer is never asked right at the edge between two pictures.
 */
const SLOWER = 1.001;
const SURE = 20; // seconds

/** Mixes words from..to of an Int32Array into `hash`. */
export function mix(hash, words, from, to) {
  for (let i = from; i < to; i++) hash = Math.imul(hash ^ words[i], 0x01000193) + 0x9e3779b9 | 0;
  return hash;
}

const gapsOf = (marks) => marks.slice(1).map((m, i) => m - marks[i]);

/**
 * The rate behind pictures that changed at `marks`, counted in steps of 1/hz s, or null if there is none.
 * Returns {fps, loose}. `loose`: only about that often, such as pictures that change with the music.
 */
export function rateOf(marks, hz) {
  const all = gapsOf(marks), usual = all.toSorted((a, b) => a - b)[all.length >> 1];
  const gaps = all.filter((g) => g > usual * 0.6 && g < usual * 1.6), least = Math.min(...gaps); // without pauses
  if (gaps.length < 3 || all.filter((g) => g <= usual * 0.6).length > 1) return null; // something else may change once
  const mean = gaps.reduce((a, b) => a + b) / gaps.length, spread = Math.max(...gaps) - least;
  if (spread > 1) return least > FINER * 1.3 && spread <= FINER ? { fps: hz / mean, loose: true } : null;
  // Rounded times last this long on average. "More than" a time ends up to one step late.
  const longest = gaps.every((g) => g === least) ? mean : mean + 0.3;
  const near = COMMON.filter((rate) => hz / rate >= mean - 1 - 1e-6 && hz / rate <= longest + 1e-6);
  const fps = near.sort((a, b) => Math.abs(hz / a - mean) - Math.abs(hz / b - mean))[0];
  return fps ? { fps, loose: false } : { fps: hz / mean, loose: true };
}

/**
 * Follows a project that runs `fps` steps a second. `parts`: [{startSec, fps, loose}], fps null where every step may show something new.
 * Call `step` after each step. When it returns true, look closer from there and tell `looked` about it.
 */
export function createPace(fps) {
  const parts = [{ startSec: 0, fps: null, loose: false }], changes = []; // steps
  const span = Math.round(fps * 0.6);
  let marks = [], since = 0, rest = 0;
  const current = () => parts.at(-1).fps;
  const begin = (step, rate, loose = false) => {
    if (step / fps <= parts.at(-1).startSec) parts.pop();
    parts.push({ startSec: step / fps, fps: rate, loose });
  };
  const rateNow = () => fps * (marks.length - 1) / (marks.at(-1) - marks[0]);
  const steady = (gaps) => gaps.length >= 3 && Math.max(...gaps) > 1 && Math.max(...gaps) <= Math.min(...gaps) + 1;
  return {
    /** After `end`, the last step, a rate that was not seen for long is only a guess. */
    result(end) {
      const { startSec, fps: rate } = parts.at(-1), guess = rate && end / fps - startSec < SURE;
      return { parts: guess ? [...parts, { startSec: end / fps, fps: rate, loose: true }] : parts, changes: changes.map((n) => n / fps) };
    },
    step(step, changed) {
      if (changed) { marks.push(step); changes.push(step); }
      while (marks[0] < step - span) marks.shift();
      const now = current();
      if (now && marks.length > (step - Math.max(since, step - span)) / fps * now * 1.1 + 2) {
        const least = Math.floor(3 * fps / now);
        begin(marks.find((m, i) => marks[i + 3] - m < least) ?? marks[0], null);
        rest = 0;
      }
      if (step - since < span || step < rest) return false;
      const gaps = gapsOf(marks);
      return steady(gaps) && step - marks.at(-1) <= Math.max(...gaps) && (!current() || rateNow() < current() * 0.7);
    },
    /** `finer`: when the picture changed after `from`, in steps of 1/FINER. */
    looked(from, to, finer) {
      const { fps: rate, loose } = rateOf(finer, fps * FINER) ?? {};
      const fits = rate < fps * 0.9 && rateNow() > rate * 0.6 && rateNow() < rate * 1.2;
      if (fits && !(current() && (loose || rate === current()))) {
        const gaps = gapsOf(marks), low = Math.min(...gaps), high = Math.max(...gaps);
        let first = changes.length - 1;
        while (first > 0 && changes[first] - changes[first - 1] >= low && changes[first] - changes[first - 1] <= high) first--;
        begin(Math.max(changes[first], parts.at(-1).startSec * fps), rate, loose);
      }
      for (const n of finer) changes.push(from + n / FINER);
      marks = []; since = to; rest = to + fps;
    },
  };
}

/** Whether a closer look can end after `n` of its steps. */
export const seenEnough = (marks, n, fps) => n % FINER === 0 && (marks.length > 5 || n >= FINER * fps / 2
  || (n === FINER && marks.length > 1)); // it counts steps, not time: a closer look would run it too fast

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/** The parts between `start` and `end`, without needless changes between them. */
function partsBetween({ parts, changes }, start, end) {
  const seen = parts.map((p, i) => ({ from: Math.max(start, p.startSec), to: Math.min(end, parts[i + 1]?.startSec ?? Infinity), fps: p.fps, loose: p.loose })).filter((p) => p.to > p.from);
  const joined = [];
  seen.forEach((part, i) => {
    let { fps, loose } = part;
    if (!fps) {
      // Hardly anything happens there, so it can follow what is next to it.
      const n = changes.filter((t) => t >= part.from && t < part.to).length, long = part.to - part.from;
      ({ fps, loose } = [seen[i - 1], seen[i + 1]].find((p) => p?.fps && (long < 0.2 || n <= long * p.fps * 1.1 + 2)) ?? part);
    }
    const last = joined.at(-1);
    if (last && (last.fps === fps || (last.loose && loose))) last.to = part.to;
    else joined.push({ ...part, fps, loose });
  });
  return joined;
}

/**
 * What to draw for a video from `start` to `start + duration` (seconds) of a project that runs `fps` steps a second.
 * Returns the video's `fps` and `shots`: pictures at `at` (seconds), each for `hold` frames. One with `alone` is the only step
 * since the shot before, for a project that holds its pictures. Shots with `loose` that look like the one before are one picture,
 * for up to that many frames. The video has the rate of the project, or one that suits all its parts.
 */
export function planShots(pace, { start, duration, fps }) {
  const parts = pace ? partsBetween(pace, start, start + duration) : [];
  if (!parts.some((p) => p.fps)) parts.splice(0, Infinity, { from: start, fps: null });
  const rates = [...new Set(parts.map((p) => (p.loose ? null : p.fps)))];
  const common = rates.every(Number.isInteger) ? rates.reduce((a, b) => a * b / gcd(a, b)) : rates.length === 1 && rates[0] ? rates[0] : Infinity;
  const out = common <= 60 ? common / SLOWER : fps;
  const total = Math.max(1, Math.ceil(duration * out - 1e-9)), shots = [];
  for (let i = 0, p = 0, last = null; i < total; i++) {
    const t = start + i / out;
    while (parts[p + 1] && t >= parts[p + 1].from - 1e-6) p++;
    const { from, loose } = parts[p], rate = loose ? null : parts[p].fps, n = rate ? Math.floor((t - from) * rate / SLOWER + 1e-6) : i, key = `${p} ${n}`;
    if (key === last) { shots.at(-1).hold++; continue; }
    last = key;
    shots.push({ at: rate ? from + n * SLOWER / rate : t, hold: 1, alone: Boolean(rate && n), loose: loose ? Math.ceil(fps / parts[p].fps) + 1 : 0 });
  }
  return { fps: out, shots };
}

/** The low rate a project asks for in its TurboWarp settings, or null. 60 and more, or 0, only mean that it should run smoothly. */
export const askedRate = ({ framerate }) => (framerate >= 1 && framerate < 60 ? Number(framerate) : null);
