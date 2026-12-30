/** TurboWarp with the same interface as engines/<name>/adapter.js. */
import { sharpenTurboWarp } from "@simplerender/core/svg-detail.js";
import { seedRandom } from "./random.js";

// A stamp is drawn through a viewport as large as its costume. One that begins more than about 4096 pixels outside
// the pen layer is moved by some GPUs (Apple's), whatever limits they state. Draw only the part on the stage then.
function limitStamps(renderer) {
  const { penStamp } = renderer;
  const FAR = 2048;
  renderer.penStamp = function (penSkin, id) {
    const drawable = this._allDrawables[id];
    const whole = this.offscreenTouching;
    if (whole && drawable?.skin?.isMetricsReady()) {
      const { left, right, bottom, top } = drawable.getFastBounds();
      this.offscreenTouching = Math.max(this._xLeft - left, right - this._xRight, this._yBottom - bottom, top - this._yTop)
        * this._allSkins[penSkin].renderQuality < FAR;
    }
    try { return penStamp.call(this, penSkin, id); } finally { this.offscreenTouching = whole; }
  };
}

export async function load(config, time) {
  await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/engines/turbowarp/scaffolding.js";
    script.crossOrigin = "anonymous";
    script.onload = resolve;
    script.onerror = () => reject(new Error("TurboWarp could not be downloaded"));
    document.head.append(script);
  });
  seedRandom(config.randomSeed);

  // Pictures larger than FP16 range would otherwise lose precision on some GPUs.
  for (const { prototype } of [WebGLRenderingContext, WebGL2RenderingContext]) {
    const { shaderSource } = prototype;
    prototype.shaderSource = function (shader, source) {
      shaderSource.call(this, shader, source.replace(/precision\s+mediump\s+float\s*;/g, "precision highp float;"));
    };
  }
  Object.defineProperty(window, "devicePixelRatio", { get: () => 1 });

  const scaffolding = new window.Scaffolding.Scaffolding();
  Object.assign(scaffolding, {
    width: config.stageWidth, height: config.stageHeight, resizeMode: "preserve-ratio",
    editableLists: false, shouldConnectPeripherals: false, usePackagedRuntime: false,
  });
  const place = document.body.appendChild(document.createElement("div"));
  place.style.cssText = "position:absolute;left:-9999px";
  scaffolding.setup();
  scaffolding.appendTo(place);
  const { vm, renderer } = scaffolding;
  const { runtime } = vm;
  const settle = () => {
    vm.setFramerate(config.fps);
    vm.setTurboMode(false);
    vm.setInterpolation(false);
    if (config.runtimeOptions) vm.setRuntimeOptions(config.runtimeOptions);
    renderer.setMaxTextureDimension(config.maxTextureDimension);
    renderer.setUseHighQualityRender(true);
    renderer.resize(config.renderWidth, config.renderHeight);
  };
  settle();
  vm.setCompilerOptions({ enabled: true, warpTimer: false });
  runtime.currentMSecs = 0;
  runtime.updateCurrentMSecs = function () { this.currentMSecs = time(); };
  runtime.on("QUESTION", (q) => { if (q !== null) queueMicrotask(() => runtime.emit("ANSWER", "")); });
  await vm.loadProject(await (await fetch(config.projectUrl)).arrayBuffer());
  if (config.username) vm.postIOData("userData", { username: config.username });
  settle(); // the project's own settings were just applied

  const deadline = performance.now() + 60000;
  const loading = () => renderer._allSkins.some((s) => s && "_svgImageLoaded" in s && s._size?.[0] > 0 && s._size[1] > 0 && !s._svgImageLoaded);
  while (loading()) {
    if (performance.now() > deadline) throw new Error("TurboWarp: costumes did not load");
    await new Promise((r) => setTimeout(r, 20));
  }

  // Sounds are silent here and last as long as the project says, in virtual time.
  let pending = [];
  runtime.targets.forEach((target) => {
    const bank = target.sprite.soundBank;
    if (!bank) return;
    const sprite = config.targetNames.indexOf(target.sprite.name);
    const find = (soundId) => target.sprite.sounds.findIndex((s) => s.soundId === soundId);
    const state = (voice) => ({ voice, volume: voice.volume, pitch: voice.soundEffects?.pitch || 0, pan: voice.soundEffects?.pan || 0 });
    bank.playSound = (voice, soundId) => {
      const sound = find(soundId);
      const { sampleCount = 0, rate = 0 } = target.sprite.sounds[sound] || {};
      config.onSound?.({ target: sprite, sound, ...state(voice) });
      return new Promise((resolve) => pending.push({ end: time() + (rate ? sampleCount / rate * 1000 / 2 ** (state(voice).pitch / 120) : 0), resolve }));
    };
    bank.setEffects = (voice) => config.onSound?.(state(voice));
    bank.stop = (_voice, soundId) => config.onSound?.({ stop: true, target: sprite, sound: find(soundId) });
    bank.stopAllSounds = () => {
      config.onSound?.({ stop: true });
      for (const s of pending.splice(0)) s.resolve();
    };
  });

  // Costumes keep one texture per size they were drawn at: drop those not used for a while.
  let frame = 0;
  for (const skin of renderer._allSkins) {
    if (!skin || !("_scaledMIPs" in skin)) continue;
    const { getTexture } = skin;
    skin.getTexture = function (scale) { this.lastUsed = frame; return getTexture.call(this, scale); };
  }
  const evict = () => {
    for (const skin of renderer._allSkins) {
      if (skin?._scaledMIPs?.length && frame - (skin.lastUsed || 0) > 60) skin.resetMIPs();
    }
  };

  limitStamps(renderer);
  const tick = config.svgDetail && sharpenTurboWarp(renderer, config.svgDetail);
  const { gl } = renderer;
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  const draw = renderer.draw.bind(renderer);
  renderer.draw = () => {}; // the VM draws on every step; only captured frames are needed
  let { skipPen } = config, pen = 0;
  const floats = new Float32Array(32), words = new Int32Array(floats.buffer);
  const note = (hash, ...values) => { floats.set(values); return config.mix(hash, words, 0, values.length); };
  const look = (hash, { skin, _position: [x, y], _direction, _scale: [w, h], _uniforms: u }) => note(hash, skin?.id ?? -1, x, y, _direction, w, h,
    u.u_color, u.u_whirl, u.u_fisheye, u.u_pixelate, u.u_mosaic, u.u_brightness, u.u_ghost);
  // Finding the main intro needs no picture, nor does what is wiped before the video.
  for (const method of ["penStamp", "penLine", "penPoint", "penClear"]) {
    const original = renderer[method];
    renderer[method] = function (...args) {
      if (method === "penClear") { config.onPenClear?.(); pen = 0; }
      else if (config.mix) {
        const [, from, ...at] = args;
        pen = method === "penStamp" ? look(pen, renderer._allDrawables[from]) : note(pen, from.diameter, ...from.color4f, ...at);
      }
      if (!skipPen && time() >= (config.penFrom ?? 0)) original.apply(this, args);
    };
  }
  return {
    webglRenderer: gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
    player: {
      canvas: renderer.canvas,
      error: null,
      greenFlag() { vm.greenFlag(); },
      /** With `mix`: a number that changes when the stage does, found without drawing. */
      picture: () => renderer._drawList.reduce((hash, id) => (renderer._allDrawables[id]._visible ? look(hash, renderer._allDrawables[id]) : hash), pen),
      showPen(on) { skipPen = !on; }, // with `skipPen`, for a look at the stage
      async step() {
        tick?.();
        const now = time();
        const due = pending.filter((s) => s.end <= now + 1e-6);
        if (due.length) {
          pending = pending.filter((s) => !due.includes(s));
          for (const s of due) s.resolve();
          await null;
          await null;
        }
        runtime._step();
      },
      draw() {
        if (++frame % 60 === 0) evict();
        draw();
      },
    },
  };
}
