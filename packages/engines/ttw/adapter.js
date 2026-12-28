// SPDX-License-Identifier: GPL-3.0-only
import {Player} from "./web/player.js";
import {unzip} from "./web/sb3.js";
import {readState, unsupported} from "./web/host.js";

// TurboTurboWarp does not find a costume, backdrop or sound called "true" or "false" by a boolean: it takes
// false for number 0, the last costume. Projects use such names to lift the size limit. Make it text first.
const BOOLEAN = /^(operator_(gt|lt|equals|and|or|not|contains)|sensing_(touching\w+|coloristouchingcolor|keypressed|mousedown|online)|data_listcontainsitem|argument_reporter_boolean)$/;
function nameByText(blocks) {
  for (const [id, block] of Object.entries(blocks)) {
    for (const key of ["COSTUME", "BACKDROP", "SOUND_MENU"]) {
      const input = block.inputs?.[key], value = input?.[1];
      if (typeof value !== "string" || !BOOLEAN.test(blocks[value]?.opcode)) continue;
      const text = `${id}:${key}:text`;
      blocks[text] = {opcode: "operator_join", next: null, parent: id, fields: {}, shadow: false, topLevel: false,
        inputs: {STRING1: [1, [10, ""]], STRING2: [2, value]}};
      blocks[value].parent = text;
      input[1] = text;
    }
  }
}

// A stamp is drawn through a viewport as large as its costume. GPUs cap that size, and a capped one shrinks
// the picture, so lines that belong far outside the stage show up in it. Draw only the part on the stage.
function limitStamps(renderer) {
  const {each} = renderer, LEFT = 20, SIZE = 24; // web/render.js: STAMP numbers each, bounds from the 20th
  const limit = Math.min(...renderer.gl.getParameter(renderer.gl.MAX_VIEWPORT_DIMS));
  renderer.each = function (f, i, n, tex, up) {
    const k = this.penK, edges = [-this.W / 2, this.W / 2, -this.H / 2, this.H / 2];
    let copy = null;
    for (let c = 0; c < n; c++) {
      const j = i + c * SIZE + LEFT;
      if (Math.max(f[j + 1] - f[j], f[j + 3] - f[j + 2]) * k < limit - 2) continue;
      copy ||= f.slice(i, i + n * SIZE); // the engine compares its own list with the next frame's
      const at = c * SIZE + LEFT;
      copy[at] = Math.max(f[j], edges[0]); copy[at + 1] = Math.min(f[j + 1], edges[1]);
      copy[at + 2] = Math.max(f[j + 2], edges[2]); copy[at + 3] = Math.min(f[j + 3], edges[3]);
    }
    return copy ? each.call(this, copy, 0, n, tex, up) : each.call(this, f, i, n, tex, up);
  };
}

// Draws the visible part of an enlarged SVG costume finely. The finer picture is given to the renderer as one more costume.
function sharpen(renderer, forgetPen, {svgDetail, matrixOf, uploadTexture}) {
  const ITEM = 20, STAMP = 24, SPARE = 31; // web/render.js: kind, costume, effects, nearest, matrix from the 4th, ghost the 16th, size the 19th
  const {gl} = renderer, free = [];
  const detail = svgDetail(gl, {
    upload(picture) {
      gl.activeTexture(gl.TEXTURE0 + SPARE);
      const texture = uploadTexture(gl, picture);
      renderer.spare = texture;
      return Object.assign(texture, {w: picture.width, h: picture.height, solid: undefined, seen: 0, asked: false, ink: null});
    },
    release({texture, id}) {
      if (id !== undefined) {
        delete renderer._skins[id]; delete renderer.slots[id];
        free.push(id);
      }
      if (renderer.units[texture.unit] === texture) renderer.units[texture.unit] = null;
      if (renderer.spare === texture) renderer.spare = null;
      if (texture.query) gl.deleteQuery(texture.query);
      texture.query = null;
    },
    // Pen commands can wait several frames before they are drawn.
    inUse: () => renderer.queue.flatMap(c => c.tex || c.binds?.map(b => b[1]) || []),
  });
  const replace = (f, at, count, size, pixels) => {
    const stamp = size === STAMP;
    let copy = null;
    for (let n = 0, i = at; n < count; n++, i += size) {
      const skin = f[i] === 0 ? renderer._skins[f[i + 1]] : null;
      if (!skin?.svg || !skin.img || !detail.wants(f[i + 19] * pixels / 100, skin.max) || (f[i + 2] & 64 && f[i + 16] === 0)) continue;
      const matrix = f.slice(i + 4, i + 10);
      const entry = detail.find({image: skin.img, width: skin.w, height: skin.h, matrix, pixels, scale: skin.max, effects: f[i + 2], stamp});
      if (!entry) continue;
      if (entry.id === undefined) {
        entry.id = free.pop() ?? renderer._skins.length;
        renderer._skins[entry.id] = {img: entry.texture, w: skin.w, h: skin.h, svg: false, tex: entry.texture, max: 1, mips: {}};
      }
      copy ||= f.slice(at, at + count * size); // the engine compares its own list with the next frame's
      const to = i - at;
      copy[to + 1] = entry.id;
      copy[to + 3] = 0;
      copy.set(matrixOf(matrix, entry.part), to + 4);
    }
    return copy;
  };
  const {draw, penStamps, penClear} = renderer;
  renderer.penClear = function () { detail.clearPen(); penClear.call(this); };
  renderer.draw = function (f, ptr, count) {
    const copy = replace(f, ptr >>> 2, count, ITEM, this.canvas.width / this.W);
    return copy ? draw.call(this, copy, 0, count) : draw.call(this, f, ptr, count);
  };
  if (detail.stamps) renderer.penStamps = function (f, i, n) {
    const copy = replace(f, i, n, STAMP, this.penK);
    return copy ? penStamps.call(this, copy, 0, n) : penStamps.call(this, f, i, n);
  };
  return () => {
    if (detail.unfinished()) forgetPen();
    detail.tick();
  };
}

