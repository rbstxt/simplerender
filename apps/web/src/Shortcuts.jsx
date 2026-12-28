/** The page where the keys are changed: OpenCode's, with one key at a time. */
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon.jsx";
import { fixedText } from "./Key.jsx";
import { list, t } from "./i18n.js";
import { setPrefs } from "./prefs.js";
import { findIn } from "./search.js";
import { FIXED, GROUPS, exportKeys, importKeys, isOwn, keyIn, keysOf, partsOf, showKey, usersOf, withDefault, withKeys } from "./shortcuts.js";

const SECTIONS = [["app", "settings.app"], ["list", "settings.view"], ["player", "settings.player"]];
const Caps = ({ name }) => <span className="caps">{partsOf(name).map((part, i) => <kbd key={i}>{part}</kbd>)}</span>;

function save() {
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([exportKeys()], { type: "application/json" })), download: "simplerender-shortcuts.json" });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

/** `capture`: {id} while it waits for a key, and with {key, commands, fixed} when others use that key. */
function Row({ id, title, capture, setCapture }) {
  const keys = keysOf(id);
  const mine = capture?.id === id;
  const { key, commands = [], fixed = [] } = mine ? capture : {};
  const set = (next) => { setCapture(null); setPrefs({ keys: next }); };
  return (
    <li id={`setting-key.${id}`} data-capturing={mine || undefined}>
      <span>{title}{isOwn(id) && !mine && <i className="changed" />}</span>
      <span className="shortcut">
        {mine && !key && keys.length > 0 && <button type="button" className="quiet bad" aria-label={`${title}: ${t("settings.unbind")}`} onClick={() => set(withKeys(id, []))}>{t("settings.unbind")}</button>}
        {isOwn(id) && !mine && <button type="button" className="quiet square" title={t("settings.reset")} aria-label={`${title}: ${t("settings.reset")}`} onClick={() => {
          // Its own keys may belong to something else by now.
          const back = keysOf(id, withDefault(id));
          const taken = back.flatMap((k) => usersOf(k, id).commands.map((c) => c.id));
          if (taken.length) setCapture({ id, key: back[0], ...usersOf(back[0], id), keys: back, from: taken });
          else set(withDefault(id));
        }}><Icon name="undo" /></button>}
        <button type="button" className={`quiet record ${mine ? "active" : ""}`} aria-pressed={mine} onClick={(e) => { e.currentTarget.blur(); setCapture(mine ? null : { id }); }}>
          {key ? <Caps name={key} /> : mine ? t("settings.pressKeys") : keys.length ? keys.map((k) => <Caps key={k} name={k} />) : t("settings.unassigned")}
        </button>
      </span>
      {key && (
        <div className="conflict">
          <span role="alert">{t("settings.conflict", { key: showKey(key), titles: list([...commands.map((c) => t(c.name, c.values)), ...fixed.map(([, name]) => t(name))]) })}</span>
          <button type="button" className="quiet" onClick={() => setCapture(null)}>{t("settings.cancel")}</button>
          {!fixed.length && <button type="button" className="primary" autoFocus onClick={() => set(withKeys(id, capture.keys ?? [key], capture.from ?? commands.map((c) => c.id)))}>{t("settings.replace")}</button>}
        </div>
      )}
    </li>
  );
}

