import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon.jsx";
import { Key, keyed } from "./Key.jsx";
import { useDock, useRowMotion } from "./motion.js";
import * as run from "./runner.js";

const SECTIONS = [
  ["idle", "未処理", (j) => ["ready", "stopped", "error"].includes(j.status)],
  ["busy", "処理中", run.isBusy],
  ["done", "準備完了", (j) => j.status === "done" && !j.saved],
  ["saved", "ダウンロード済み", (j) => j.status === "done" && j.saved],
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
      onClick={press} onBlur={() => setAsking(false)}>{asking ? `${jobs.length}件を消す` : children}</button>
  );
}

function Row({ place, job, active, hotkey, text }) {
  return (
    <li data-row={place} className={active ? "active" : ""}>
      <button className="row" aria-current={active} {...(hotkey && keyed(hotkey))} onClick={() => run.select(job.id)}>
        {job.thumbnail ? <img src={job.thumbnail} alt="" /> : <span className="thumb" />}
        <span className="name">{job.title}<small className={job.status === "error" ? "bad" : ""}>{text}</small></span>
      </button>
      <button className="quiet square remove" aria-label={`${job.title}を一覧から消す`} title="一覧から消す" onClick={() => run.remove(job.id)}><Icon name="close" /></button>
      {run.isBusy(job) && job.status !== "queued" && <i style={{ scale: `${job.status === "rendering" ? job.progress : 0} 1` }} />}
    </li>
  );
}

export function Sidebar({ jobs, selected, statusText, onNew }) {
  const [folded, setFolded] = useState(folds);
  const { dock, toggle } = useDock();
  const list = useRef();
  const fold = (key) => {
    const next = folded.includes(key) ? folded.filter((k) => k !== key) : [...folded, key];
    setFolded(next);
    localStorage.setItem("folded", JSON.stringify(next));
  };
  const sections = SECTIONS.map(([key, name, holds]) => ({ key, name, jobs: jobs.filter(holds), open: !folded.includes(key) })).filter((s) => s.jobs.length);
  const order = sections.flatMap((s) => (s.open ? s.jobs.map((j) => j.id) : []));
  const at = order.indexOf(selected);
  useRowMotion(list, sections.map((s) => [s.key, s.open, ...s.jobs.map((j) => j.id)]).join());
  const hotkeys = { [order[at - 1]]: "[", [order[at + 1]]: "]" };
  return (
    <div className="side" data-dock={dock}>
    <button className="quiet square toggle" {...keyed("⌘B")} aria-label="サイドバー" aria-expanded={dock === "open"} onClick={toggle}><Icon name="sidebar" /><Icon name="sidebarOpen" /></button>
    <nav aria-label="作品">
      <button className={selected ? "row" : "row active"} {...keyed("N")} onClick={() => { onNew(); document.querySelector(".url textarea")?.focus(); }}><Icon name="add" />新しい作品<Key>N</Key></button>
      <div className="sections" ref={list}>
        {sections.map((s) => (
          <section key={s.key} aria-label={s.name}>
            <div className="head" data-row={s.key}>
              <button className="fold" aria-expanded={s.open} onClick={() => fold(s.key)}>{s.name}{!s.open && <small>{s.jobs.length}</small>}</button>
              <Clear jobs={s.jobs} name={`${s.name}をすべて消す`} className="square"><Icon name="close" /></Clear>
            </div>
            {s.open && <ul>{s.jobs.map((j) => <Row key={j.id} place={`${s.key} ${j.id}`} job={j} active={j.id === selected} hotkey={hotkeys[j.id]} text={statusText(j)} />)}</ul>}
          </section>
        ))}
      </div>
      {jobs.length > 0 && <Clear jobs={jobs} className="all">一覧をクリア</Clear>}
      <footer>
        <a href="https://github.com/rbstxt/simplerender">GitHub</a>
        <a href="https://github.com/TurboTurboWarp/1">TurboTurboWarp</a>
        <a href="https://github.com/rbstxt/fastwarp">FastWarp</a>
        <a href="https://github.com/TurboWarp/scaffolding">TurboWarp</a>
      </footer>
    </nav>
    </div>
  );
}
