import assert from "node:assert/strict";
import test from "node:test";
import { createSvgDetail, matrixOf } from "../src/svg-detail.js";

function setup(t, options = {}) {
  const drawn = [], removed = [];
  globalThis.document = { createElement: () => {
    const canvas = {};
    return { getContext: () => ({ canvas, clearRect() {}, setTransform: (...m) => drawn.push(m), drawImage() {} }) };
  } };
  t.after(() => delete globalThis.document);
  let texture = 0;
  const detail = createSvgDetail({ stageWidth: 480, stageHeight: 360, renderWidth: 1920, renderHeight: 1440, outWidth: 1920, outHeight: 1080, fromMs: 0, stamps: true, time: () => 0, ...options })(
    { getParameter: () => 16384, deleteTexture() {} }, { upload: ({ old }) => old ?? ++texture, release: (e) => removed.push(e) });
  const image = { naturalWidth: 100, src: "a" };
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
  const m = [-10000, 0, 0, -10000, 300, -200], { part, width, height } = find(10000, 300, -200, { stamp: true });
  const [a, , , d, x, y] = matrixOf(m, part);
  assert.ok(x - Math.abs(a) / 2 <= -240 && x + Math.abs(a) / 2 >= 240);
  assert.ok(y - Math.abs(d) / 2 <= -135 && y + Math.abs(d) / 2 >= 135);
  assert.ok(width / Math.abs(a) >= 3.99 && width * height <= 3072 * 1536); // 4 pixels per unit
  // The point drawn at the texture's left edge is the one the smaller square shows there.
  const [scale, , , , left] = drawn.at(-1);
  assert.ok(Math.abs(-left / scale / 100 - part[0]) < 1e-9);
  assert.ok(Math.abs((x + a / 2) - (300 - 10000 * (0.5 - part[0]))) < 1e-6);
});

test("a picture is used again while it covers what is visible, and removed later", (t) => {
  const { detail, find, removed } = setup(t);
  const first = find(10000);
  assert.equal(find(10000), first);
  assert.equal(find(10000, 50), first); // it covers a little more than what is visible
  const wider = find(10000, 200);
  assert.notEqual(wider, first);
  assert.equal(find(10000), wider); // both places share the new one
  for (let i = 0; i < 100; i++) detail.tick();
  assert.deepEqual(removed, [first, wider]);
});

test("a growing sprite needs few pictures, and gets a full one when it stops", (t) => {
  const { detail, find } = setup(t);
  const used = new Set();
  let size = 5000, entry;
  for (let i = 0; i < 60; i++) { detail.tick(); entry = find(size *= 1.02); used.add(entry); assert.ok(entry.scale >= size / 100 * 4 * 0.4); }
  assert.ok(used.size <= 4, `${used.size} pictures`);
  for (let i = 0; i < 12; i++) { detail.tick(); entry = find(size); }
  assert.ok(entry.scale >= size / 100 * 4 * 0.9);
});

test("a stamp that stays is a full one, and one that goes again is drawn again until it is", (t) => {
  const { detail, find } = setup(t), stamp = () => find(10000, 0, 0, { stamp: true });
  assert.ok(detail.unfinished()); // whatever was drawn before the beginning
  assert.ok(stamp().scale >= 400);
  assert.equal(detail.unfinished(), false);

  const other = setup(t), again = () => { other.detail.clearPen(); return other.find(10000, 0, 0, { stamp: true }); };
  for (let i = 0; i < 4; i++) { other.detail.tick(); other.detail.clearPen(); }
  assert.ok(again().scale < 400 * 0.9);
  assert.ok(other.detail.unfinished());
  let steps = 0;
  while (other.detail.unfinished() || !steps) { other.detail.tick(); again(); assert.ok(++steps < 12); }
  assert.ok(again().scale >= 400);
});

test("costumes with the same drawing share a picture", (t) => {
  const { detail, find } = setup(t);
  const all = () => Array.from({ length: 9 }, (_, i) => find(10000 + i * 300, i, 0, { image: { naturalWidth: 100, src: "a" } }));
  assert.equal(new Set(all()).size, 1);
  assert.notEqual(find(10000, 0, 0, { image: { naturalWidth: 100, src: "b" } }), find(10000));
  for (let i = 0; i < 12; i++) { detail.tick(); all(); }
  const settled = new Set(all());
  assert.equal(settled.size, 1);
  assert.ok([...settled][0].scale >= 12400 / 100 * 4 * 0.9);
});

test("one step never makes many pictures", (t) => {
  const { detail, find, drawn } = setup(t);
  for (let i = 0; i < 50; i++) find(10000 * 1.5 ** i, i * 300, 0, { image: { naturalWidth: 1, src: String(i) } });
  assert.ok(drawn.length <= 6 * 2);
  detail.tick();
});

test("effects that move pixels get the whole costume", (t) => {
  const { find } = setup(t);
  assert.deepEqual(find(2000, 0, 0, { effects: 4, scale: 16 }).part, [0, 0, 1, 1]);
  assert.notDeepEqual(setup(t).find(10000, 0, 0, { effects: 64 }).part, [0, 0, 1, 1]);
});
