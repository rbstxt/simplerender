/**
 * Keeps enlarged SVG costumes sharp, for every engine.
 *
 * Engines draw a whole costume into one texture, whose size is limited, and enlarge that when the sprite is larger.
 * Here only the part on the stage is drawn, as fine as the video shows it, and takes the place of the whole
 * costume for that one drawing. What scripts can ask about (touching, size, outline) keeps the engine's own picture.
 */
const ENOUGH = 1.2; // an engine's own picture enlarged by less than this looks the same
// While a sprite changes its size quickly, nobody sees how fine it is, and each step would need a new picture.
// So it gets one that is less fine and lasts longer, and a full one once it is calm.
const QUICK = 0.65, STALE = 0.4; // a quick sprite's picture is this fine, and may fall behind to this, compared to a full one
const CALM = 0.005, RESTS = 8, FINE = 0.9, AHEAD = 1.15; // calm: changes by less than CALM in each of RESTS steps; its picture is replaced below FINE
const MARGIN = 0.05, QUICK_MARGIN = 0.2, QUICK_AREA = 4.2e6; // of what is visible, on each side, for when the sprite moves or shrinks
// Few sizes, so that textures can be used again: getting memory for one takes the GPU longer than drawing into it.
const SIDES = [256, 512, 1024, 1536, 2048, 2560, 3072, 4096, 6144, 8192];
const MAX_AREA = 16e6;
const ROOM = 512 * 2 ** 20; // bytes of textures to keep
const IDLE = 60, PASSED = 3; // steps without use before the latest picture of a drawing, or an older one, goes
const SPARE = 6; // textures to keep for the next pictures
const MOST = 6, MOST_AREA = 10e6; // new pictures in one step; the rest waits, drawn as before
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

const contains = (a, b) => a[0] <= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] >= b[3];
const widen = ([u0, v0, u1, v1], by) => {
  const du = (u1 - u0) * by, dv = (v1 - v0) * by;
  return [Math.max(0, u0 - du), Math.max(0, v0 - dv), Math.min(1, u1 + du), Math.min(1, v1 + dv)];
};
const union = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/** The matrix that draws only `part` of a costume where `m` draws all of it. */
export function matrixOf([a, b, c, d, x, y], [u0, v0, u1, v1]) {
  const cx = 0.5 - (u0 + u1) / 2, cy = (v0 + v1) / 2 - 0.5;
  return [a * (u1 - u0), b * (u1 - u0), c * (v1 - v0), d * (v1 - v0), x + a * cx + c * cy, y + b * cx + d * cy];
}

/** Effects that take pixels from elsewhere in the costume (fisheye, whirl, pixelate, mosaic), so they need all of it. */
const SCATTERING = 2 | 4 | 8 | 16;

/**
 * @param {object} options
 *   `stageWidth`, `stageHeight`: in stage units; `renderWidth`, `renderHeight`: of the engine's canvas, in pixels;
 *   `outWidth`, `outHeight`: the middle of it that the video shows; `fromMs`: when to begin, by `time()`;
 *   `stamps`: also draw stamps finely. Not for projects whose scripts read colors, which the pen layer is part of.
 * @returns what an engine calls with its WebGL context, `upload({ canvas, width, height, old })`, which returns a
 *   texture of the canvas's first pixels and may fill `old`, one of the same size, `release(entry)`, and `inUse()`, which lists textures that wait to be drawn
 */
