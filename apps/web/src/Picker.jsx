/** Chooses projects from what users share or studios hold. */
import { useEffect, useId, useRef, useState } from "react";
import { Details } from "./Details.jsx";
import { picture } from "./project.js";
import { Icon } from "./Icon.jsx";
import { Key, KeyList, hint, keyed } from "./Key.jsx";
import { Settings } from "./Settings.jsx";
import { language, list, say, t } from "./i18n.js";
import { LIST_URL, ORDERS, arrange, readList } from "./lists.js";
import { usePrefs } from "./prefs.js";
import { addProjects, closeExplorers, saveSettings, select, updateExplorer } from "./runner.js";
import { Select } from "./Select.jsx";
import { GROUPS, keyIn, keysOf } from "./shortcuts.js";

const AT_ONCE = 80; // projects read before the visitor scrolls on

/** Reads the lists one after the other. */
function useLists(lists) {
  const [state, setState] = useState({ projects: [], titles: [], place: [0, 0], loading: true, error: null });
  const [round, setRound] = useState(0);
  const done = useRef(null); // the effect also runs when the page is shown again
  useEffect(() => {
    if (done.current === round) return;
    const controller = new AbortController(), { signal } = controller;
    (async () => {
      let { projects, titles, place: [at, offset] } = state;
      const enough = projects.length + AT_ONCE;
      setState((s) => ({ ...s, loading: true, error: null }));
      try {
        while (at < lists.length && projects.length < enough) {
          const page = await readList(lists[at], offset, signal);
          if (signal.aborted) return;
          if (!offset) titles = [...titles, page.title || lists[at].id];
          const known = new Set(projects.map((p) => p.id));
          projects = [...projects, ...page.projects.filter((p) => !known.has(p.id))];
          [at, offset] = page.next === null ? [at + 1, 0] : [at, page.next];
          setState({ projects, titles, place: [at, offset], loading: true, error: null });
        }
        done.current = round;
        setState((s) => ({ ...s, loading: false }));
      } catch (error) {
        if (signal.aborted) return;
        done.current = round;
        setState((s) => ({ ...s, loading: false, error: error.say ?? error.message }));
      }
    })();
    return () => controller.abort();
  }, [round]);
  return { ...state, more: state.place[0] < lists.length, read: () => setRound((n) => n + 1) };
}

const VIEWS = ["list", "gallery"];

function Project({ id, project: p, chosen, current, added, onPress }) {
  return (
    <li id={id} className="choice" role="option" aria-selected={chosen} data-current={current || undefined} onClick={onPress} onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}>
      <img src={picture(p.id, "240x180")} alt="" loading="lazy" />
      <span className="title">{p.title || t("picker.untitled")}{added ? <small>{t("picker.added")}</small> : p.author && <small>{p.author}</small>}</span>
      {p.views !== undefined && <small>{t("picker.views", { n: p.views })}</small>}
      {p.shared && <small>{new Date(p.shared).toLocaleDateString(language())}</small>}
    </li>
  );
}

