/** Scratch project handling shared by the CLI and the web app. Must not import Node modules. */

export function resolveBgColor(bg) {
  if (!bg || String(bg).toLowerCase() === "original") return null;
  const low = String(bg).toLowerCase();
  if (low === "green" || low === "greenscreen") return "#00ff00";
  if (low === "blue" || low === "bluescreen") return "#0000ff";
  if (low === "black") return "#000000";
  if (low === "white") return "#ffffff";
  if (/^#[0-9a-f]{6}$/i.test(low)) return low;
  throw new Error(`Invalid --bg value: ${bg} (use original, green, blue, black, white, or #RRGGBB)`);
}

export function readTwConfig(project) {
  const stage = project.targets.find((t) => t.isStage);
  for (const c of Object.values(stage?.comments || {})) {
    const line = String(c?.text || "").split("\n").find((l) => l.endsWith(" // _twconfig_"));
    if (!line) continue;
    try {
      return JSON.parse(line.slice(0, -" // _twconfig_".length));
    } catch {}
  }
  return {};
}

/**
 * Auto-patch Q_okoko_E intro engine's 100Hz clock quantization (`intro[140] = 100`)
 * to `fps * 100` so 60fps motion advances smoothly instead of juddering in 10ms/20ms steps.
 */
export function autoPatchEngineClock(project, fps) {
  let patched = 0;
  const targetHz = fps * 100;
  for (const t of project.targets) {
    for (const b of Object.values(t.blocks || {})) {
      if (b?.opcode !== "data_replaceitemoflist" || b.fields?.LIST?.[0] !== "intro") continue;
      const index = b.inputs?.INDEX?.[1];
      const item = b.inputs?.ITEM?.[1];
      if (Array.isArray(index) && Array.isArray(item) && String(index[1]) === "140" && String(item[1]) === "100") {
        item[1] = String(targetHz);
        patched++;
      }
    }
  }
  return patched > 0 ? targetHz : null;
}

export function inspectProjectFeatures(project) {
  const ops = new Set();
  for (const t of project.targets) {
    for (const b of Object.values(t.blocks || {})) {
      if (b && typeof b === "object" && b.opcode) ops.add(b.opcode);
    }
  }
  return {
    usesDaysSince2000: ops.has("sensing_dayssince2000"),
    usesPen: [...ops].some(op => op.startsWith("pen_")),
    readsColors: ["sensing_touchingcolor", "sensing_coloristouchingcolor"].some(op => ops.has(op)),
    readsPixels: ["sensing_touchingcolor", "sensing_coloristouchingcolor", "sensing_touchingobject"].some(op => ops.has(op)),
    usesTimer: ops.has("sensing_timer"),
    usesCurrentTime: ops.has("sensing_current"),
    usesStopDetector: ops.has("event_whengreaterthan"),
    usesRandom: ops.has("operator_random"),
  };
}

export function solidBackdropSvg(color, width, height) {
  return `<svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect x="0" y="0" width="${width}" height="${height}" fill="${color}" stroke="none"/></svg>`;
}

/** Output and stage render sizes in pixels. Output sizes are multiples of `multiple`: 4 for YUV420p packing, 2 for H.264. */
export function outputLayout({ stageWidth, stageHeight }, { width, height, fit = "auto", bars, multiple = 4 }) {
  const even = (n) => Math.max(multiple, Math.round(n / multiple) * multiple);
  // auto: only the 16:9 area where a taller stage has bars (`bars`, see bars.js), otherwise all of the stage.
  // A video of another shape was asked for as it is: nothing but bars is cut there, and the rest stays empty.
  const auto = fit === "auto", reshaped = Math.abs(width / height * 9 / 16 - 1) > 0.01;
  if (auto) fit = reshaped ? "contain" : bars === false ? "native" : "crop";
  const outHeight = even(fit === "native" && reshaped ? Math.min(height, width * stageHeight / stageWidth) : height);
  const outWidth = even(fit === "native" ? (stageWidth / stageHeight) * outHeight : width);
  // crop: fill the output by cutting top/bottom; never cut the sides.
  const isTaller = stageWidth * outHeight <= stageHeight * outWidth;
  const mode = fit === "cover" || (fit === "crop" && isTaller) ? "cover" : "contain";
  const seenHeight = auto && reshaped && bars !== false ? Math.min(stageHeight, stageWidth * 9 / 16) : stageHeight;
  const scale = Math[mode === "cover" ? "max" : "min"](outWidth / stageWidth, outHeight / seenHeight);
  return {
    outWidth,
    outHeight,
    renderWidth: Math.max(4, Math.round(stageWidth * scale)),
    renderHeight: Math.max(4, Math.round(stageHeight * scale)),
    fit: mode,
  };
}
