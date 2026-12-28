import { useState } from "react";
import { Icon } from "./Icon.jsx";
import { keyed } from "./Key.jsx";
import { t, withKey } from "./i18n.js";
import * as run from "./runner.js";

/** `name`: what it is called, in locales/*.json. */
function Select({ name, named, hotkey, value, onChange, options }) {
  return (
    <label className="select">
      <span className={named ? "" : "sr-only"}>{t(name)}</span>
      <select value={value} title={hotkey ? withKey(name, hotkey) : t(name)} {...(hotkey && keyed(hotkey))} onChange={(e) => onChange(e.target.value)}>
        {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select>
    </label>
  );
}

/** Zooming in cuts the black edges some projects draw inside their own picture. */
function Zoom({ value, onChange }) {
  const [text, setText] = useState(null);
  const commit = () => {
    const zoom = Math.min(400, Math.max(100, Math.round(Number(text)) || 100));
    if (text !== null && zoom !== value) onChange(zoom);
    setText(null);
  };
  return (
    <label className="select zoom">
      <span>{t("option.zoom")}</span>
      <span className="percent"><input type="number" min="100" max="400" value={text ?? value} onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } }} />%</span>
    </label>
  );
}

const BACKGROUNDS = { original: "original", "#00ff00": "green", "#0000ff": "blue", custom: "custom" };
const named = (group, keys) => keys.map((key) => [key, t(`${group}.${key}`)]);

export function Settings({ value, onChange }) {
  const fixed = Object.hasOwn(BACKGROUNDS, value.background);
  const changed = ["engine", "sounds", "crop", "zoom", "background", "svgUpscale"].some((key) => value[key] !== run.DEFAULTS[key]);
  return (
    <>
      <Select name="option.quality" hotkey="Q" value={value.height} onChange={(h) => onChange({ height: Number(h) })} options={Object.entries(run.SIZES)} />
      <Select name="option.fps" hotkey="P" value={value.fps} onChange={(fps) => onChange({ fps: Number(fps) })} options={Object.entries(run.RATES)} />
      <Select name="option.blur" hotkey="B" value={value.blur} onChange={(b) => onChange({ blur: Number(b) })}
        options={named("blur", [0, 0.25, 0.5, 1])} />
      <button type="button" className="quiet more" {...keyed("G")} popoverTarget="more-settings" data-changed={changed}
        title={withKey("option.more", "G")} aria-label={t(changed ? "option.moreChanged" : "option.more")}><Icon name="settings" /></button>
      <div id="more-settings" popover="auto" role="group" aria-label={t("option.more")}>
        <Select named name="option.engine" value={value.engine} onChange={(engine) => onChange({ engine })} options={Object.entries(run.ENGINES)} />
        <Select named name="option.sounds" value={value.sounds} onChange={(sounds) => onChange({ sounds })} options={named("sounds", run.SOUNDS)} />
        <Select named name="option.crop" value={value.crop} onChange={(crop) => onChange({ crop })} options={named("crop", run.CROPS)} />
        <Select named name="option.svgUpscale" value={value.svgUpscale ? "on" : "off"} onChange={(v) => onChange({ svgUpscale: v === "on" })}
          options={named("option", ["on", "off"])} />
        <Zoom value={value.zoom} onChange={(zoom) => onChange({ zoom })} />
        <Select named name="option.background" value={fixed ? value.background : "custom"} options={Object.entries(BACKGROUNDS).map(([key, name]) => [key, t(`background.${name}`)])}
          onChange={(b) => onChange({ background: b === "custom" ? "#ff00ff" : b })} />
        {!fixed && <label className="select"><span>{t("option.backgroundColor")}</span><input type="color" value={value.background} onChange={(e) => onChange({ background: e.target.value })} /></label>}
      </div>
    </>
  );
}
