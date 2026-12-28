import assert from "node:assert/strict";
import test from "node:test";
import { createSvgDetail, matrixOf } from "../src/svg-detail.js";

function setup(t, options = {}) {
  const drawn = [], removed = [];
  globalThis.document = { createElement: () => {
    const canvas = {};
    return { getContext: () => ({ canvas, setTransform: (...m) => drawn.push(m), drawImage() {} }) };
  } };
  t.after(() => delete globalThis.document);
  let texture = 0;
  const detail = createSvgDetail({ stageWidth: 480, stageHeight: 360, fromMs: 0, stamps: true, time: () => 0, ...options })(
    { getParameter: () => 16384 }, { upload: () => ++texture, remove: (e) => removed.push(e) });
  const image = { naturalWidth: 100 };
  // A 100 x 100 costume as scratch-render places it: the square is turned by 180 degrees.
  const find = (size, x = 0, y = 0, more) => detail.find({ image, width: 100, height: 100, matrix: [-size, 0, 0, -size, x, y], pixels: 4, scale: 32, effects: 0, ...more });
  return { detail, drawn, removed, find };
}

test("only costumes larger than the engine can show are drawn again", (t) => {
  const { find } = setup(t);
  assert.equal(find(800), null);
  assert.equal(find(100000, 60000), null); // off the stage
  assert.ok(find(10000));
  assert.equal(setup(t, { fromMs: 1 }).find(10000), null);
});

test("a picture covers the stage, is fine enough, and lands where the whole costume would", (t) => {
  const { find, drawn } = setup(t);
  const m = [-10000, 0, 0, -10000, 300, -200], { part, width, height } = find(10000, 300, -200);
  const [a, , , d, x, y] = matrixOf(m, part);
  assert.ok(x - Math.abs(a) / 2 <= -240 && x + Math.abs(a) / 2 >= 240);
  assert.ok(y - Math.abs(d) / 2 <= -180 && y + Math.abs(d) / 2 >= 180);
  assert.ok(width / Math.abs(a) >= 3.99 && width < 4000 && height < 3000); // 4 pixels per unit
  // The point drawn at the texture's left edge is the one the smaller square shows there.
  const [scale, , , , left] = drawn[0];
  assert.ok(Math.abs(-left / scale / 100 - part[0]) < 1e-9);
  assert.ok(Math.abs((x + a / 2) - (300 - 10000 * (0.5 - part[0]))) < 1e-6);
});

test("a picture is used again while it covers what is visible, and removed later", (t) => {
  const { detail, find, removed } = setup(t);
  const first = find(10000);
  detail.tick();
  assert.equal(find(10000, 20, 10), first);
  const wider = find(10000, 400);
  assert.notEqual(wider, first);
  assert.equal(find(10000), wider); // both places share the new one
  for (let i = 0; i < 100; i++) detail.tick();
  assert.deepEqual(removed, [first, wider]);
});

test("effects that move pixels get the whole costume", (t) => {
  const { find } = setup(t);
  assert.deepEqual(find(10000, 0, 0, { effects: 4, scale: 16 }).part, [0, 0, 1, 1]);
  assert.notDeepEqual(find(10000, 0, 0, { effects: 64 }).part, [0, 0, 1, 1]);
});
