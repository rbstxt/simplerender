import { useState } from "react";
import { Icon } from "./Icon.jsx";
import { keyed } from "./Key.jsx";
import * as run from "./runner.js";

function Select({ label, named, hotkey, value, onChange, options }) {
  return (
    <label className="select">
      <span className={named ? "" : "sr-only"}>{label}</span>
      <select value={value} title={hotkey ? `${label}（${hotkey}）` : label} {...(hotkey && keyed(hotkey))} onChange={(e) => onChange(e.target.value)}>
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
      <span>拡大</span>
      <span className="percent"><input type="number" min="100" max="400" value={text ?? value} onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } }} />%</span>
    </label>
  );
}

const BACKGROUNDS = [["original", "そのまま"], ["#00ff00", "グリーンバック"], ["#0000ff", "ブルーバック"], ["custom", "色を選ぶ"]];

export function Settings({ value, onChange }) {
  const fixed = BACKGROUNDS.some(([key]) => key === value.background);
  const changed = ["engine", "sounds", "crop", "zoom", "background", "svgUpscale"].some((key) => value[key] !== run.DEFAULTS[key]);
  return (
    <>
      <Select label="画質" hotkey="Q" value={value.height} onChange={(h) => onChange({ height: Number(h) })} options={Object.entries(run.SIZES)} />
      <Select label="FPS" hotkey="P" value={value.fps} onChange={(fps) => onChange({ fps: Number(fps) })} options={Object.entries(run.RATES)} />
      <Select label="モーションブラー" hotkey="B" value={value.blur} onChange={(b) => onChange({ blur: Number(b) })}
        options={[[0, "ブラーなし"], [0.25, "ブラー弱"], [0.5, "ブラー標準"], [1, "ブラー強"]]} />
      <button type="button" className="quiet more" {...keyed("G")} popoverTarget="more-settings" data-changed={changed}
        title="その他の設定（G）" aria-label={changed ? "その他の設定（変更あり）" : "その他の設定"}><Icon name="settings" /></button>
      <div id="more-settings" popover="auto" role="group" aria-label="その他の設定">
        <Select named label="エンジン" value={value.engine} onChange={(engine) => onChange({ engine })} options={Object.entries(run.ENGINES)} />
        <Select named label="入れる音" value={value.sounds} onChange={(sounds) => onChange({ sounds })} options={Object.entries(run.SOUNDS)} />
        <Select named label="切り抜き" value={value.crop} onChange={(crop) => onChange({ crop })} options={Object.entries(run.CROPS)} />
        <Select named label="SVGアップスケール" value={value.svgUpscale ? "on" : "off"} onChange={(v) => onChange({ svgUpscale: v === "on" })}
          options={[["on", "オン"], ["off", "オフ"]]} />
        <Zoom value={value.zoom} onChange={(zoom) => onChange({ zoom })} />
        <Select named label="背景" value={fixed ? value.background : "custom"} options={BACKGROUNDS}
          onChange={(b) => onChange({ background: b === "custom" ? "#ff00ff" : b })} />
        {!fixed && <label className="select"><span>背景色</span><input type="color" value={value.background} onChange={(e) => onChange({ background: e.target.value })} /></label>}
        <Select named label="自動ダウンロード" value={run.getState().settings.autoSave ? "on" : "off"} onChange={(v) => run.saveSettings({ autoSave: v === "on" })}
          options={[["on", "オン"], ["off", "オフ"]]} />
      </div>
    </>
  );
}
