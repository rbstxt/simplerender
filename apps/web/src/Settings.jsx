import { Fragment, useEffect, useId, useRef, useState } from "react";
import { Icon } from "./Icon.jsx";
import { hint, keyed } from "./Key.jsx";
import { t } from "./i18n.js";
import * as run from "./runner.js";
import { Select } from "./Select.jsx";

/** `name`: what it is called, in locales/*.json. */
const Option = ({ name, hotkey, ...props }) => <Select label={t(name)} title={hotkey ? hint(name, hotkey) : undefined} hotkey={hotkey} {...props} />;

/**
 * A menu whose last entry turns it into boxes to type into. `fields`: [{label, value, min, max, whole}] with `between` and `after` around them.
 * `onType` gets all their numbers. An empty box, or one without a number, keeps what it had.
 */
function Typed({ text, fields, between, after, onType, ...props }) {
  const [typing, setTyping] = useState(false), place = useRef(), back = useRef(false);
  useEffect(() => {
    if (typing) place.current.querySelector("input").select();
    else if (back.current) place.current.querySelector("button").focus();
    back.current = false;
  }, [typing]);
  const finish = (keep, byKey) => {
    if (keep) {
      const numbers = [...place.current.querySelectorAll("input")].map((input, i) => {
        const { value, min, max, whole } = fields[i], n = Number(input.value.normalize("NFKC").trim().replace(",", ".")) || value;
        return Math.min(max, Math.max(min, whole ? Math.round(n) : Math.round(n * 1000) / 1000));
      });
      if (numbers.some((n, i) => n !== fields[i].value)) onType(...numbers);
    }
    back.current = byKey;
    setTyping(false);
  };
  return (
    <span ref={place} className="typed">
      {typing
        ? <span role="group" aria-label={t(props.name)} className="boxes" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) finish(true, false); }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || !["Enter", "Escape"].includes(e.key)) return;
              e.preventDefault();
              e.stopPropagation();
              finish(e.key === "Enter", true);
            }}>
            {fields.map(({ label, value, whole }, i) => (
              <Fragment key={label}>{i > 0 && between}<input type="text" inputMode={whole ? "numeric" : "decimal"} aria-label={label} defaultValue={value} maxLength={8} onFocus={(e) => e.target.select()} /></Fragment>
            ))}{after}
          </span>
        : <Option {...props} other={{ text, label: t("option.custom"), onChoose: () => setTyping(true) }} />}
    </span>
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

/** `rate`: what "auto" turned out to be, once that is known. */
export function Settings({ value, rate, onChange }) {
  const fixed = Object.hasOwn(BACKGROUNDS, value.background);
  const width = run.widthOf(value), size = `${width}×${value.height}`;
  const id = `more${useId()}`;
  const changed = ["engine", "sounds", "crop", "zoom", "background", "svgUpscale", "keepGrays"].some((key) => value[key] !== run.DEFAULTS[key]);
  return (
    <>
      <Typed name="option.quality" hotkey="quality" value={value.width ? size : value.height} text={size} onChange={(h) => onChange({ height: Number(h), width: null })} options={Object.entries(run.SIZES)}
        fields={[{ label: t("option.width"), value: width, ...run.SIDE, whole: true }, { label: t("option.height"), value: value.height, ...run.SIDE, whole: true }]} between="×"
        onType={(w, h) => onChange(run.sized(w, h))} />
      <Typed name="option.fps" hotkey="fps" value={value.fps} text={`${value.fps}fps`} fields={[{ label: t("option.fps"), value: Number(value.fps) || Math.round(rate) || 60, ...run.RATE }]} after="fps"
        onType={(fps) => onChange({ fps })} onChange={(fps) => onChange({ fps: Number(fps) || fps })}
        options={[["auto", rate ? `${t("sounds.auto")} ${Math.round(rate)}fps` : `${t("option.fps")} ${t("sounds.auto")}`], ...Object.entries(run.RATES)]} />
      <Option name="option.blur" hotkey="blur" value={value.blur} onChange={(b) => onChange({ blur: Number(b) })}
        options={named("blur", [0, 0.25, 0.5, 1])} />
      <button type="button" className="quiet more" {...keyed("more")} popoverTarget={id} data-changed={changed}
        title={hint("option.more", "more")} aria-label={t(changed ? "option.moreChanged" : "option.more")}><Icon name="settings" /></button>
      <div id={id} popover="auto" role="group" aria-label={t("option.more")}>
        <Option named name="option.engine" value={value.engine} onChange={(engine) => onChange({ engine })} options={Object.entries(run.ENGINES)} />
        <Option named name="option.sounds" value={value.sounds} onChange={(sounds) => onChange({ sounds })} options={named("sounds", run.SOUNDS)} />
        <Option named name="option.crop" value={value.crop} onChange={(crop) => onChange({ crop })} options={named("crop", run.CROPS).map(([key, text]) => [key, value.width ? text.replace("16:9", size) : text])} />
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
