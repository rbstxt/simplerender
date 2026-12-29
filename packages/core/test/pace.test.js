import assert from "node:assert/strict";
import test from "node:test";
import { FINER, askedRate, createPace, planShots, seenEnough } from "../src/pace.js";

const FPS = 60;
/** Plays `picture(seconds, step)`, which tells what is on the stage, as the scout does. */
function follow(picture, seconds) {
  const pace = createPace(FPS);
  let last, steps = 0, looks = 0, n = 0;
  const changed = (t) => { const now = picture(t, steps++), is = now !== last; last = now; return is; };
  for (; n < seconds * FPS; n++) {
    if (!pace.step(n, changed(n / FPS))) continue;
    looks++;
    const marks = [];
    let k = 0;
    do if (changed((n + ++k / FINER) / FPS)) marks.push(k); while (!seenEnough(marks, k, FPS));
    pace.looked(n, n + k / FINER, marks);
    n += k / FINER;
  }
  return { ...pace.result(Infinity), looks };
}
const rounded = (fps, offset = 0) => (t) => Math.round((t + offset) * fps);
const floored = (fps) => (t) => Math.floor(t * fps);
/** Draws when more than 1/fps s has passed since it last drew. */
const throttled = (fps) => { let next = 0, n = 0; return (t) => { if (t > next) { next = t + 1 / fps; n++; } return n; }; };

test("finds the rate of projects that hold their pictures", () => {
  for (const fps of [10, 12, 15, 20, 24, 25, 30, 45]) {
    for (const [how, picture] of Object.entries({ rounded: rounded(fps, 0.31), floored: floored(fps), throttled: throttled(fps) })) {
      const { parts } = follow(picture, 6);
      assert.equal(parts.at(-1).fps, fps, `${how} ${fps}`);
      assert.ok(parts.length <= 2 && parts.at(-1).startSec < 0.3, `${how} ${fps}: ${JSON.stringify(parts)}`);
    }
  }
});

test("pictures that change with the music are held while they are drawn", () => {
  const beat = 60 / 159 / 8, pace = follow((t) => (t > 4 ? t : Math.floor(Math.round((t + 0.31) * 100) / 100 / beat)), 7);
  assert.deepEqual(pace.parts.map((p) => p.loose), [true, false]);
  assert.ok(Math.abs(pace.parts[0].fps - 1 / beat) < 2 && pace.parts[1].fps === null);
  const { fps, shots } = planShots(pace, { start: 0, duration: 6, fps: 60 });
  assert.equal(fps, 60);
  assert.equal(shots.length, 360);
  assert.ok(shots.every((s) => (s.at < 3.8 ? s.loose === 4 : s.at < 4.2 || s.loose === 0) && !s.alone));
});

test("something else that changes once does not hide the rate", () => {
  const { parts } = follow((t) => `${Math.floor(t * 21.2)} ${t > 0.72}`, 3);
  assert.ok(parts.at(-1).loose && Math.abs(parts.at(-1).fps - 21.2) < 2 && parts.at(-1).startSec < 0.3, JSON.stringify(parts));
});

test("a rate that was only seen for a moment is not taken for granted", () => {
  const pace = createPace(FPS);
  for (let n = 0; n < 300; n++) if (pace.step(n, n % 3 === 0)) pace.looked(n, n += 10, [28, 55, 83, 110]);
  assert.deepEqual(pace.result(300).parts.at(-1), { startSec: 5, fps: 24, loose: true });
  assert.equal(pace.result(3000).parts.at(-1).loose, false);
});

test("only a low rate in the project's settings is a wish", () => {
  assert.deepEqual([{}, { framerate: 24 }, { framerate: 30 }, { framerate: 0 }, { framerate: 60 }, { framerate: 250 }].map(askedRate), [null, 24, 30, null, null, null]);
});

test("a project that draws on every step, stands still or counts steps keeps its rate", () => {
  for (const picture of [(t) => t, () => 0, (t, n) => n >> 1, (t, n) => Math.floor(n / 3), (t) => (t % 1 < 0.5 ? t : 0)]) {
    const pace = follow(picture, 8);
    assert.deepEqual(pace.parts.map((p) => p.fps), [null]);
    assert.ok(pace.looks <= 8);
    const { fps, shots } = planShots(pace, { start: 1, duration: 2, fps: 60 });
    assert.equal(fps, 60);
    assert.equal(shots.length, 120);
    assert.ok(shots.every((s, i) => s.hold === 1 && !s.alone && Math.abs(s.at - 1 - i / 60) < 1e-9));
  }
});

test("a video of a project that holds its pictures has each of them once", () => {
  for (const make of [() => rounded(24, 0.31), () => floored(24), () => throttled(24)]) {
    const { fps, shots } = planShots(follow(make(), 8), { start: 1, duration: 5, fps: 60 });
    assert.ok(Math.abs(fps - 24 / 1.001) < 1e-9);
    assert.equal(shots.length, 120);
    assert.ok(shots.every((s) => s.hold === 1));
    const picture = make(), shown = shots.map((s) => picture(s.at));
    assert.equal(shown.filter((p, i) => i && p === shown[i - 1]).length, 0);
  }
});

test("parts with different rates each keep theirs", () => {
  const slow = throttled(24), fast = (t) => `f${t}`;
  const pace = follow((t) => (t < 3 ? fast(t) : t < 6 ? slow(t) : fast(t)), 9);
  assert.deepEqual(pace.parts.map((p) => p.fps), [null, 24, null]);
  assert.ok(Math.abs(pace.parts[1].startSec - 3) < 0.15 && Math.abs(pace.parts[2].startSec - 6) < 0.15, JSON.stringify(pace.parts));
  const { fps, shots } = planShots(pace, { start: 1, duration: 7, fps: 60 });
  assert.equal(fps, 60);
  assert.equal(shots.reduce((n, s) => n + s.hold, 0), 420);
  assert.ok(shots.every((s, i) => !i || s.at > shots[i - 1].at));
  const held = shots.filter((s) => s.at > 3.2 && s.at < 5.8);
  assert.ok(held.every((s) => s.hold === 2 || s.hold === 3) && Math.abs(held.length / 2.6 - 24) < 1);
  assert.ok(shots.filter((s) => s.at < 2.8 || s.at > 6.2).every((s) => s.hold === 1));
});

test("rates that fit together need no higher one, and a still scene follows its neighbours", () => {
  const plan = (parts, changes = []) => planShots({ parts, changes }, { start: 0, duration: 4, fps: 60 });
  const mixed = plan([{ startSec: 0, fps: 24 }, { startSec: 2, fps: 12 }]);
  assert.ok(Math.abs(mixed.fps - 24 / 1.001) < 1e-9);
  assert.ok(mixed.shots.filter((s) => s.at > 2.1).slice(0, -1).every((s) => s.hold === 2));
  assert.ok(Math.abs(plan([{ startSec: 0, fps: null }, { startSec: 1, fps: 24 }], [0.5]).fps - 24 / 1.001) < 1e-9);
});
