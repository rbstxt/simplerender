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

// A stamp is drawn through a viewport as large as its costume. One that begins more than about 4096 pixels outside
// the pen layer is moved by some GPUs (Apple's), whatever limits they state. Draw only the part on the stage then.
function limitStamps(renderer) {
  const {each} = renderer, LEFT = 20, SIZE = 24, FAR = 2048; // web/render.js: STAMP numbers each, bounds from the 20th
  renderer.each = function (f, i, n, tex, up) {
    const k = this.penK, edges = [-this.W / 2, this.W / 2, -this.H / 2, this.H / 2];
    let copy = null;
    for (let c = 0; c < n; c++) {
      const j = i + c * SIZE + LEFT;
      if (Math.max(edges[0] - f[j], f[j + 1] - edges[1], edges[2] - f[j + 2], f[j + 3] - edges[3]) * k < FAR) continue;
      copy ||= f.slice(i, i + n * SIZE); // the engine compares its own list with the next frame's
      const at = c * SIZE + LEFT;
      for (let side = 0; side < 4; side++) {
        const least = edges[side & 2], most = edges[side | 1];
        copy[at + side] = Math.min(most, Math.max(least, f[j + side]));
      }
    }
    return copy ? each.call(this, copy, 0, n, tex, up) : each.call(this, f, i, n, tex, up);
  };
}

// The engine skips the empty cells of a picture when many large ones lie on each other. Its own way to find them
// (inspect) reads thousands of texels for each cell one after the other, which takes long for pictures of this size.
// This does the same in two passes, each of many pixels that read little.
function findCells(renderer) {
  const {gl} = renderer, CELLS = 32, LOOK = 16, BLOCK = 8; // web/render.js: a picture has CELLS x CELLS, and inked reads rows of CELLS * LOOK
  const FULL = "#version 300 es\nvoid main() { gl_Position = vec4(gl_VertexID == 1 ? 3 : -1, gl_VertexID == 2 ? 3 : -1, 0, 1); }";
  const program = code => {
    const p = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, FULL], [gl.FRAGMENT_SHADER, `#version 300 es\nprecision highp float;\nuniform highp sampler2D s; uniform ivec2 size; out vec4 o;\nvoid main() { ivec2 c = ivec2(gl_FragCoord.xy); ${code} }`]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, text); gl.compileShader(shader); gl.attachShader(p, shader);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return {p, s: gl.getUniformLocation(p, "s"), size: gl.getUniformLocation(p, "size")};
  };
  // Whether a block has content, with one texel around it, which interpolation mixes in. A read between four texels has their mean.
  let blocks, whole, small, fb, target, targetFb;
  const make = () => {
    blocks = program(`float a = 0.; for (int y = 0; y <= ${BLOCK}; y += 2) for (int x = 0; x <= ${BLOCK}; x += 2)
      a += textureLod(s, vec2(c * ${BLOCK} + ivec2(x, y)) / vec2(size), 0.).a; o = vec4(a > 0. ? 1. : 0.);`);
    whole = program(`ivec2 a = c * size / ${CELLS} / ${BLOCK}, b = ((c + 1) * size + ${CELLS - 1}) / ${CELLS} / ${BLOCK};
      ivec2 last = (size + ${BLOCK - 1}) / ${BLOCK} - 1; float v = 0.;
      for (int y = a.y; y <= min(b.y, last.y); y++) for (int x = a.x; x <= min(b.x, last.x); x++) v += texelFetch(s, ivec2(x, y), 0).r; o = vec4(v > 0. ? 1. : 0.);`);
    small = gl.createTexture(); fb = gl.createFramebuffer(); target = gl.createTexture(); targetFb = gl.createFramebuffer();
    for (const [texture, frame, size] of [[small, fb, 1024], [target, targetFb, CELLS]]) {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, size, size);
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    }
  };
  let asked = [], pending = [];
  const buffers = [], data = new Uint8Array(CELLS * CELLS * 4), rows = new Uint8Array(CELLS * CELLS * LOOK * 4);
  const done = ({sync, buffer}) => { gl.deleteSync(sync); buffers.push(buffer); };
  return {
    ask: texture => asked.push(texture),
    forget(texture) {
      asked = asked.filter(t => t !== texture);
      pending = pending.filter(p => p.texture !== texture || done(p));
    },
    /** Call before the engine draws a frame. */
    look() {
      while (pending.length && gl.getSyncParameter(pending[0].sync, gl.SYNC_STATUS) === gl.SIGNALED) {
        const answer = pending.shift();
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, answer.buffer);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, data);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        done(answer);
        for (let y = 0; y < CELLS; y++) rows.set(data.subarray(y * CELLS * 4, (y + 1) * CELLS * 4), y * CELLS * LOOK * 4);
        renderer.inked(answer.texture, rows, 0);
      }
      if (!asked.length) return;
      gl.activeTexture(gl.TEXTURE0 + 31);
      if (!blocks) make();
      gl.disable(gl.BLEND);
      gl.bindSampler(31, null);
      gl.bindVertexArray(renderer.quadVao);
      const run = ({p, s, size}, texture, frame, w, h, of) => {
        gl.useProgram(p); gl.uniform1i(s, 31); gl.uniform2i(size, of.w, of.h);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
        gl.viewport(0, 0, w, h);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
      for (const texture of asked) {
        run(blocks, texture, fb, Math.ceil(texture.w / BLOCK), Math.ceil(texture.h / BLOCK), texture);
        run(whole, small, targetFb, CELLS, CELLS, texture);
        let buffer = buffers.pop();
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer ??= gl.createBuffer());
        gl.bufferData(gl.PIXEL_PACK_BUFFER, data.length, gl.STREAM_READ);
        gl.readPixels(0, 0, CELLS, CELLS, gl.RGBA, gl.UNSIGNED_BYTE, 0);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        pending.push({texture, buffer, sync: gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)});
      }
      asked = [];
      gl.flush();
      gl.enable(gl.BLEND);
      // The engine remembers what it has set.
      renderer.onPen = false; renderer.spare = null; renderer.spareNear = -1;
    },
  };
}