export const createSvgDetail = ({ stageWidth, stageHeight, renderWidth, renderHeight, outWidth, outHeight, fromMs, stamps, time }) => (gl, { upload, release = () => {}, inUse = () => [] }) => {
  const sides = SIDES.filter((length) => length <= gl.getParameter(gl.MAX_TEXTURE_SIZE)), side = sides.at(-1);
  const seenWidth = stageWidth * Math.min(1, outWidth / renderWidth || 1), seenHeight = stageHeight * Math.min(1, outHeight / renderHeight || 1);
  const context = document.createElement("canvas").getContext("2d");
  const pictures = new Map(); // drawing -> entries, the latest last
  // Projects often hold one drawing many times, as costumes of clones that fly around together. They share pictures.
  const drawings = new Map(), known = new WeakMap(); // SVG text or data URL -> drawing; image -> drawing
  const drawingOf = (image) => {
    let drawing = known.get(image);
    if (!drawing) {
      const text = image.svgText ?? image.src;
      drawing = drawings.get(text);
      if (!drawing) drawings.set(text, drawing = {});
      known.set(image, drawing);
    }
    return drawing;
  };
  const spare = [];
  let cleared = -9, passing = false; // the step in which the pen layer was cleared last; whether that happens in every step
  let provisional = stamps; // a stamp was drawn less finely than it will be, as all are before the beginning
  let step = 0, held = 0, made = 0, area = 0;

  function draw(image, part, width, height, scale, exact) {
    // Texels of the whole costume. The part becomes a little larger, to a size that is used often.
    const [w, h] = [width * scale, height * scale];
    let [x0, y0, x1, y1] = [part[0] * w, part[1] * h, part[2] * w, part[3] * h];
    const size = (length) => exact ? Math.min(side, Math.max(1, Math.round(length))) : sides.find((s) => s >= length) ?? side;
    const { canvas } = context, across = size(x1 - x0), down = size(y1 - y0);
    if (!exact) {
      x0 = Math.floor(x0 - (across - (x1 - x0)) / 2); x1 = x0 + across;
      y0 = Math.floor(y0 - (down - (y1 - y0)) / 2); y1 = y0 + down;
    }
    // One canvas for all sizes, for the same reason. It only grows.
    if (canvas.width < across) canvas.width = across;
    if (canvas.height < down) canvas.height = down;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, across, down);
    const kx = across / (x1 - x0), ky = down / (y1 - y0);
    context.setTransform(scale * kx, 0, 0, scale * ky, -x0 * kx, -y0 * ky);
    context.drawImage(image, 0, 0);
    const old = spare.findIndex((t) => t.width === across && t.height === down);
    return {
      part: exact ? part : [x0 / w, y0 / h, x1 / w, y1 / h],
      width: across, height: down, scale, used: step, peak: 0, before: 0, waits: 0,
      texture: upload({ canvas, width: across, height: down, old: old < 0 ? null : spare.splice(old, 1)[0].texture }),
    };
  }

  function drop(drawing, entry) {
    const entries = pictures.get(drawing).filter((e) => e !== entry);
    if (entries.length) pictures.set(drawing, entries); else pictures.delete(drawing);
    held -= entry.width * entry.height * 4;
    release(entry);
    spare.push(entry);
    if (spare.length > SPARE) gl.deleteTexture(spare.shift().texture);
  }

  return {
    stamps,
    /** Whether a costume needs a finer picture. `scale`: the finest the engine has; `needed`: pixels per unit of the costume. */
    wants: (needed, scale) => needed > scale * ENOUGH && time() >= fromMs,
    /** Call when the pen layer is cleared. Stamps that go again with the next step need not be perfect at once. */
    clearPen() {
      if (cleared !== step) passing = cleared >= step - 2;
      cleared = step;
    },
    /** Engines skip pen drawings that repeat. Whether the next ones must be drawn again, as the pictures get finer. Asking resets it. */
    unfinished() {
      if (!provisional || time() < fromMs) return false;
      provisional = false;
      return true;
    },
    /** Call before every step. Removes pictures that are no longer drawn. */
    tick() {
      step++;
      made = area = 0;
      if (!held) return;
      const waiting = new Set(inUse());
      const old = [];
      for (const [drawing, entries] of pictures) for (const entry of entries) {
        if (entry.peak) {
          // For how many steps its largest use has been calm.
          if (entry.before) entry.waits = Math.abs(entry.peak / entry.before - 1) < CALM ? entry.waits + 1 : 0;
          entry.before = entry.peak;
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
     *   `matrix`: unit square to stage as [a, b, c, d, x, y]; `pixels`: per stage unit; `scale`: the finest the engine has; `effects`: bits as in scratch-render; `stamp`: for the pen layer
     * @returns {{texture: WebGLTexture, part: number[], width: number, height: number} | null}
     */
    find({ image, width, height, matrix, pixels, scale, effects, stamp }) {
      if (!image?.naturalWidth || !(width > 0 && height > 0)) return null;
      const needed = Math.max(Math.hypot(matrix[0], matrix[1]) / width, Math.hypot(matrix[2], matrix[3]) / height) * pixels;
      if (!this.wants(needed, scale) || !Number.isFinite(needed)) return null;
      const visible = visiblePart(matrix, seenWidth, seenHeight);
      if (!visible) return null;
      const whole = (effects & SCATTERING) !== 0;
      const part = whole ? [0, 0, 1, 1] : visible;

      const drawing = drawingOf(image), entries = pictures.get(drawing) ?? [];
      const use = (entry) => {
        entry.used = step;
        entry.peak = Math.max(entry.peak, needed);
        if (stamp && entry.scale < needed * FINE && !entry.limited) provisional = true;
        return entry;
      };
      let best = null;
      for (const e of entries) {
        if ((whole && !e.exact) || !contains(e.part, part)) continue;
        if (e.scale > needed * 2.2 || (e.scale < needed * STALE && !(whole && e.limited))) continue;
        // The smallest that is fine enough, or else the finest.
        const enough = needed * FINE;
        if (!best || (best.scale < enough ? e.scale >= best.scale : e.scale >= enough && e.scale <= best.scale)) best = e;
      }
      const settled = best && best.waits >= RESTS && best.scale < needed * FINE && !best.limited;
      const full = made >= MOST || area >= MOST_AREA;
      if (best && (!settled || full)) return use(best);
      if (full) {
        provisional ||= Boolean(stamp);
        return null;
      }

      const last = entries.findLast((e) => e.used >= step - 2);
      // A stamp that stays has no second chance, so it gets a full one.
      const quick = !(stamp && (!passing || cleared < step - 1)) && !(last?.waits >= RESTS);
      let want = whole ? part : widen(part, quick ? QUICK_MARGIN : MARGIN);
      let goal = needed * (quick ? QUICK : last && last.scale < needed ? AHEAD : 1);
      if (settled) goal = Math.max(needed * 1.03, best.before);
      // Sprites that show one drawing in several places share a picture instead of each making their own.
      const other = !whole && entries.findLast((e) => e.used === step && !e.exact && e.scale >= goal * FINE);
      if (other) {
        const both = union(other.part, want), size = Math.max(goal, other.scale);
        if ((both[2] - both[0]) * (both[3] - both[1]) * width * height * size * size < MOST_AREA) [want, goal] = [both, size];
      }
      // A picture of everything never has to be made again when the sprite moves.
      if ((want[2] - want[0]) * (want[3] - want[1]) > 0.6) want = [0, 0, 1, 1];
      const w = (want[2] - want[0]) * width * goal, h = (want[3] - want[1]) * height * goal;
      const fine = goal * Math.min(1, side / w, side / h, Math.sqrt(MAX_AREA / (w * h)), quick ? Math.max(STALE * 1.2 / QUICK, Math.sqrt(QUICK_AREA / (w * h))) : 1);
      if (fine <= scale * ENOUGH) return null;
      const entry = draw(image, want, width, height, fine, whole);
      entry.exact = whole;
      entry.limited = !quick && fine < goal;
      [entry.before, entry.waits] = last ? [last.before, last.waits] : [0, RESTS - 3]; // a new one that is calm soon gets a full one
      pictures.set(drawing, [...entries, entry]);
      made++;
      area += entry.width * entry.height;
      held += entry.width * entry.height * 4;
      return use(entry);
    },
  };
};

/** Puts the first pixels of a canvas into a texture, `old` if there is one of the same size. */
export function uploadTexture(gl, { canvas, width, height, old }) {
  const texture = old ?? gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  if (!old) {
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE);
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
  }
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  return texture;
}

/** Connects it to TurboWarp's renderer (scratch-render). Returns what to call before every step. */
export function sharpenTurboWarp(renderer, svgDetail) {
  const { gl } = renderer;
  const detail = svgDetail(gl, { upload: (picture) => uploadTexture(gl, picture) });
  const { _drawThese: drawThese } = renderer;
  let stamp = false, shown = false; // scripts that look at colors draw with the same function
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
        pixels, effects: drawable.enabledEffects, stamp,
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
  const { penClear } = renderer;
  renderer.penClear = function (...args) { detail.clearPen(); return penClear.apply(this, args); };
  for (const method of detail.stamps ? ["draw", "penStamp"] : ["draw"]) {
    const original = renderer[method];
    renderer[method] = function (...args) {
      shown = true;
      stamp = method === "penStamp";
      try { return original.apply(this, args); } finally { shown = false; }
    };
  }
  return () => detail.tick();
}
