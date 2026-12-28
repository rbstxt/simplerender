import assert from "node:assert/strict";
import test from "node:test";
import { createSvgDetail, matrixOf } from "../src/svg-detail.js";

/** `texel(u, v)`: the color of the costume there. Two colors everywhere, unless told otherwise. */
function setup(t, { texel = (u, v) => 1 + (Math.floor(u * 512) + Math.floor(v * 512)) % 2, ...options } = {}) {
  const drawn = [], removed = [], made = [];
  globalThis.document = { createElement: () => {
    const canvas = {};
    const nothing = Object.fromEntries(["clearRect", "save", "restore", "beginPath", "rect", "clip"].map((name) => [name, () => {}]));
    let matrix;
    canvas.getContext = (_, { willReadFrequently } = {}) => ({
      ...nothing, canvas, setTransform: (...m) => { matrix = m; }, drawImage: () => { if (!willReadFrequently) drawn.push(matrix); },
      getImageData: (x, y, w, h) => ({ data: new Uint8Array(Uint32Array.from({ length: w * h }, (_, i) => texel((i % w + 0.5) / w, (Math.floor(i / w) + 0.5) / h)).buffer) }),
    });
    return canvas;
  } };
  t.after(() => delete globalThis.document);
  let texture = 0;
  const detail = createSvgDetail({ stageWidth: 480, stageHeight: 360, renderWidth: 1920, renderHeight: 1440, outWidth: 1920, outHeight: 1080, fromMs: () => 0, stamps: true, time: () => 0, ...options })(
    { getParameter: () => 16384, deleteTexture() {} }, {
      upload(picture) {
        made.push(picture);
        picture.paint(() => {});
        return picture.old ?? ++texture;
      },
      release: (e) => removed.push(e),
    });
  const image = { naturalWidth: 100, src: "a" };
  // A 100 x 100 costume as scratch-render places it: the square is turned by 180 degrees.
  const find = (size, x = 0, y = 0, more) => detail.find({ image, width: 100, height: 100, matrix: [-size, 0, 0, -size, x, y], pixels: 4, scale: 32, effects: 0, ...more });
  return { detail, drawn, removed, made, find };
}

test("only costumes larger than the engine can show are drawn again", (t) => {
  const { find } = setup(t);
  assert.equal(find(800), null);
  assert.equal(find(100000, 60000), null); // off the stage
  assert.ok(find(10000));
  assert.equal(setup(t, { fromMs: () => 1 }).find(10000), null);
});

test("a picture covers the stage, is fine enough, and lands where the whole costume would", (t) => {
  const { find, drawn } = setup(t);
  const m = [-10000, 0, 0, -10000, 300, -200], { part, width, height } = find(10000, 300, -200);
  const [a, , , d, x, y] = matrixOf(m, part);
  assert.ok(x - Math.abs(a) / 2 <= -240 && x + Math.abs(a) / 2 >= 240);
  assert.ok(y - Math.abs(d) / 2 <= -135 && y + Math.abs(d) / 2 >= 135);
  assert.ok(width / Math.abs(a) >= 3.99 && width * height <= 2816 ** 2); // 4 pixels per unit
  // The point drawn at the texture's left edge is the one the smaller square shows there.
  assert.ok(Math.abs((x + a / 2) - (300 - 10000 * (0.5 - part[0]))) < 1e-6);
  assert.ok(drawn.every(([scale]) => scale >= 400));
});

test("a picture is used again while it covers what is visible, and removed later", (t) => {
  const { detail, find, removed } = setup(t);
  const first = find(10000);
  assert.equal(find(10000), first);
  assert.equal(find(10000, 20), first); // it covers a little more than what is visible
  for (let i = 0; i < 100; i++) detail.tick();
  assert.deepEqual(removed, [first]);
});

test("a growing sprite is always fine enough, with few pictures in few textures", (t) => {
  const { detail, find, made } = setup(t);
  for (let i = 0, size = 5000; i < 60; i++) {
    detail.tick();
    assert.ok(find(size *= 1.02).scale >= size / 100 * 4 * 0.95);
  }
  assert.ok(made.length <= 12, `${made.length} pictures`);
  assert.ok(made.filter((p) => !p.old).length <= 3, "textures are used again");
});

test("a moving sprite gets only what its picture does not show yet", (t) => {
  const { detail, find, made } = setup(t);
  for (let x = 0; x < 400; x += 10) { detail.tick(); find(10000, x); }
  assert.ok(made.some((p) => p.keep || p.copy));
  assert.ok(made.filter((p) => !p.old).length <= 3, "textures are used again");
});

test("nothing is drawn where a costume has one color, and what is transparent is left out", (t) => {
  assert.equal(setup(t, { texel: () => 5 }).find(10000), null);
  assert.equal(setup(t, { texel: () => 0 }).find(10000), null);
  assert.equal(setup(t, { texel: (u) => u < 0.4 ? 5 : 0 }).find(10000), null); // the edge is not on the stage
  assert.ok(setup(t, { texel: (u) => u < 0.5 ? 5 : 0 }).find(10000));
  // Something small in the middle needs only a small texture.
  const small = setup(t, { texel: (u, v) => Math.hypot(u - 0.5, v - 0.5) < 0.002 ? 5 : 0 }).find(10000), full = setup(t).find(10000);
  assert.ok(small.width * small.height < full.width * full.height / 3);
  assert.ok(small.part[0] < 0.498 && small.part[2] > 0.502);
});

test("the pen is drawn again once, at the beginning", (t) => {
  let now = -1;
  const { detail } = setup(t, { time: () => now });
  assert.equal(detail.begins(), false);
  now = 0;
  assert.equal(detail.begins(), true);
  assert.equal(detail.begins(), false);
  assert.equal(setup(t, { stamps: false }).detail.begins(), false);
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

test("effects that move pixels get the whole costume", (t) => {
  const { find } = setup(t);
  assert.deepEqual(find(2000, 0, 0, { effects: 4, scale: 16 }).part, [0, 0, 1, 1]);
  assert.notDeepEqual(setup(t).find(10000, 0, 0, { effects: 64 }).part, [0, 0, 1, 1]);
});
