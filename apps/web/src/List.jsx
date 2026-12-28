/** The projects, down the side or as tabs across the top. */
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon.jsx";
import { Key, keyText, keyed } from "./Key.jsx";
import { t, withKey } from "./i18n.js";
import { useDock, useRowMotion } from "./motion.js";
import * as run from "./runner.js";

const SECTIONS = [
  ["idle", (j) => ["ready", "stopped", "error"].includes(j.status)],
  ["busy", run.isBusy],
  ["done", (j) => j.status === "done" && !j.saved],
  ["saved", (j) => j.status === "done" && j.saved],
];
const folds = () => { try { return JSON.parse(localStorage.getItem("folded")) ?? []; } catch { return []; } };

/** Removes many projects at once. Asks by changing its own label, but only where work would be lost. */
function Clear({ jobs, name, children, className }) {
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!asking) return;
    const timer = setTimeout(() => setAsking(false), 4000);
    return () => clearTimeout(timer);
  }, [asking]);
  const press = () => {
    if (!asking && jobs.some(run.isUnsaved)) return setAsking(true);
    setAsking(false);
    run.removeAll(jobs.map((j) => j.id));
  };
  return (
    <button className={`quiet clear ${className} ${asking ? "bad asking" : ""}`} aria-label={asking ? undefined : name} title={asking ? undefined : name}
      onClick={press} onBlur={() => setAsking(false)}>{asking ? t("list.confirm", { n: jobs.length }) : children}</button>
  );
}

const Progress = ({ job }) => run.isBusy(job) && job.status !== "queued" && <i style={{ scale: `${job.status === "rendering" ? job.progress : 0} 1` }} />;
const Remove = ({ job }) =>
  <button className="quiet square remove" aria-label={t("list.removeOne", { title: job.title })} title={t("list.remove")} onClick={() => run.remove(job.id)}><Icon name="close" /></button>;

/** [ and ] go to the projects before and after the selected one. */
const neighbors = (order, selected) => {
  const at = order.indexOf(selected);
  return { [order[at - 1]]: "[", [order[at + 1]]: "]" };
};

function Links({ page }) {
  return (
    <>
      <button className={`quiet square ${page ? "active" : ""}`} {...keyed("⌘,")} title={withKey("settings.title", keyText("⌘,"))} aria-label={t("settings.title")} aria-current={Boolean(page)}
        onClick={() => (page ? run.closeSettings() : run.openSettings())}><Icon name="cog" /></button>
      <a className="quiet square button" href="https://github.com/rbstxt/simplerender" target="_blank" rel="noreferrer" title="GitHub" aria-label="GitHub"><Icon name="github" /></a>
    </>
  );
}

function Row({ place, job, active, hotkey, text }) {
  return (
    <li data-row={place} className={active ? "active" : ""}>
      <button className="row" aria-current={active} {...(hotkey && keyed(hotkey))} onClick={() => run.select(job.id)}>
        {job.thumbnail ? <img src={job.thumbnail} alt="" /> : <span className="thumb" />}
        <span className="name">{job.title}<small className={job.status === "error" ? "bad" : ""}>{text}</small></span>
      </button>
      <Remove job={job} />
      <Progress job={job} />
    </li>
  );
}

export function Sidebar({ jobs, selected, page, statusText, onNew }) {
  const [folded, setFolded] = useState(folds);
  const { dock, toggle } = useDock();
  const list = useRef();
  const fold = (key) => {
    const next = folded.includes(key) ? folded.filter((k) => k !== key) : [...folded, key];
    setFolded(next);
    localStorage.setItem("folded", JSON.stringify(next));
  };
  const sections = SECTIONS.map(([key, holds]) => ({ key, name: t(`list.${key}`), jobs: jobs.filter(holds), open: !folded.includes(key) })).filter((s) => s.jobs.length);
  const hotkeys = neighbors(sections.flatMap((s) => (s.open ? s.jobs.map((j) => j.id) : [])), selected);
  useRowMotion(list, sections.map((s) => [s.key, s.open, ...s.jobs.map((j) => j.id)]).join());
  return (
    <div className="side" data-dock={dock}>
      <button className="quiet square toggle" {...keyed("⌘B")} aria-label={t("list.sidebar")} aria-expanded={dock === "open"} onClick={toggle}><Icon name="sidebar" /><Icon name="sidebarOpen" /></button>
      <nav aria-label={t("list.name")}>
        <button className={selected || page ? "row" : "row active"} {...keyed("N")} onClick={onNew}><Icon name="add" />{t("list.new")}<Key>N</Key></button>
        <div className="sections" ref={list}>
          {sections.map((s) => (
            <section key={s.key} aria-label={s.name}>
              <div className="head" data-row={s.key}>
                <button className="fold" aria-expanded={s.open} onClick={() => fold(s.key)}>{s.name}{!s.open && <small>{s.jobs.length}</small>}</button>
                <Clear jobs={s.jobs} name={t("list.clearSection", { section: s.name })} className="square"><Icon name="close" /></Clear>
              </div>
              {s.open && <ul>{s.jobs.map((j) => <Row key={j.id} place={`${s.key} ${j.id}`} job={j} active={j.id === selected} hotkey={hotkeys[j.id]} text={statusText(j)} />)}</ul>}
            </section>
          ))}
          {jobs.length > 0 && <Clear jobs={jobs} className="all">{t("list.clear")}</Clear>}
        </div>
        <footer><Links page={page} /></footer>
      </nav>
    </div>
  );
}

export function Tabs({ jobs, selected, page, statusText, onNew }) {
  const list = useRef();
  const hotkeys = neighbors(jobs.map((j) => j.id), selected);
  useRowMotion(list, jobs.map((j) => j.id).join());
  useEffect(() => { list.current.querySelector(".active")?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [selected]);
  return (
    <nav className="tabs" aria-label={t("list.name")}>
      <ul ref={list}>
        {jobs.map((j) => (
          <li key={j.id} data-row={j.id} className={j.id === selected ? "active" : ""} data-status={j.status === "done" && !j.saved ? "unsaved" : j.status}>
            <button className="tab" aria-current={j.id === selected} title={`${j.title}\n${statusText(j)}`} {...(hotkeys[j.id] && keyed(hotkeys[j.id]))} onClick={() => run.select(j.id)}><span>{j.title}</span></button>
            <Remove job={j} />
            <Progress job={j} />
          </li>
        ))}
      </ul>
      <button className={`quiet square ${selected || page ? "" : "active"}`} {...keyed("N")} title={withKey("list.new", "N")} aria-label={t("list.new")} onClick={onNew}><Icon name="add" /></button>
      <span className="space" />
      {jobs.length > 0 && <Clear jobs={jobs} name={t("list.clear")} className="square"><Icon name="trash" /></Clear>}
      <Links page={page} />
    </nav>
  );
}
