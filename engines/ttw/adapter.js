// SPDX-License-Identifier: GPL-3.0-only
import {Player} from "/web/player.js";
import {unzip} from "/web/sb3.js";

export async function load(config, time) {
  const [module, files] = await Promise.all([
    WebAssembly.compileStreaming(fetch("/dist/ttw.wasm")),
    fetch("/__scratch/project.sb3").then(r => r.arrayBuffer()).then(b => unzip(new Uint8Array(b))),
  ]);
  const project = JSON.parse(new TextDecoder().decode(files.get("project.json")));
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
      js_play(id, target, volume, pitch) {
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
