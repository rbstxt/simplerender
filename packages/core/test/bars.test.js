import assert from "node:assert/strict";
import test from "node:test";
import { barRows, createLook, hasBars } from "../src/bars.js";
import { outputLayout } from "../src/project.js";

const W = 48, H = 36; // bars of 4 rows
const picture = (outside, inside = () => 200) => {
  const pixels = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = (y < 5 || y >= H - 5 ? outside : inside)(x, y);
    pixels.set([v, v, v], (y * W + x) * 4);
  }
  return pixels;
};
const seen = (...pictures) => { const look = createLook(W, H); return pictures.map((p, i) => ({ tMs: i * 500, ...look(p) })); };
const black = picture(() => 0), stripes = (n) => picture((x) => ((x + n) % 8 < 4 ? 0 : 255));

test("bars are told from intros that use the whole stage", () => {
  assert.equal(barRows(480, 360), 45);
  assert.equal(barRows(480, 270), 0);
  assert.equal(hasBars(seen(...Array(8).fill(black)), 0, 4), true);
  assert.equal(hasBars(seen(black, ...[0, 1, 2, 3, 4, 5].map(stripes)), 0, 4), false);
  // A title card fills the bars with a picture that stands still, before and after the intro.
  assert.equal(hasBars(seen(stripes(0), stripes(0), stripes(0), black, black, black, stripes(0)), 0, 4), true);
  // A white scene covers the bars for a while.
  assert.equal(hasBars(seen(picture(() => 250), picture(() => 250), black, black, black), 0, 4), true);
  assert.equal(hasBars(seen(black), 10, 20), null);
  // The intro comes out of a moving title card, and turns into one.
  const moving = (n) => [...Array(n).keys()].map(stripes), bars = (n) => Array(n).fill(black);
  assert.equal(hasBars(seen(...moving(3), ...bars(10), ...moving(3), ...Array(5).fill(stripes(2))), 0, 11), true);
  assert.equal(hasBars(seen(...bars(5), ...moving(15)), 0, 10), false);
});

test("bars can be a little thinner than those of 16:9", () => {
  const stage = (bar) => { // 480x360, 45 rows would be exact
    const look = createLook(480, 360);
    return [0, 1, 2, 3].map((n) => {
      const pixels = new Uint8ClampedArray(480 * 360 * 4);
      for (let y = bar; y < 360 - bar; y++) for (let x = 0; x < 480; x++) if ((x + n * 9) % 40 < 20) pixels.fill(255, (y * 480 + x) * 4, (y * 480 + x) * 4 + 4);
      return { tMs: n * 500, ...look(pixels) };
    });
  };
  assert.equal(hasBars(stage(38), 0, 2), true);
  assert.equal(hasBars(stage(20), 0, 2), false);
});

test("only a stage with bars, or one nobody looked at, is cut to 16:9", () => {
  const size = (stage, options) => { const l = outputLayout(stage, { width: 1920, height: 1080, ...options }); return [l.outWidth, l.outHeight, l.renderWidth, l.renderHeight]; };
  const old = { stageWidth: 480, stageHeight: 360 }, wide = { stageWidth: 480, stageHeight: 270 };
  assert.deepEqual(size(old, { bars: true }), [1920, 1080, 1920, 1440]);
  assert.deepEqual(size(old, {}), [1920, 1080, 1920, 1440]);
  assert.deepEqual(size(old, { bars: false }), [1440, 1080, 1440, 1080]);
  assert.deepEqual(size(old, { bars: false, fit: "crop" }), [1920, 1080, 1920, 1440]);
  assert.deepEqual(size(old, { bars: false, fit: "contain" }), [1920, 1080, 1440, 1080]);
  assert.deepEqual(size(wide, { bars: null }), [1920, 1080, 1920, 1080]);
  // Other shapes are made as asked for, without cutting anything but bars.
  assert.deepEqual(size(old, { width: 1080, bars: false }), [1080, 1080, 1080, 810]);
  assert.deepEqual(size(old, { width: 1080, height: 1350, multiple: 2, bars: true }), [1080, 1350, 1080, 810]);
  assert.deepEqual(size(old, { width: 2560, bars: true }), [2560, 1080, 1920, 1440]);
  assert.deepEqual(size(old, { width: 2560, bars: false }), [2560, 1080, 1440, 1080]);
  assert.deepEqual(size(old, { width: 2304, height: 4096, fit: "native" }), [2304, 1728, 2304, 1728]);
  assert.deepEqual(size(wide, { width: 1080, height: 1920, fit: "cover" }), [1080, 1920, 3413, 1920]);
});
