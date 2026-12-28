/**
 * Keeps enlarged SVG costumes sharp, for every engine.
 *
 * Engines draw a whole costume into one texture, whose size is limited, and enlarge that when the sprite is larger.
 * Here only the part on the stage is drawn, as fine as the video shows it, and takes the place of the whole
 * costume for that one drawing. What scripts can ask about (touching, size, outline) keeps the engine's own picture.
 */
const ENOUGH = 1.2; // an engine's own picture enlarged by less than this looks the same
const FINE = 0.95; // a picture is replaced when it is less fine than this part of what is needed
// A picture is made for the steps to come: finer when the sprite grows, wider when it shrinks. The faster it changes,
// the more, up to MOST, but only as far as its texture has room anyway.
const SOON = 40, MOST = 1.6, NEW = 1.2; // NEW: when its speed is not known yet
const MARGIN = 0.05; // of what is visible, on each side, for when the sprite moves
// Memory for a new texture takes far longer to get than to fill, above all when little is left. So there are few sizes,
// and textures are used again right away. The largest fits all of the video at any angle, with ROOMY space around;
// the others are these parts of it. LOOSE: how much larger than needed one that is used again may be.
const ROOMY = 1.25, SIZES = [1 / 8, 1 / 4, 1 / 2, 1], LOOSE = 4, LARGEST = 8192;
const CANVAS = 2048;
const MAX_AREA = 40e6; // of one picture
const ROOM = 512 * 2 ** 20, SPARE = 128 * 2 ** 20; // bytes of textures to keep, and of them for the next pictures at least
const IDLE = 60, PASSED = 2; // steps without use before the latest picture of a drawing, or an older one, goes
/** The part of a costume that lies on the stage, as [left, top, right, bottom] from 0 to 1, or null when none does. */
function visiblePart([a, b, c, d, x, y], width, height) {
  const det = a * d - b * c;
  if (!det || !Number.isFinite(det)) return null;
  const part = [Infinity, Infinity, -Infinity, -Infinity];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const dx = sx * width / 2 - x, dy = sy * height / 2 - y;
    // The square runs from -0.5 to 0.5, and its left edge shows the right edge of the costume.
    const u = 0.5 - (d * dx - c * dy) / det, v = 0.5 + (a * dy - b * dx) / det;
    part[0] = Math.min(part[0], u); part[1] = Math.min(part[1], v);
    part[2] = Math.max(part[2], u); part[3] = Math.max(part[3], v);
  }
  if (part[2] <= 0 || part[3] <= 0 || part[0] >= 1 || part[1] >= 1) return null;
  return part.map((p) => Math.min(1, Math.max(0, p)));
}

/** `a` without `b`, as [x, y, width, height]. */
function without(a, b) {
  const [l, t, r, d] = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  if (l >= r || t >= d) return [[a[0], a[1], a[2] - a[0], a[3] - a[1]]];
  return [[a[0], a[1], a[2] - a[0], t - a[1]], [a[0], d, a[2] - a[0], a[3] - d], [a[0], t, l - a[0], d - t], [r, t, a[2] - r, d - t]]
    .filter(([, , w, h]) => w && h);
}
const sizeOf = (rects) => rects.reduce((sum, [, , w, h]) => sum + w * h, 0);
const contains = (a, b) => a[0] <= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] >= b[3];
const widen = ([u0, v0, u1, v1], by) => {
  const du = (u1 - u0) * by, dv = (v1 - v0) * by;
  return [Math.max(0, u0 - du), Math.max(0, v0 - dv), Math.min(1, u1 + du), Math.min(1, v1 + dv)];
};
const partOf = ([x0, y0, x1, y1], width, height, scale) => [x0 / width / scale, y0 / height / scale, x1 / width / scale, y1 / height / scale];
const union = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/** The matrix that draws only `part` of a costume where `m` draws all of it. */
export function matrixOf([a, b, c, d, x, y], [u0, v0, u1, v1]) {
  const cx = 0.5 - (u0 + u1) / 2, cy = (v0 + v1) / 2 - 0.5;
  return [a * (u1 - u0), b * (u1 - u0), c * (v1 - v0), d * (v1 - v0), x + a * cx + c * cy, y + b * cx + d * cy];
}