export function Shortcuts({ title, prefs }) {
  const [capture, setCapture] = useState(null);
  const [query, setQuery] = useState("");
  const [wanted, setWanted] = useState(null); // the key to search for, "" until one is pressed
  const [problem, setProblem] = useState(false);
  const file = useRef(), input = useRef(), find = useRef();

  useEffect(() => {
    if (!capture && wanted === null) return;
    const stop = () => { setCapture(null); setWanted(null); };
    const press = (e) => {
      if (e.key === "Tab") return stop();
      if (capture?.key && e.key !== "Escape") return; // for the buttons beside the question
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (e.key === "Escape") return capture?.key && !capture.keys ? setCapture({ id: capture.id }) : stop();
      if (capture && /^(?:Backspace|Delete)$/.test(keyIn(e))) {
        setCapture(null);
        return setPrefs({ keys: withKeys(capture.id, []) });
      }
      const key = keyIn(e);
      if (!key) return;
      if (!capture) return setWanted(key);
      const users = usersOf(key, capture.id);
      if (users.commands.length + users.fixed.length) return setCapture({ id: capture.id, key, ...users });
      setCapture(null);
      setPrefs({ keys: withKeys(capture.id, [key]) });
    };
    const point = (e) => { if (!e.target.closest?.("[data-capturing]")) stop(); };
    window.addEventListener("keydown", press, true);
    window.addEventListener("pointerdown", point, true);
    return () => {
      window.removeEventListener("keydown", press, true);
      window.removeEventListener("pointerdown", point, true);
    };
  }, [capture, wanted]);

  const open = async (chosen) => {
    if (!chosen) return;
    try {
      setPrefs({ keys: importKeys(await chosen.text()) });
      setProblem(false);
    } catch {
      setProblem(true);
    }
  };
  const matches = (name, keys) => (wanted ? keys.includes(wanted) : !query.trim() || findIn(name, query) || keys.some((k) => findIn(showKey(k), query)));
  const sections = SECTIONS.map(([group, heading]) => ({
    heading,
    rows: GROUPS[group].map(([id, name, , values]) => ({ id, title: t(name, values) })).filter((r) => matches(r.title, keysOf(r.id))),
    fixed: FIXED[group].filter(([, name, keys]) => matches(t(name), keys)),
  })).filter((s) => s.rows.length + s.fixed.length);

  return (
    <>
      <header>
        <h1>{title}</h1>
        <button type="button" className="quiet" disabled={!Object.keys(prefs.keys).length} onClick={() => setPrefs({ keys: {} })}>{t("settings.resetKeys")}</button>
        <button type="button" className="quiet" onClick={() => file.current.click()}>{t("settings.import")}</button>
        <button type="button" className="quiet" onClick={save}>{t("settings.export")}</button>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { open(e.target.files[0]); e.target.value = ""; }} />
      </header>
      {problem && <p className="bad" role="alert">{t("settings.badKeys")}</p>}
      <div className="find" ref={find} data-filled="true" data-capturing={wanted !== null || undefined}>
        <Icon name="search" />
        {wanted === null
          ? <input ref={input} aria-label={t("settings.findKeys")} placeholder={t("settings.findKeys")} spellCheck="false" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Escape" && query) { e.preventDefault(); setQuery(""); } }} />
          : <span className="wanted">{wanted ? <Caps name={wanted} /> : t("settings.pressKeys")}</span>}
        {(query || wanted) && <button type="button" className="quiet" aria-label={t("settings.clearSearch")} title={t("settings.clearSearch")} onClick={() => { setQuery(""); if (wanted) setWanted(""); }}><Icon name="close" /></button>}
        <button type="button" className={`quiet ${wanted === null ? "" : "active"}`} aria-pressed={wanted !== null} title={t("settings.recordKeys")} aria-label={t("settings.recordKeys")}
          onClick={(e) => { e.currentTarget.blur(); setQuery(""); setWanted(wanted === null ? "" : null); }}><Icon name="keys" /></button>
      </div>
      {sections.map((s) => (
        <section key={s.heading}>
          <h2>{t(s.heading)}</h2>
          <ul>
            {s.rows.map((r) => <Row key={r.id} {...r} capture={capture} setCapture={setCapture} />)}
            {s.fixed.map(([id, name, keys]) => <li key={id}><span>{t(name)}</span><kbd>{fixedText(keys)}</kbd></li>)}
          </ul>
        </section>
      ))}
      {!sections.length && <p className="none" role="status">{t("settings.noResults", { query: wanted ? showKey(wanted) : query.trim() })}</p>}
    </>
  );
}
