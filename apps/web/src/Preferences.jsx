/** The settings page: OpenCode's, with its search. */
import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "./Icon.jsx";
import { keyed } from "./Key.jsx";
import { LANGUAGES, t } from "./i18n.js";
import { SCALES, setPrefs, usePrefs } from "./prefs.js";
import { closeSettings, getState, openSettings, saveSettings } from "./runner.js";
import { Select } from "./Select.jsx";
import { findIn, searchEntries } from "./search.js";
import { GROUPS } from "./shortcuts.js";
import { Sharing } from "./Sharing.jsx";
import { Shortcuts } from "./Shortcuts.jsx";

const Switch = ({ label, on, onChange }) =>
  <button type="button" className="switch" role="switch" aria-label={label} aria-checked={on} onClick={() => onChange(!on)} />;

/** Pictures to choose from. `options`: [value, name, how many marks its picture has]. */
function Cards({ label, value, options, onChange }) {
  const name = useId();
  return (
    <div className="cards" role="radiogroup" aria-label={label}>
      {options.map(([key, title, marks]) => (
        <label key={key} className="card">
          <input type="radio" name={name} className="sr-only" checked={value === key} onChange={() => onChange(key)} />
          <span className={`sketch ${key}`} aria-hidden="true"><span>{Array.from({ length: marks }, (_, i) => <i key={i} />)}</span></span>
          {t(title)}
          {value === key && <span className="check"><Icon name="check" /></span>}
        </label>
      ))}
    </div>
  );
}

const SOURCE = "https://github.com/rbstxt/simplerender";
const link = (title, url, { text = url.replace("https://github.com/", ""), ...extra } = {}) => ({ id: url, title, ...extra, control: () => <a className="out" href={url} target="_blank" rel="noreferrer">{text}<Icon name="out" /></a> });
const version = __COMMIT__ && link("settings.version", `${SOURCE}/commit/${__COMMIT__.replace("+", "")}`, { text: __COMMIT__, words: "version commit build" }); // see vite.config.js

/** `words` are found by the search too. A row's `title` is a key in locales/*.json, its `name` a name that is the same everywhere. */
const PAGES = [
  { id: "general", icon: "settings", sections: [{ rows: [
    { id: "layout", title: "settings.layout", words: "layout tabs sidebar navigation", options: ["settings.tabs", "settings.sidebar"],
      control: (p, label) => <Cards label={label} value={p.layout} options={[["tabs", "settings.tabs", 3], ["sidebar", "settings.sidebar", 4]]} onChange={(layout) => setPrefs({ layout })} /> },
    { id: "view", title: "settings.view", words: "project list gallery grid view", options: ["picker.list", "picker.gallery"],
      control: (p, label) => <Cards label={label} value={p.view} options={[["list", "picker.list", 4], ["gallery", "picker.gallery", 8]]} onChange={(view) => setPrefs({ view })} /> },
    { id: "language", title: "settings.language", words: `language translation ${Object.values(LANGUAGES).join(" ")}`,
      control: (p, label) => <Select label={label} value={p.language} onChange={(language) => setPrefs({ language })} options={[["system", t("settings.system")], ...Object.entries(LANGUAGES)]} /> },
    { id: "autoSave", title: "settings.autoSave", words: "auto download save",
      control: (p, label) => <Switch label={label} on={getState().settings.autoDownload} onChange={(autoDownload) => saveSettings({ autoDownload })} /> },
  ] }, { Body: Sharing, rows: [{ id: "share", title: "share.title", words: "discord login account share link upload" }] }] },
  { id: "appearance", icon: "appearance", sections: [{ rows: [
    { id: "colors", title: "settings.colors", words: "theme color scheme light dark mode", options: ["settings.light", "settings.dark"],
      control: (p, label) => <Select label={label} value={p.colors} onChange={(colors) => setPrefs({ colors })} options={["system", "light", "dark"].map((k) => [k, t(`settings.${k}`)])} /> },
    { id: "font", title: "settings.font", words: "font typeface",
      control: (p, label) => <input className="text" aria-label={label} value={p.font} placeholder="system-ui" spellCheck="false" autoComplete="off" onChange={(e) => setPrefs({ font: e.target.value })} /> },
    { id: "scale", title: "settings.scale", words: "zoom size scale",
      control: (p, label) => <Select label={label} value={p.scale} onChange={(scale) => setPrefs({ scale: Number(scale) })} options={SCALES.map((s) => [s, `${s}%`])} /> },
    { id: "motion", title: "settings.motion", words: "reduce motion animation",
      control: (p, label) => <Select label={label} value={p.motion} onChange={(motion) => setPrefs({ motion })} options={[["system", t("settings.system")], ["on", t("option.on")], ["off", t("option.off")]]} /> },
  ] }] },
  { id: "shortcuts", icon: "keys", words: "keyboard hotkey keys import export", Body: Shortcuts, sections: Object.values(GROUPS).map((rows) => ({ rows: rows.map(([id, title, , values]) => ({ id: `key.${id}`, title, values })) })) },
  { id: "about", icon: "info", words: "about license credits", sections: [
    { rows: [version, link("settings.source", SOURCE, { words: "github source" })].filter(Boolean) },
    { title: "settings.engines", rows: [["TurboTurboWarp", "https://github.com/TurboTurboWarp/1"], ["FastWarp", "https://github.com/rbstxt/fastwarp"], ["TurboWarp", "https://github.com/TurboWarp/scaffolding"]]
      .map(([name, url]) => link(null, url, { name })) },
    { name: "UI", rows: [link(null, "https://github.com/anomalyco/opencode", { name: "OpenCode", words: "ui design credits" })] },
  ] },
];
const titleOf = (row) => row.name ?? t(row.title, row.values);
const entries = () => PAGES.flatMap((page) => {
  const place = t(`settings.${page.id}`);
  return [{ id: page.id, page: page.id, icon: page.icon, title: place, place: "", words: page.words ?? "", top: true },
    ...page.sections.flatMap((s) => s.rows.map((row) => ({ id: row.id, page: page.id, target: row.id, title: titleOf(row), place, words: [row.words, ...(row.options ?? []).map((k) => t(k))].join(" "), top: false })))];
});