const MAP = 512;
/**
 * Where a costume has nothing to draw finely, from a small picture of it. Even a hairline shows there as another shade.
 * @returns what shrinks a part to what is not transparent in it, or returns null when all of it has one color
 */
function mapOf(image, width, height) {
  const scale = MAP / Math.max(width, height), [w, h] = [width, height].map((length) => Math.max(1, Math.round(length * scale)));
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.setTransform(w / width, 0, 0, h / height, 0, 0);
  context.drawImage(image, 0, 0);
  const texels = new Uint32Array(context.getImageData(0, 0, w, h).data.buffer);
  // How many texels above and to the left are not transparent, and how many differ from the next ones.
  const row = w + 1, filled = new Uint32Array(row * (h + 1)), edges = new Uint32Array(row * (h + 1));
  for (let y = 0, i = 0; y < h; y++) for (let x = 0, a = 0, b = 0; x < w; x++, i++) {
    const texel = texels[i], at = (y + 1) * row + x + 1;
    filled[at] = filled[at - row] + (a += texel ? 1 : 0);
    edges[at] = edges[at - row] + (b += (x + 1 < w && texels[i + 1] !== texel) || (y + 1 < h && texels[i + w] !== texel) ? 1 : 0);
  }
  const count = (sums, x0, y0, x1, y1) => sums[y1 * row + x1] - sums[y0 * row + x1] - sums[y1 * row + x0] + sums[y0 * row + x0];
  return ([u0, v0, u1, v1]) => {
    // One more texel on each side, which interpolation mixes in.
    let [x0, y0, x1, y1] = [Math.max(0, Math.floor(u0 * w) - 1), Math.max(0, Math.floor(v0 * h) - 1), Math.min(w, Math.ceil(u1 * w) + 1), Math.min(h, Math.ceil(v1 * h) + 1)];
    if (!count(edges, x0, y0, x1, y1) || !count(filled, x0, y0, x1, y1)) return null;
    while (!count(filled, x0, y0, x0 + 1, y1)) x0++;
    while (!count(filled, x1 - 1, y0, x1, y1)) x1--;
    while (!count(filled, x0, y0, x1, y0 + 1)) y0++;
    while (!count(filled, x0, y1 - 1, x1, y1)) y1--;
    return [Math.max(u0, (x0 - 1) / w), Math.max(v0, (y0 - 1) / h), Math.min(u1, (x1 + 1) / w), Math.min(v1, (y1 + 1) / h)];
  };
}

/** Effects that take pixels from elsewhere in the costume (fisheye, whirl, pixelate, mosaic), so they need all of it. */
const SCATTERING = 2 | 4 | 8 | 16;

/**
 * @param {object} options
 *   `stageWidth`, `stageHeight`: in stage units; `renderWidth`, `renderHeight`: of the engine's canvas, in pixels;
 *   `outWidth`, `outHeight`: the middle of it that the video shows; `fromMs()`: when to begin, by `time()`;
 *   `stamps`: also draw stamps finely. Not for projects whose scripts read colors, which the pen layer is part of.
 * @returns what an engine calls with its WebGL context, `upload(picture)`, which returns a texture as
 *   `uploadTexture` does, `release(entry)`, and `inUse()`, which lists textures that wait to be drawn
 */
