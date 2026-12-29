/**
 * Tells 16:9 intros on a taller stage (4:3) from those that use all of it, by what is drawn above and
 * below the 16:9 area while the intro plays.
 */
const NEAR = 24; // per color channel

/** Rows above the 16:9 area of a stage. 0 when it is not taller than that. */
export const barRows = (width, height) => Math.max(0, Math.floor((height - width * 9 / 16) / 2));

/**
 * Looks at pictures of a stage, one after the other. For RGBA pixels it returns what is outside 16:9:
 * `color` ([red, green, blue], null if it is more than one) and `moved`, whether it is a picture that
 * changed since the last one there. A title card often fills that area with a picture that stands still.
 */
export function createLook(width, height) {
  const rows = barRows(width, height), edge = Math.ceil(rows / 4); // bars are often a little thinner
  const points = [];
  for (let y = 0; y < rows - edge; y++) for (const row of [y, height - 1 - y]) for (let x = 2; x < width - 2; x += 2) points.push((row * width + x) * 4);
  let last = null;
  return (pixels) => {
    const differ = (a, i, b, j) => Math.abs(a[i] - b[j]) > NEAR || Math.abs(a[i + 1] - b[j + 1]) > NEAR || Math.abs(a[i + 2] - b[j + 2]) > NEAR;
    const middle = ((rows >> 1) * width + (width >> 1)) * 4;
    if (points.filter((i) => differ(pixels, i, pixels, middle)).length <= points.length * 0.004) return { color: [...pixels.subarray(middle, middle + 3)], moved: false };
    const moved = !last || points.filter((i) => differ(pixels, i, last, i)).length > points.length * 0.02;
    last = pixels;
    return { color: null, moved };
  };
}

const LOOK_EVERY = 0.5; // seconds

/**
 * Looks at a playing project now and then, for at most a quarter of the time spent and 1.5 seconds more. Runs in browsers.
 * `stage`: {canvas, draw(), time(), showPen(on)}. Call `before` and `after` every step.
 */
export function createLookout(stage, { fps, width, height }) {
  const looks = [], every = Math.round(LOOK_EVERY * fps);
  if (!barRows(width, height)) return { looks, before() {}, after() {} };
  const outside = createLook(width, height);
  const picture = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true, alpha: false });
  const began = performance.now();
  let spent = 0, from = 0, looking = false;
  return {
    looks,
    before(step) {
      from = performance.now();
      // The pen starts a step early: most projects wipe it and draw everything again on every step.
      if (step % every !== every - 1 || spent > (from - began) / 4 + 1500) return;
      looking = true;
      stage.showPen(true);
    },
    after(step) {
      if (!looking) return;
      if (step % every === 0) {
        stage.draw();
        picture.drawImage(stage.canvas, 0, 0, width, height);
        looks.push({ tMs: stage.time(), ...outside(picture.getImageData(0, 0, width, height).data) });
        stage.showPen(false);
        looking = false;
      }
      spent += performance.now() - from;
    },
  };
}

/**
 * Whether the stage has bars from `start` to `end` (seconds): hardly ever a moving picture outside 16:9, and
 * mostly one color there. That color may change for a while, when a flash or a plain scene covers everything.
 * A picture that moves there right before or after the bars is often how it changes to or from a title card, so
 * some of that does not count.
 * `looks`: [{tMs, color, moved}] from createLook. Null when nothing was seen.
 */
export function hasBars(looks, start, end) {
  const seen = looks.filter(({ tMs }) => tMs >= start * 1000 && tMs < end * 1000);
  if (!seen.length) return null;
  const plain = seen.filter(({ color }) => color), moving = (part) => part.filter(({ moved }) => moved).length;
  const first = seen.indexOf(plain[0]), last = seen.indexOf(plain.at(-1)), change = Math.floor(plain.length / 3);
  const like = (a, b) => a.every((v, c) => Math.abs(v - b[c]) <= NEAR);
  const same = Math.max(0, ...plain.map(({ color }) => plain.filter((s) => like(s.color, color)).length));
  const moves = moving(seen) - Math.min(change, moving(seen.slice(0, first))) - Math.min(change, moving(seen.slice(last + 1)));
  return plain.length >= seen.length * 0.25 && same >= plain.length * 0.4 && moves <= plain.length * 0.5;
}
