import { useId, useState } from "react";
import { Icon } from "./Icon.jsx";
import { hint, keyed } from "./Key.jsx";
import { t } from "./i18n.js";
import * as run from "./runner.js";
import { Select } from "./Select.jsx";

/** `name`: what it is called, in locales/*.json. */
const Option = ({ name, hotkey, ...props }) => <Select label={t(name)} title={hotkey ? hint(name, hotkey) : undefined} hotkey={hotkey} {...props} />;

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

/** `rate`: what "auto" turned out to be, once that is known. */
export function Settings({ value, rate, onChange }) {
  const fixed = Object.hasOwn(BACKGROUNDS, value.background);
  const id = `more${useId()}`;
  const changed = ["engine", "sounds", "crop", "zoom", "background", "svgUpscale", "keepGrays"].some((key) => value[key] !== run.DEFAULTS[key]);
  return (
    <>
      <Option name="option.quality" hotkey="quality" value={value.height} onChange={(h) => onChange({ height: Number(h) })} options={Object.entries(run.SIZES)} />
      <Option name="option.fps" hotkey="fps" value={value.fps} onChange={(fps) => onChange({ fps: Number(fps) || fps })}
        options={[["auto", rate ? `${t("sounds.auto")} ${Math.round(rate)}fps` : `${t("option.fps")} ${t("sounds.auto")}`], ...Object.entries(run.RATES)]} />
      <Option name="option.blur" hotkey="blur" value={value.blur} onChange={(b) => onChange({ blur: Number(b) })}
        options={named("blur", [0, 0.25, 0.5, 1])} />
      <button type="button" className="quiet more" {...keyed("more")} popoverTarget={id} data-changed={changed}
        title={hint("option.more", "more")} aria-label={t(changed ? "option.moreChanged" : "option.more")}><Icon name="settings" /></button>
      <div id={id} popover="auto" role="group" aria-label={t("option.more")}>
        <Option named name="option.engine" value={value.engine} onChange={(engine) => onChange({ engine })} options={Object.entries(run.ENGINES)} />
        <Option named name="option.sounds" value={value.sounds} onChange={(sounds) => onChange({ sounds })} options={named("sounds", run.SOUNDS)} />
        <Option named name="option.crop" value={value.crop} onChange={(crop) => onChange({ crop })} options={named("crop", run.CROPS)} />
        <Option named name="option.svgUpscale" value={value.svgUpscale ? "on" : "off"} onChange={(v) => onChange({ svgUpscale: v === "on" })}
          options={named("option", ["on", "off"])} />
        <Option named name="option.keepGrays" value={value.keepGrays ? "on" : "off"} onChange={(v) => onChange({ keepGrays: v === "on" })}
          options={named("option", ["on", "off"])} />
        <Zoom value={value.zoom} onChange={(zoom) => onChange({ zoom })} />
        <Option named name="option.background" value={fixed ? value.background : "custom"} options={Object.entries(BACKGROUNDS).map(([key, name]) => [key, t(`background.${name}`)])}
          onChange={(b) => onChange({ background: b === "custom" ? "#ff00ff" : b })} />
        {!fixed && <label className="select"><span>{t("option.backgroundColor")}</span><input type="color" value={value.background} onChange={(e) => onChange({ background: e.target.value })} /></label>}
      </div>
    </>
  );
}