export function Picker({ explorer: { id: explorer, lists }, settings, added }) {
  const prefix = useId();
  const rowId = (p) => `${prefix}${p.id}`;
  const { projects, titles, loading, error, more, read } = useLists(lists);
  const [chosen, setChosen] = useState(new Set());
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState("listed");
  const [view, setView] = useState(usePrefs().view);
  const [detailed, setDetailed] = useState(() => localStorage.getItem("details") !== "closed");
  const [cursor, setCursor] = useState(null);
  const range = useRef(null); // Shift chooses everything from `from`, besides `base`
  const search = useRef(), grid = useRef(), help = useRef();
  const shown = arrange(projects, query, order);
  const current = shown.find((p) => p.id === cursor) ?? shown[0];
  const bottom = useRef();
  useEffect(() => {
    if (loading || error || !more) return;
    // Sorting needs them all. Otherwise the next ones are read shortly before they come into view.
    if (order !== "listed") return void read();
    const watch = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) read(); }, { root: bottom.current.closest(".choices"), rootMargin: "0px 0px 1200px" });
    watch.observe(bottom.current);
    return () => watch.disconnect();
  }, [loading, error, more, order, shown.length]);
  const all = shown.length > 0 && shown.every((p) => chosen.has(p.id));
  const some = shown.some((p) => chosen.has(p.id));
  const orders = Object.keys(ORDERS).filter((key) => key !== "views" || projects.some((p) => p.views !== undefined));
  const byId = new Map(projects.map((p) => [p.id, p]));

  const choose = (ids, on) => {
    const next = new Set(chosen);
    for (const id of ids) if (on) next.add(id); else next.delete(id);
    setChosen(next);
    return next;
  };
  const toggle = (id) => {
    const next = choose([id], !chosen.has(id));
    setCursor(id);
    range.current = { from: id, base: next };
  };
  const only = (id) => {
    setChosen(new Set([id]));
    setCursor(id);
    range.current = { from: id, base: new Set() };
  };
  const extend = (id) => {
    range.current ??= { from: current.id, base: chosen };
    const { from, base } = range.current;
    const [a, b] = [shown.findIndex((p) => p.id === from), shown.findIndex((p) => p.id === id)].sort((x, y) => x - y);
    setChosen(new Set([...base, ...shown.slice(Math.max(0, a), b + 1).map((p) => p.id)]));
    setCursor(id);
  };
  /** Fingers have no keys to add with. */
  const click = (e, id) => {
    if (e.shiftKey && view === "list") extend(id);
    else if (e.shiftKey || e.metaKey || e.ctrlKey || matchMedia("(hover: none)").matches) toggle(id);
    else only(id);
  };
  const clear = () => { setChosen(new Set()); range.current = null; };
  const chooseAll = (on) => { choose(shown.map((p) => p.id), on); range.current = null; };
  const go = (index, extending) => {
    const next = shown[Math.max(0, Math.min(shown.length - 1, index))];
    if (!next) return;
    if (extending) extend(next.id);
    else { setCursor(next.id); range.current = null; }
    document.getElementById(rowId(next))?.scrollIntoView({ block: "nearest" });
  };
  const showDetails = (on) => { setDetailed(on); localStorage.setItem("details", on ? "open" : "closed"); };
  const submit = () => {
    addProjects(arrange(projects, "", order).filter((p) => chosen.has(p.id)).map(({ id, title, author }) => ({ pid: id, address: `/${id}`, options: {}, title, author: author ?? (lists.length === 1 ? titles[0] : undefined) })));
    clear();
  };
  const close = () => closeExplorers([explorer]);
  useEffect(() => {
    if (projects.length || (!loading && !error)) updateExplorer(explorer, { ...(titles.length && { title: titles.join(", ") }), n: projects.length, more, cover: projects[0]?.id });
  }, [projects.length, titles.length, more, loading]);

  const press = useRef();
  press.current = (e) => {
    if (e.defaultPrevented || e.isComposing || e.target.closest?.("textarea, input[type=number], input[type=color]")) return;
    const typing = e.target === search.current;
    const key = keyIn(e) ?? e.key;
    const command = ["help", ...GROUPS.list.map(([id]) => id)].find((id) => keysOf(id).includes(key));
    if (command === "help" && !typing) { e.preventDefault(); return help.current.togglePopover(); }
    if (document.querySelector(":popover-open")) return;
    const button = e.target.closest?.("button, a");
    if (button && (e.key === " " || e.key === "Enter")) {
      if (document.documentElement.hasAttribute("data-tabbing")) return; // reached with Tab: press it
      button.blur();
    }
    const at = shown.indexOf(current);
    const columns = view === "gallery" && grid.current ? getComputedStyle(grid.current).gridTemplateColumns.split(" ").length : 1;
    const step = (n) => () => { search.current.blur(); go(cursor === null && !e.shiftKey ? 0 : at + n, e.shiftKey); };
    const act = {
      ArrowUp: step(-columns), ArrowDown: step(columns),
      ...(typing ? { Enter: () => { search.current.blur(); go(0); }, Escape: () => (query ? setQuery("") : search.current.blur()) } : {
        Escape: chosen.size ? clear : () => select(null), Home: () => go(0, e.shiftKey), End: () => go(shown.length - 1, e.shiftKey),
        ...(view === "gallery" && { ArrowLeft: step(-1), ArrowRight: step(1) }),
      }),
    }[key.replace(/^Shift\+/, "")] ?? (!typing && !e.repeat && { toggle: current && (() => toggle(current.id)), selectAll: () => chooseAll(true), render: chosen.size > 0 && submit }[command]);
    if (act) { e.preventDefault(); act(); }
  };
  useEffect(() => {
    const down = (e) => press.current(e);
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, []);

  return (
    <form className="picker" onSubmit={(e) => { e.preventDefault(); if (chosen.size) submit(); }}>
      <header>
        <h1>{lists.length === 1 ? <a href={LIST_URL[lists[0].kind](lists[0].id)} target="_blank" rel="noreferrer">{titles[0] ?? lists[0].id}</a> : (titles.length ? list(titles) : t("list.name"))}</h1>
        <span role="status">{t(loading ? "projects.loading" : more ? "projects.more" : "projects.count", { n: projects.length })}</span>
        <span className="space" />
        <button type="button" className="quiet square" title={t("picker.close")} aria-label={t("picker.close")} onClick={close}><Icon name="close" /></button>
      </header>
      <div className="tools">
        <input type="checkbox" aria-label={t("picker.all")} title={hint("picker.all", "selectAll")} checked={all} disabled={!shown.length}
          ref={(el) => { if (el) el.indeterminate = some && !all; }} onChange={() => chooseAll(!all)} />
        <label className="search"><Icon name="search" /><input ref={search} type="search" {...keyed("search")} value={query} placeholder={t("picker.search")} aria-label={t("picker.filter")}
          onChange={(e) => setQuery(e.target.value)} /><Key>search</Key></label>
        <span className="space" />
        <Select label={t("picker.order")} value={order} onChange={setOrder} options={orders.map((key) => [key, t(`order.${key}`)])} />
        <span className="views" role="group">
          {VIEWS.map((key) => <button key={key} type="button" className={`quiet square ${view === key ? "active" : ""}`} aria-pressed={view === key} title={hint(`picker.${key}`, "view")} aria-label={t(`picker.${key}`)}
            {...(view !== key && keyed("view"))} onClick={() => setView(key)}><Icon name={key} /></button>)}
        </span>
        <button type="button" className={`quiet square info ${detailed ? "active" : ""}`} aria-pressed={detailed} {...keyed("details")} title={hint("picker.details", "details")} aria-label={t("picker.details")} onClick={() => showDetails(!detailed)}><Icon name="info" /></button>
      </div>
      <div className="columns">
        <div className="choices" data-view={view}>
          <ul ref={grid} role="listbox" aria-multiselectable="true" aria-label={t("list.name")} tabIndex={shown.length ? 0 : -1} aria-activedescendant={current && rowId(current)}>
            {shown.map((p) => <Project key={p.id} id={rowId(p)} project={p} chosen={chosen.has(p.id)} current={p.id === cursor} added={added.has(p.id)} onPress={(e) => click(e, p.id)} />)}
          </ul>
          {error ? <p role="alert"><span className="bad">{say(error)}</span> <button type="button" className="quiet" onClick={read}>{t("job.retry")}</button></p>
            : more ? <p ref={bottom}>{t("picker.loading")}</p>
            : !shown.length && <p>{t(projects.length ? "picker.noMatch" : "picker.none")}</p>}
        </div>
        {detailed && current && <Details chosen={[...chosen].map((id) => byId.get(id))} current={current} author={lists.length === 1 && lists[0].kind === "users" ? titles[0] : undefined} onClear={clear} onClose={() => showDetails(false)} />}
      </div>
      <div className="bar">
        <Settings value={settings} onChange={saveSettings} />
        <span className="space" />
        <button type="button" className="quiet square keys" popoverTarget={`${prefix}keys`} title={hint("player.keys", "help")} aria-label={t("player.keys")}><Icon name="keys" /></button>
        <button className="primary" disabled={!chosen.size}>{chosen.size ? t("picker.render", { n: chosen.size }) : t("picker.choose")}{chosen.size > 0 && <Key>render</Key>}</button>
      </div>
      <KeyList id={`${prefix}keys`} ref={help} groups={["list", "app"]} />
    </form>
  );
}