export async function load(config, time) {
  const [module, files] = await Promise.all([
    WebAssembly.compileStreaming(fetch(new URL("./dist/ttw.wasm", import.meta.url))),
    fetch(config.projectUrl || "/__scratch/project.sb3").then(r => r.arrayBuffer()).then(b => unzip(new Uint8Array(b))),
  ]);
  const project = JSON.parse(new TextDecoder().decode(files.get("project.json")));
  if (config.strict) {
    const blocks = unsupported(project);
    if (blocks.length) throw new Error(`TurboTurboWarp does not support: ${blocks.join(", ")}`);
  }
  for (const target of project.targets) nameByText(target.blocks);
  const stage = project.targets.find(t => t.isStage);
  const settings = {...config.twconfig, width: config.stageWidth, height: config.stageHeight,
    hq: true, framerate: config.fps, turbo: false};
  stage.comments = {config: {text: JSON.stringify(settings) + " // _twconfig_"}};
  files.set("project.json", new TextEncoder().encode(JSON.stringify(project)));
  const lengths = new Map(project.targets.flatMap(t => (t.sounds || []).map(s =>
    [s.md5ext || s.assetId + "." + s.dataFormat, s.rate ? s.sampleCount / s.rate : 0])));
  const canvas = document.createElement("canvas");
  canvas.width = config.renderWidth;
  canvas.height = config.renderHeight;
  const now = () => 946684800000 + config.days2000Offset * 86400000 + time();
  const report = (id, ptr, volume, pitch, pan) => {
    const file = player.core.info.sounds[id];
    const has = t => (t?.sounds || []).findIndex(s => (s.md5ext || s.assetId + "." + s.dataFormat) === file);
    let target = readState(player.core, true).find(s => s.ptr === ptr)?.sprite ?? -1;
    if (has(project.targets[target]) < 0) target = project.targets.findIndex(t => has(t) >= 0);
    config.onSound({target, sound: has(project.targets[target]), voice: ptr, volume, pitch, pan});
  };
  const player = await Player.load(module, files, canvas, {
    audio: false, rehearse: 0,
    ask: q => { if (q != null) queueMicrotask(() => player.answer("")); },
    host: {
      guard: 5000, js_now: now,
      js_date(k) {
        const d = new Date(now());
        return [d.getUTCFullYear(), d.getUTCMonth()+1, d.getUTCDate(), d.getUTCDay()+1,
          d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()][k];
      },
      // Finding the main intro needs no picture, unless scripts look at its pixels.
      ...(config.skipPen && {js_pen_lines() {}, js_pen_stamps() {}, js_pen_clear() {}, js_pen_again: () => 1, js_pen_settle() {}}),
      js_sound(cmd, voice, volume, pitch, pan) { config.onSound?.(cmd ? {voice, volume, pitch, pan} : {stop: true}); },
      js_play(id, target, volume, pitch, pan) {
        if (config.onSound) report(id, target, volume, pitch, pan);
        return (lengths.get(player.core.info.sounds[id]) || 0) / 2 ** (pitch / 120);
      },
    },
  });
  limitStamps(player.renderer);
  if (config.svgDetail) {
    const tick = sharpen(player.renderer, () => player.rt.pen_resize(player.renderer.penW, player.renderer.penH), config), step = player.step.bind(player);
    player.step = () => { tick(); step(); };
  }
  player.rt.seed(config.randomSeed >>> 0, 2, 3, 4);
  const draw = player.draw.bind(player);
  player.draw = () => { player.renderer.invalidate(); draw(); };
  const gl = player.renderer.gl;
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  const webglRenderer = gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  return {player, webglRenderer};
}