export const createSvgDetail = ({ stageWidth, stageHeight, renderWidth, renderHeight, outWidth, outHeight, fromMs, stamps, time }) => (gl, { upload, release = () => {}, inUse = () => [] }) => {
  const side = Math.min(LARGEST, gl.getParameter(gl.MAX_TEXTURE_SIZE));
  const screen = Math.hypot(Math.min(outWidth || renderWidth, renderWidth), Math.min(outHeight || renderHeight, renderHeight)) * ROOMY;
  const sizes = SIZES.map((part) => Math.min(side, Math.ceil(screen * part / 64) * 64));
  const sizeFor = (length) => sizes.find((size) => size >= length) ?? side;
  const seenWidth = stageWidth * Math.min(1, outWidth / renderWidth || 1), seenHeight = stageHeight * Math.min(1, outHeight / renderHeight || 1);
  // Small ones, taking turns: the GPU copies all of a canvas that is drawn on again right after its use.
  const contexts = Array.from({ length: 4 }, () => {
    const context = document.createElement("canvas").getContext("2d");
    context.canvas.width = context.canvas.height = Math.min(CANVAS, side);
    return context;
  });
  let turn = 0;
  const pictures = new Map(); // drawing -> entries, the latest last
  // Projects often hold one drawing many times, as costumes of clones that fly around together. They share pictures.
  const drawings = new Map(), known = new WeakMap(); // SVG text or data URL -> drawing; image -> drawing
  const drawingOf = (image) => {
    let drawing = known.get(image);
    if (!drawing) {
      const text = image.svgText ?? image.src;
      drawing = drawings.get(text);
      if (!drawing) drawings.set(text, drawing = { step: 0, now: [], before: [] });
      known.set(image, drawing);
    }
    return drawing;
  };
  const spare = [];
  let begun = !stamps; // what was stamped before the beginning has to be stamped again
  let step = 0, held = 0;

  /** Draws `rects` of a costume, in its texels, for a texture that begins at x0, y0. Calls `put(canvas, x, y, w, h)` for each piece. */
  const paint = (image, rects, x0, y0, scaleX, scaleY = scaleX) => (put) => {
    for (const [left, top, across, down] of rects) for (let y = 0; y < down; y += CANVAS) for (let x = 0; x < across; x += CANVAS) {
      const w = Math.min(CANVAS, across - x), h = Math.min(CANVAS, down - y);
      const context = contexts[turn = (turn + 1) % contexts.length];
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, w, h);
      context.save();
      context.beginPath();
      context.rect(0, 0, w, h);
      context.clip();
      context.setTransform(scaleX, 0, 0, scaleY, -left - x, -top - y);
      context.drawImage(image, 0, 0);
      context.restore();
      put(context.canvas, left + x - x0, top + y - y0, w, h);
    }
  };

  /** A picture of a whole costume, for effects that move its pixels. */
  function drawWhole(image, width, height, scale) {
    const [w, h] = [width * scale, height * scale].map((length) => Math.min(side, Math.max(1, Math.round(length))));
    const all = [0, 0, 1, 1];
    return { exact: true, part: all, drawn: all, width: w, height: h, scale, texture: upload({ width: w, height: h, paint: paint(image, [[0, 0, w, h]], 0, 0, w / width, h / height) }) };
  }

  /** A picture of the texels `area`, in a texture with some room around. `like`: one of the same scale, to copy from. */
  function drawPart(image, area, width, height, scale, like) {
    const { width: w, height: h, texture: old } = take(area[2] - area[0], area[3] - area[1]);
    const x0 = Math.floor((area[0] + area[2] - w) / 2), y0 = Math.floor((area[1] + area[3] - h) / 2);
    let copy = null, rects = [[area[0], area[1], area[2] - area[0], area[3] - area[1]]];
    if (like) {
      const [l, t] = [Math.max(area[0], like.area[0]), Math.max(area[1], like.area[1])];
      const size = [Math.min(area[2], like.area[2]) - l, Math.min(area[3], like.area[3]) - t];
      if (size[0] > 0 && size[1] > 0) {
        copy = { texture: like.texture, from: [l - like.x0, t - like.y0], to: [l - x0, t - y0], size };
        rects = without(area, like.area);
      }
    }
    return {
      part: [x0 / (width * scale), y0 / (height * scale), (x0 + w) / (width * scale), (y0 + h) / (height * scale)],
      width: w, height: h, scale, x0, y0, area, drawn: partOf(area, width, height, scale),
      texture: upload({ width: w, height: h, copy, old, paint: paint(image, rects, x0, y0, scale) }),
    };
  }

  const fits = (entry, area) => area[0] >= entry.x0 && area[1] >= entry.y0 && area[2] <= entry.x0 + entry.width && area[3] <= entry.y0 + entry.height;
  /** Draws what a picture does not show yet, if its texture has room for it. What is there already stays as it is. */
  function extend(entry, image, area, width, height) {
    const all = union(entry.area, area);
    upload({ width: entry.width, height: entry.height, old: entry.texture, keep: true, paint: paint(image, without(all, entry.area), entry.x0, entry.y0, entry.scale) });
    entry.area = all;
    entry.drawn = partOf(all, width, height, entry.scale);
  }

  /** The smallest free texture for a picture of this size, or else the size of a new one. */
  function take(width, height) {
    const size = { width: sizeFor(width), height: sizeFor(height) };
    let best = null;
    for (const t of spare) if (t.width >= width && t.height >= height && t.width * t.height <= size.width * size.height * LOOSE && !(t.width * t.height >= best?.width * best?.height)) best = t;
    if (best) spare.splice(spare.indexOf(best), 1);
    return best ?? size;
  }

  /** Whether nothing is likely to draw with a picture again, as the sprites that did in the last step have had their turn. */
  const isOver = ({ now, before }, entry) => entry.used < step && before.indexOf(entry, now.length + 1) < 0 && !inUse().includes(entry.texture);

  function drop(drawing, entry) {
    const entries = pictures.get(drawing).filter((e) => e !== entry);
    if (entries.length) pictures.set(drawing, entries); else pictures.delete(drawing);
    held -= entry.width * entry.height * 4;
    release(entry);
    spare.push({ texture: entry.texture, width: entry.width, height: entry.height });
    while (spare.reduce((sum, t) => sum + t.width * t.height * 4, 0) > Math.max(SPARE, ROOM - held)) gl.deleteTexture(spare.shift().texture);
  }

  return {
    stamps,
    /** Whether a costume needs a finer picture. `scale`: the finest the engine has; `needed`: pixels per unit of the costume. */
    wants: (needed, scale) => needed > scale * ENOUGH && time() >= fromMs(),
    /** Engines skip pen drawings that repeat. Whether the next ones must be drawn again: once, at the beginning. */
    begins() {
      if (begun || time() < fromMs()) return false;
      return begun = true;
    },
    /** Call before every step. Removes pictures that are no longer drawn. */
    tick() {
      step++;
      if (!held) return;
      const waiting = new Set(inUse());
      const old = [];
      for (const [drawing, entries] of pictures) for (const entry of entries) {
        if (entry.peak) {
          entry.before = entry.peak; // its largest use in the last step
          entry.peak = 0;
        }
        if (waiting.has(entry.texture)) entry.used = step;
        else if (entry.used < step - (entry === entries.at(-1) ? IDLE : PASSED)) drop(drawing, entry);
        else if (entry.used < step - 1) old.push([drawing, entry]);
      }
      if (held <= ROOM) return;
      for (const [drawing, entry] of old.sort((a, b) => a[1].used - b[1].used)) {
        if (held <= ROOM) break;
        drop(drawing, entry);
      }
    },
    /**
     * A finer picture for a costume about to be drawn, or null when the engine's own is fine enough.
     * @param {{image: HTMLImageElement, width: number, height: number, matrix: number[], pixels: number, scale: number, effects: number}} costume
     *   `image`: its `svgText`, or else its address, tells which images show the same drawing;
     *   `matrix`: unit square to stage as [a, b, c, d, x, y]; `pixels`: per stage unit; `scale`: the finest the engine has; `effects`: bits as in scratch-render
     * @returns {{texture: WebGLTexture, part: number[], width: number, height: number} | null}
     */
    find({ image, width, height, matrix, pixels, scale, effects }) {
      if (!image?.naturalWidth || !(width > 0 && height > 0)) return null;
      const needed = Math.max(Math.hypot(matrix[0], matrix[1]) / width, Math.hypot(matrix[2], matrix[3]) / height) * pixels;
      if (!this.wants(needed, scale) || !Number.isFinite(needed)) return null;
      const visible = visiblePart(matrix, seenWidth, seenHeight);
      if (!visible) return null;
      const whole = (effects & SCATTERING) !== 0;
      const drawing = drawingOf(image);
      if (!whole && drawing.shrink === undefined) drawing.shrink = mapOf(image, width, height);
      const part = whole ? [0, 0, 1, 1] : drawing.shrink(visible);
      if (!part) return null;

      let entries = pictures.get(drawing) ?? [];
      if (drawing.step !== step) Object.assign(drawing, { step, now: [], before: drawing.step === step - 1 ? drawing.now : [] });
      const use = (entry) => {
        drawing.now.push(entry);
        entry.used = step;
        entry.peak = Math.max(entry.peak, needed);
        return entry;
      };
      // The smallest that is fine enough. Much finer ones would flicker.
      let best = null;
      for (const e of entries) {
        if ((whole && !e.exact) || !contains(e.drawn, part) || e.scale > needed * 2.2 || (e.scale < needed * FINE && !e.limited)) continue;
        if (!best || e.scale <= best.scale) best = e;
      }
      if (best) return use(best);

      const last = entries.findLast((e) => e.used >= step - 2 && e.before);
      const speed = last ? needed / last.before : 1;
      const lengths = ([u0, v0, u1, v1], scale) => [(u1 - u0) * width * scale, (v1 - v0) * height * scale];
      let want = whole ? part : widen(part, MARGIN), goal = needed;
      const base = lengths(want, needed), room = base.map(sizeFor);
      const ahead = Math.max(1, Math.min(MOST, last ? Math.max(speed, 1 / speed) ** SOON : NEW, ...base.map((length, i) => room[i] / (length + 2))));
      if (speed < 1) want = widen(want, (ahead - 1) / 2); else goal *= ahead;
      // Sprites that show one drawing in several places share a picture instead of each making their own.
      const other = !whole && entries.findLast((e) => e.used === step && !e.exact);
      if (other) {
        const both = union(other.drawn, want), size = Math.max(goal, other.peak);
        if (lengths(both, size).every((length) => length < sizes.at(-1))) [want, goal] = [both, size];
      }
      // A picture of everything never has to be made again when the sprite moves.
      if (lengths([0, 0, 1, 1], goal).every((length, i) => length <= room[i])) want = [0, 0, 1, 1];
      const [w, h] = lengths(want, goal);
      const fine = goal * Math.min(1, side / w, side / h, Math.sqrt(MAX_AREA / (w * h)));
      if (fine <= scale * ENOUGH) return null;
      const texels = (scale) => {
        const area = [want[0] * width, want[1] * height, want[2] * width, want[3] * height].map((v, i) => (i < 2 ? Math.floor : Math.ceil)(v * scale));
        return [area[0], area[1], Math.min(area[2], area[0] + side), Math.min(area[3], area[1] + side)];
      };
      let entry = null;
      if (!whole) {
        // Often most of it is in an older picture already, and only the edges are new.
        // Getting a new texture takes about half as long as drawing all of it.
        let like = null, least = (want[2] - want[0]) * (want[3] - want[1]) * width * height * fine * fine * 1.5;
        for (const e of entries) {
          if (e.exact || e.scale < needed * FINE || e.scale > needed * 2.2) continue;
          const area = texels(e.scale), room = fits(e, area), all = room ? union(e.area, area) : area;
          const cost = sizeOf(without(all, e.area)) + (room ? 0 : sizeOf([[0, 0, area[2] - area[0], area[3] - area[1]]]) * 0.5);
          if (cost < least) { least = cost; like = e; }
        }
        if (like && fits(like, texels(like.scale))) {
          extend(like, image, texels(like.scale), width, height);
          return use(like);
        }
        for (const e of entries) if (e !== like && isOver(drawing, e)) drop(drawing, e);
        const scale = like?.scale ?? fine;
        entry = drawPart(image, texels(scale), width, height, scale, like);
        if (like && isOver(drawing, like)) drop(drawing, like);
        entries = pictures.get(drawing) ?? [];
      } else entry = drawWhole(image, width, height, fine);
      entry.limited = entry.scale < needed * FINE;
      entry.peak = 0;
      entry.before = last?.before ?? 0;
      pictures.set(drawing, [...entries, entry]);
      held += entry.width * entry.height * 4;
      return use(entry);
    },
  };
};