function Found({ text, query }) {
  const at = findIn(text, query);
  return <span className="title">{at ? <>{text.slice(0, at[0])}<mark>{text.slice(at[0], at[1])}</mark>{text.slice(at[1])}</> : text}</span>;
}

function Results({ found, active, query, onHover, onOpen }) {
  if (!found.length) return <p className="none" id="settings-none" role="status">{t("settings.noResults", { query: query.trim() })}</p>;
  return (
    <div className="results" id="settings-results" role="listbox" aria-label={t("settings.search")}>
      {[["settings.pages", true], ["settings.title", false]].map(([title, top]) => found.some((e) => e.top === top) && (
        <div key={title} role="group" aria-label={t(title)}>
          <h3>{t(title)}</h3>
          {found.map((e, i) => e.top === top && (
            <button key={e.id} type="button" tabIndex={-1} id={`settings-result-${i}`} role="option" aria-selected={i === active} onPointerMove={() => onHover(i)} onClick={() => onOpen(e)}>
              {e.icon && <Icon name={e.icon} />}<Found text={e.title} query={query} />{e.place && <small>{e.place}</small>}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

export function Preferences({ page: id }) {
  const prefs = usePrefs();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [shown, setShown] = useState(null); // {target}: the row that a result opened
  const input = useRef(), panel = useRef();
  const page = PAGES.find((p) => p.id === id);
  const searching = Boolean(query.trim());
  const found = searching ? searchEntries(entries(), query) : [];

  const search = (text) => { setQuery(text); setActive(0); };
  const open = (e) => { openSettings(e.page); setShown({ target: e.target }); };
  const move = (n) => {
    const next = (active + n + found.length) % found.length;
    setActive(next);
    document.getElementById(`settings-result-${next}`)?.scrollIntoView({ block: "nearest" });
  };
  const press = (e) => {
    if (e.nativeEvent.isComposing) return;
    const act = { ArrowDown: found.length && (() => move(1)), ArrowUp: found.length && (() => move(-1)), Enter: found.length && (() => open(found[active])), Escape: query && (() => search("")) }[e.key];
    if (act) { e.preventDefault(); act(); }
  };
  useEffect(() => {
    if (!shown) return;
    const row = shown.target && document.getElementById(`setting-${shown.target}`);
    if (!row) { panel.current.scrollTop = 0; return; }
    row.scrollIntoView({ block: "center" });
    row.animate([{ background: "var(--active)" }, { background: "var(--active)", offset: .4 }, { background: "transparent" }], { duration: 1800, easing: "ease-out" });
  }, [shown]);
  useEffect(() => {
    const close = (e) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) closeSettings(); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, []);

  return (
    <div className="preferences" ref={panel}>
      <div className="rail">
        <button type="button" className="quiet item" onClick={closeSettings}><Icon name="back" />{t("settings.back")}</button>
        <div className="find" data-filled={Boolean(query)}>
          <Icon name="search" />
          <input ref={input} {...keyed("search")} role="combobox" aria-expanded={searching} aria-controls="settings-results" aria-activedescendant={found.length ? `settings-result-${active}` : undefined}
            aria-label={t("settings.search")} placeholder={t("settings.search")} spellCheck="false" autoComplete="off" value={query} onChange={(e) => search(e.target.value)} onKeyDown={press} />
          {query && <button type="button" className="quiet" aria-label={t("settings.clearSearch")} title={t("settings.clearSearch")} onClick={() => { search(""); input.current.focus(); }}><Icon name="close" /></button>}
        </div>
        {searching ? <Results found={found} active={active} query={query} onHover={setActive} onOpen={open} /> : (
          <div className="pages">
            {PAGES.map((p) => <button key={p.id} type="button" className={`quiet item ${p === page ? "active" : ""}`} aria-current={p === page} onClick={() => open({ page: p.id })}><Icon name={p.icon} />{t(`settings.${p.id}`)}</button>)}
          </div>
        )}
      </div>
      <div className="page">
        {page.Body ? <page.Body title={t(`settings.${page.id}`)} prefs={prefs} /> : <h1>{t(`settings.${page.id}`)}</h1>}
        {!page.Body && page.sections.map((s, i) => s.Body ? <s.Body key={i} /> : (
          <section key={i}>
            {(s.name || s.title) && <h2>{s.name ?? t(s.title)}</h2>}
            <ul>{s.rows.map((row) => <li key={row.id} id={`setting-${row.id}`}><span>{titleOf(row)}</span>{row.control(prefs, titleOf(row))}</li>)}</ul>
          </section>
        ))}
      </div>
    </div>
  );
}
