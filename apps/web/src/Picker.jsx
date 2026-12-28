/** Chooses projects from what users share or studios hold. */
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon.jsx";
import { Settings } from "./Settings.jsx";
import { language, list, say, t, withKey } from "./i18n.js";
import { LIST_URL, ORDERS, arrange, readList } from "./lists.js";
import { saveSettings } from "./runner.js";

const AT_ONCE = 200; // projects read before the visitor asks for more

/** Reads the lists one after the other. */
function useLists(lists) {
  const [state, setState] = useState({ projects: [], titles: [], place: [0, 0], loading: true, error: null });
  const [round, setRound] = useState(0);
  useEffect(() => {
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
        setState((s) => ({ ...s, loading: false }));
      } catch (error) {
        if (!signal.aborted) setState((s) => ({ ...s, loading: false, error: error.say ?? error.message }));
      }
    })();
    return () => controller.abort();
  }, [round]);
  return { ...state, more: state.place[0] < lists.length, read: () => setRound((n) => n + 1) };
}

export function Picker({ lists, settings, added, onAdd, onClose }) {
  const { projects, titles, loading, error, more, read } = useLists(lists);
  const [chosen, setChosen] = useState(new Set());
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState("listed");
  const last = useRef(null); // Shift extends the choice from here
  const shown = arrange(projects, query, order);
  const all = shown.length > 0 && shown.every((p) => chosen.has(p.id));
  const some = shown.some((p) => chosen.has(p.id));
  const orders = Object.keys(ORDERS).filter((key) => key !== "views" || projects.some((p) => p.views !== undefined));

  const choose = (ids, on) => setChosen((old) => {
    const next = new Set(old);
    for (const id of ids) if (on) next.add(id); else next.delete(id);
    return next;
  });
  const toggle = (id, on, extend) => {
    const [a, b] = [shown.findIndex((p) => p.id === last.current), shown.findIndex((p) => p.id === id)].sort((x, y) => x - y);
    choose(extend && a >= 0 ? shown.slice(a, b + 1).map((p) => p.id) : [id], on);
    last.current = id;
  };
  const submit = () => onAdd(arrange(projects, "", order).filter((p) => chosen.has(p.id))
    .map(({ id, title, author }) => ({ pid: id, address: `/${id}`, options: {}, title, author: author ?? (lists.length === 1 ? titles[0] : undefined) })));

  useEffect(() => {
    const close = (e) => { if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector(":popover-open")) onClose(); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, []);

  return (
    <form className="picker" onSubmit={(e) => { e.preventDefault(); if (chosen.size) submit(); }}>
      <header>
        <h1>{lists.length === 1 ? <a href={LIST_URL[lists[0].kind](lists[0].id)} target="_blank" rel="noreferrer">{titles[0] ?? lists[0].id}</a> : (titles.length ? list(titles) : t("list.name"))}</h1>
        <span role="status">{t(loading ? "projects.loading" : more ? "projects.more" : "projects.count", { n: projects.length })}</span>
        <span className="space" />
        <button type="button" className="quiet square" title={withKey("picker.close", "Esc")} aria-label={t("picker.close")} onClick={onClose}><Icon name="close" /></button>
      </header>
      <div className="tools">
        <input type="checkbox" aria-label={t("picker.all")} title={t("picker.all")} checked={all} disabled={!shown.length}
          ref={(el) => { if (el) el.indeterminate = some && !all; }} onChange={() => choose(shown.map((p) => p.id), !all)} />
        <label className="search"><Icon name="search" /><input type="search" autoFocus value={query} placeholder={t("picker.search")} aria-label={t("picker.filter")}
          onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); if (e.key === "Escape" && query) { e.preventDefault(); setQuery(""); } }} /></label>
        <span className="space" />
        <label className="select"><span className="sr-only">{t("picker.order")}</span>
          <select value={order} title={t("picker.order")} onChange={(e) => setOrder(e.target.value)}>{orders.map((key) => <option key={key} value={key}>{t(`order.${key}`)}</option>)}</select></label>
      </div>
      <div className="choices">
        <ul>
          {shown.map((p) => (
            <li key={p.id}>
              <label className="choice" onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}>
                <input type="checkbox" checked={chosen.has(p.id)} onChange={(e) => toggle(p.id, e.target.checked, e.nativeEvent.shiftKey)} />
                <img src={`https://uploads.scratch.mit.edu/get_image/project/${p.id}_144x108.png`} alt="" loading="lazy" />
                <span className="title">{p.title || t("picker.untitled")}{added.has(p.id) ? <small>{t("picker.added")}</small> : p.author && <small>{p.author}</small>}</span>
                {p.views !== undefined && <small>{t("picker.views", { n: p.views })}</small>}
                {p.shared && <small>{new Date(p.shared).toLocaleDateString(language())}</small>}
              </label>
            </li>
          ))}
        </ul>
        {error ? <p role="alert"><span className="bad">{say(error)}</span> <button type="button" className="quiet" onClick={read}>{t("job.retry")}</button></p>
          : loading ? !projects.length && <p>{t("picker.loading")}</p>
          : more ? <p><button type="button" className="quiet" onClick={read}>{t("picker.next")}</button></p>
          : !shown.length && <p>{t(projects.length ? "picker.noMatch" : "picker.none")}</p>}
      </div>
      <div className="bar">
        <Settings value={settings} onChange={saveSettings} />
        <span className="space" />
        <button className="primary" disabled={!chosen.size}>{chosen.size ? t("picker.render", { n: chosen.size }) : t("picker.choose")}</button>
      </div>
    </form>
  );
}