function withTexture(gl, target, binding, texture, work) {
  const bound = gl.getParameter(binding), frame = gl.createFramebuffer();
  gl.bindFramebuffer(target, frame);
  gl.framebufferTexture2D(target, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  work();
  gl.bindFramebuffer(target, bound);
  gl.deleteFramebuffer(frame);
}

/** Has the pieces of a picture painted into a texture, `old` if there is one of this size, and `copy`s the rest from another one. `keep`: what `old` shows stays. */
export function uploadTexture(gl, { width, height, paint, copy, old, keep }) {
  const texture = old ?? gl.createTexture();
  if (old && !keep) withTexture(gl, gl.DRAW_FRAMEBUFFER, gl.DRAW_FRAMEBUFFER_BINDING, old, () => gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]));
  gl.bindTexture(gl.TEXTURE_2D, texture);
  if (!old) {
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE);
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
  }
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  paint((canvas, x, y, w, h) => gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, canvas));
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  if (copy) {
    withTexture(gl, gl.READ_FRAMEBUFFER, gl.READ_FRAMEBUFFER_BINDING, copy.texture, () => gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, ...copy.to, ...copy.from, ...copy.size));
  }
  return texture;
}

/** Connects it to TurboWarp's renderer (scratch-render). Returns what to call before every step. */
export function sharpenTurboWarp(renderer, svgDetail) {
  const { gl } = renderer;
  const detail = svgDetail(gl, { upload: (picture) => uploadTexture(gl, picture) });
  const { _drawThese: drawThese } = renderer;
  let shown = false; // scripts that look at colors draw with the same function
  renderer._drawThese = function (ids, mode, projection, options = {}) {
    const changed = [];
    if (shown) for (const id of ids) {
      const drawable = this._allDrawables[id], skin = drawable?.skin;
      if (!skin?._svgImageLoaded || (!drawable.getVisible() && !options.ignoreVisibility)) continue;
      const pixels = options.framebufferWidth / this._nativeSize[0], [across, down] = drawable.scale;
      if (!detail.wants(Math.max(Math.abs(across), Math.abs(down)) / 100 * pixels, skin._maxTextureScale)) continue;
      const uniforms = drawable.getUniforms(), m = uniforms.u_modelMatrix;
      if (uniforms.u_ghost === 0) continue;
      const matrix = [m[0], m[1], m[4], m[5], m[12], m[13]];
      const entry = detail.find({
        image: skin._svgImage, width: skin.size[0], height: skin.size[1], matrix, scale: skin._maxTextureScale,
        pixels, effects: drawable.enabledEffects,
      });
      if (!entry) continue;
      const [a, b, c, d, x, y] = matrixOf(matrix, entry.part);
      const model = Float32Array.from(m);
      model.set([a, b], 0); model.set([c, d], 4); model.set([x, y], 12);
      // Given last to the shader, after the skin's own texture.
      drawable.getUniforms = () => ({ ...uniforms, u_modelMatrix: model, u_skin: entry.texture });
      changed.push(drawable);
    }
    try {
      return drawThese.call(this, ids, mode, projection, options);
    } finally {
      for (const drawable of changed) delete drawable.getUniforms;
    }
  };
  for (const method of detail.stamps ? ["draw", "penStamp"] : ["draw"]) {
    const original = renderer[method];
    renderer[method] = function (...args) {
      shown = true;
      try { return original.apply(this, args); } finally { shown = false; }
    };
  }
  return () => detail.tick();
}