// Draws the visible part of an enlarged SVG costume finely. The finer picture is given to the renderer as one more costume.
function sharpen(renderer, forgetPen, {svgDetail, matrixOf, uploadTexture}) {
  const ITEM = 20, STAMP = 24, SPARE = 31; // web/render.js: kind, costume, effects, nearest, matrix from the 4th, ghost the 16th, size the 19th
  const {gl} = renderer, free = [];
  const cells = findCells(renderer);
  const forget = texture => { // what was known about its content
    cells.forget(texture);
    if (texture.ink?.buffer) gl.deleteBuffer(texture.ink.buffer);
    if (texture.query) gl.deleteQuery(texture.query);
    texture.ink = texture.query = null;
  };
  const detail = svgDetail(gl, {
    upload(picture) {
      if (picture.old) forget(picture.old);
      gl.activeTexture(gl.TEXTURE0 + SPARE);
      const texture = uploadTexture(gl, picture);
      renderer.spare = texture;
      Object.assign(texture, {w: picture.width, h: picture.height, solid: undefined, seen: 0, ink: null, asked: true, skin: {}});
      cells.ask(texture);
      return texture;
    },
    release({texture, id}) {
      if (id !== undefined) {
        delete renderer._skins[id]; delete renderer.slots[id];
        free.push(id);
      }
      if (renderer.units[texture.unit] === texture) renderer.units[texture.unit] = null;
      if (renderer.spare === texture) renderer.spare = null;
      forget(texture);
    },
    // Pen commands can wait several frames before they are drawn.
    inUse: () => renderer.queue.flatMap(c => c.tex || c.binds?.map(b => b[1]) || []),
  });
  const replace = (f, at, count, size, pixels) => {
    let copy = null;
    for (let n = 0, i = at; n < count; n++, i += size) {
      const skin = f[i] === 0 ? renderer._skins[f[i + 1]] : null;
      if (!skin?.svg || !skin.img || !detail.wants(f[i + 19] * pixels / 100, skin.max) || (f[i + 2] & 64 && f[i + 16] === 0)) continue;
      const matrix = f.slice(i + 4, i + 10);
      const entry = detail.find({image: skin.img, width: skin.w, height: skin.h, matrix, pixels, scale: skin.max, effects: f[i + 2]});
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
  const {draw, penStamps} = renderer;
  renderer.draw = function (f, ptr, count) {
    cells.look();
    const copy = replace(f, ptr >>> 2, count, ITEM, this.canvas.width / this.W);
    return copy ? draw.call(this, copy, 0, count) : draw.call(this, f, ptr, count);
  };
  if (detail.stamps) renderer.penStamps = function (f, i, n) {
    const copy = replace(f, i, n, STAMP, this.penK);
    return copy ? penStamps.call(this, copy, 0, n) : penStamps.call(this, f, i, n);
  };
  return () => {
    if (detail.begins()) forgetPen();
    detail.tick();
  };
}

/**
 * `config.skipPen`: draws nothing with the pen: finding the main intro needs no picture, unless scripts look at its pixels.
 * `config.penFrom`: draws nothing before this time, when the pen was wiped for the last time before the video.
 * `config.onPenClear` is told whenever it is wiped.
 * `config.mix`: with it, player.picture() is a number that changes when the stage does, found without drawing.
 */
function skipPen(player, config, time, forgetPen) {
  const {renderer} = player, {penLines, penStamps, penClear, penAgain, penSettle} = renderer;
  const LINE = 8, STAMP = 24, ITEM = 20; // web/render.js
  let skipping = config.skipPen || config.penFrom > 0, words = new Int32Array(0), pen = 0;
  const note = (f, from, count) => {
    if (words.buffer !== f.buffer) words = new Int32Array(f.buffer);
    return config.mix(pen, words, from, from + count);
  };
  Object.assign(renderer, {
    penLines(f, ptr, n) {
      if (config.mix) pen = note(f, ptr >>> 2, n * LINE);
      if (!skipping) penLines.call(this, f, ptr, n);
    },
    penStamps(f, i, n) {
      if (config.mix) pen = note(f, i, n * STAMP);
      if (!skipping) penStamps.call(this, f, i, n);
    },
    penSettle() { if (!skipping) penSettle.call(this); },
    penAgain(times) { return skipping ? 1 : penAgain.call(this, times); },
    penClear() {
      config.onPenClear?.();
      pen = 0;
      if (!skipping) penClear.call(this);
    },
  });
  player.picture = () => {
    const list = player.rt.draw_list();
    return note(player.core.f32, list >>> 2, player.rt.draw_count() * ITEM);
  };
  // For a look at the stage: from the next time the pen is wiped, or from now on.
  if (config.skipPen) player.showPen = on => { if (on) forgetPen(); skipping = !on; };
  if (!skipping || config.skipPen) return;
  const {step} = player;
  player.step = () => {
    if (skipping && time() >= config.penFrom) {
      skipping = false;
      forgetPen();
    }
    step.call(player);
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
      js_sound(cmd, voice, volume, pitch, pan) { config.onSound?.(cmd ? {voice, volume, pitch, pan} : {stop: true}); },
      js_play(id, target, volume, pitch, pan) {
        if (config.onSound) report(id, target, volume, pitch, pan);
        return (lengths.get(player.core.info.sounds[id]) || 0) / 2 ** (pitch / 120);
      },
    },
  });
  limitStamps(player.renderer);
  // The engine skips pen drawings that repeat. A new size, but not the same one, makes it draw them again.
  const forgetPen = () => {
    const {penW, penH} = player.renderer;
    player.rt.pen_resize(penW + 1, penH);
    player.rt.pen_resize(penW, penH);
  };
  if (config.svgDetail) {
    const tick = sharpen(player.renderer, forgetPen, config), step = player.step.bind(player);
    player.step = () => { tick(); step(); };
  }
  skipPen(player, config, time, forgetPen);
  if (config.username) player.rt.set_username(...player.core.send(config.username));
  player.rt.seed(config.randomSeed >>> 0, 2, 3, 4);
  const draw = player.draw.bind(player);
  player.draw = () => { player.renderer.invalidate(); draw(); };
  const gl = player.renderer.gl;
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  const webglRenderer = gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  return {player, webglRenderer};
}
