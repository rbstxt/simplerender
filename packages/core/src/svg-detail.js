/**
 * Keeps enlarged SVG costumes sharp, for every engine.
 *
 * Engines draw a whole costume into one texture, whose size is limited, and enlarge that when the sprite is larger.
 * Here only the part on the stage is drawn, as fine as the video shows it, and takes the place of the whole
 * costume for that one drawing. What scripts can ask about (touching, size, outline) keeps the engine's own picture.
 */
const MARGIN = 0.1; // of what is visible, so a moving sprite can use its picture for a while
const MAX_SIDE = 8192;
const MAX_AREA = 40e6;
const ROOM = 512 * 2 ** 20; // bytes of textures to keep
const IDLE = 60; // steps
const MOST = 48, MOST_AREA = 200e6; // new pictures in one step; the rest is drawn as without this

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
const widen = ([u0, v0, u1, v1]) => {
  const du = (u1 - u0) * MARGIN, dv = (v1 - v0) * MARGIN;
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
 * @param {{stageWidth: number, stageHeight: number, fromMs: number, stamps: boolean, time: () => number}} options
 *   `stamps`: also draw stamps finely. Not for projects whose scripts read colors, which the pen layer is part of.
 * @returns what an engine calls with its WebGL context, `upload(canvas)`, `remove(entry)`, and `inUse()`, which lists textures that wait to be drawn
 */
export const createSvgDetail = ({ stageWidth, stageHeight, fromMs, stamps, time }) => (gl, { upload, remove, inUse = () => [] }) => {
  const side = Math.min(MAX_SIDE, gl.getParameter(gl.MAX_TEXTURE_SIZE));
  const context = document.createElement("canvas").getContext("2d");
  const pictures = new Map(); // image -> entries
  let step = 0, held = 0, made = 0, area = 0;

  /** The largest scale up to `scale` at which the part fits into a texture. */
  const fit = (part, width, height, scale) => {
    const w = (part[2] - part[0]) * width * scale, h = (part[3] - part[1]) * height * scale;
    return scale * Math.min(1, side / w, side / h, Math.sqrt(MAX_AREA / (w * h)));
  };

  function draw(image, part, width, height, scale) {
    const x0 = part[0] && Math.floor(part[0] * width * scale), y0 = part[1] && Math.floor(part[1] * height * scale);
    const x1 = part[2] === 1 ? width * scale : Math.min(width * scale, Math.ceil(part[2] * width * scale));
    const y1 = part[3] === 1 ? height * scale : Math.min(height * scale, Math.ceil(part[3] * height * scale));
    const { canvas } = context;
    canvas.width = Math.min(side, Math.max(1, Math.round(x1 - x0)));
    canvas.height = Math.min(side, Math.max(1, Math.round(y1 - y0)));
    const kx = canvas.width / (x1 - x0), ky = canvas.height / (y1 - y0);
    context.setTransform(scale * kx, 0, 0, scale * ky, -x0 * kx, -y0 * ky);
    context.drawImage(image, 0, 0);
    return {
      part: [x0 / width / scale, y0 / height / scale,
        part[2] === 1 ? 1 : x1 / width / scale, part[3] === 1 ? 1 : y1 / height / scale],
      width: canvas.width, height: canvas.height, texture: upload(canvas), used: step,
    };
  }

  return {
    stamps,
    /** Call before every step. Removes pictures that are no longer drawn. */
    tick() {
      step++;
      made = area = 0;
      if (!held) return;
      const waiting = new Set(inUse());
      const old = [];
      for (const [image, entries] of pictures) for (const entry of entries) {
        if (waiting.has(entry.texture)) entry.used = step;
        else if (entry.used < step - 1) old.push([image, entry]);
      }
      old.sort((a, b) => a[1].used - b[1].used);
      for (const [image, entry] of old) {
        if (held <= ROOM && !entry.replaced && entry.used > step - IDLE) continue;
        const entries = pictures.get(image).filter((e) => e !== entry);
        if (entries.length) pictures.set(image, entries); else pictures.delete(image);
        held -= entry.width * entry.height * 4;
        remove(entry);
      }
    },
    /**
     * A finer picture for a costume about to be drawn, or null when the engine's own is fine enough.
     * @param {{image: HTMLImageElement, width: number, height: number, matrix: number[], pixels: number, scale: number, effects: number}} costume
     *   `matrix`: unit square to stage as [a, b, c, d, x, y]; `pixels`: per stage unit; `scale`: the finest the engine has; `effects`: bits as in scratch-render
     * @returns {{texture: WebGLTexture, part: number[], width: number, height: number} | null}
     */
    find({ image, width, height, matrix, pixels, scale, effects }) {
      if (time() < fromMs || !image?.naturalWidth || !(width > 0 && height > 0)) return null;
      const needed = Math.max(Math.hypot(matrix[0], matrix[1]) / width, Math.hypot(matrix[2], matrix[3]) / height) * pixels;
      if (!(needed > scale) || !Number.isFinite(needed)) return null;
      const visible = visiblePart(matrix, stageWidth, stageHeight);
      if (!visible) return null;
      const whole = effects & SCATTERING;
      const part = whole ? [0, 0, 1, 1] : visible;

      const entries = pictures.get(image) ?? [];
      const known = entries.find((e) => !e.replaced && e.level >= needed * 0.999 && e.level <= needed * 2.01 && !(e.poor && !whole) && contains(e.part, part));
      if (known) {
        known.used = step;
        return known;
      }
      if (made >= MOST || area >= MOST_AREA) return null;

      const level = 2 ** (Math.ceil(Math.log2(needed) * 2 - 1e-6) / 2);
      let want = whole ? part : widen(part), fine = fit(want, width, height, level);
      // Many stamps of one costume share a picture instead of each making their own.
      const near = whole ? null : entries.findLast((e) => e.level === level && !e.poor && e.used >= step - 1);
      if (near) {
        const both = union(near.part, want), scaled = fit(both, width, height, level);
        if (scaled >= needed * 0.7) {
          want = both; fine = scaled;
          near.replaced = true;
        }
      }
      if (fine <= scale * 1.2) return null;
      const entry = draw(image, want, width, height, fine);
      entry.level = level;
      entry.poor = whole !== 0 && fine < needed * 0.7; // good enough only for drawings that need the whole costume
      pictures.set(image, [...entries, entry]);
      made++;
      area += entry.width * entry.height;
      held += entry.width * entry.height * 4;
      return entry;
    },
  };
};

/** Uploads a canvas for a renderer that binds its textures again for every drawing. */
export function uploadTexture(gl, canvas) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE);
  for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  return texture;
}

/** Connects it to TurboWarp's renderer (scratch-render). Returns what to call before every step. */
export function sharpenTurboWarp(renderer, svgDetail) {
  const { gl } = renderer;
  const detail = svgDetail(gl, { upload: (canvas) => uploadTexture(gl, canvas), remove: ({ texture }) => gl.deleteTexture(texture) });
  const { _drawThese: drawThese } = renderer;
  let shown = false; // scripts that look at colors draw with the same function
  renderer._drawThese = function (ids, mode, projection, options = {}) {
    const changed = [];
    if (shown) for (const id of ids) {
      const drawable = this._allDrawables[id], skin = drawable?.skin;
      if (!skin?._svgImageLoaded || (!drawable.getVisible() && !options.ignoreVisibility)) continue;
      const uniforms = drawable.getUniforms(), m = uniforms.u_modelMatrix;
      if (uniforms.u_ghost === 0) continue;
      const matrix = [m[0], m[1], m[4], m[5], m[12], m[13]];
      const entry = detail.find({
        image: skin._svgImage, width: skin.size[0], height: skin.size[1], matrix, scale: skin._maxTextureScale,
        pixels: options.framebufferWidth / this._nativeSize[0], effects: drawable.enabledEffects,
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
