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
  const report = (id, ptr) => {
    const file = player.core.info.sounds[id];
    const has = t => (t?.sounds || []).findIndex(s => (s.md5ext || s.assetId + "." + s.dataFormat) === file);
    let target = readState(player.core, true).find(s => s.ptr === ptr)?.sprite ?? -1;
    if (has(project.targets[target]) < 0) target = project.targets.findIndex(t => has(t) >= 0);
    config.onSound({target, sound: has(project.targets[target])});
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
      js_sound(cmd) { if (!cmd) config.onSound?.({stop: true}); },
      js_play(id, target, volume, pitch) {
        if (config.onSound) report(id, target);
        return (lengths.get(player.core.info.sounds[id]) || 0) / 2 ** (pitch / 120);
      },
    },
  });
  player.rt.seed(config.randomSeed >>> 0, 2, 3, 4);
  const draw = player.draw.bind(player);
  player.draw = () => { player.renderer.invalidate(); draw(); };
  const gl = player.renderer.gl;
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  const webglRenderer = gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  return {player, webglRenderer};
}
