import { Activity, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Icon } from "./Icon.jsx";
import { Key, keyed, pressKey } from "./Key.jsx";
import { Tabs, Sidebar } from "./List.jsx";
import { Picker } from "./Picker.jsx";
import { Player } from "./Player.jsx";
import { Preferences } from "./Preferences.jsx";
import { Settings } from "./Settings.jsx";
import { linkOf, megabytes, shareJob, useAccount, useCopied } from "./share.js";
import { Timeline } from "./Timeline.jsx";
import { fixed, say, t } from "./i18n.js";
import { readLinks } from "./links.js";
import { usePrefs } from "./prefs.js";
import { pageOf } from "./project.js";
import * as run from "./runner.js";

const percent = (job) => Math.round(job.progress * 100);
function statusText(job) {
  switch (job.status) {
    case "loading": return t("status.loading", { percent: percent(job) });
    case "scouting": return job.progress ? t("status.scouting", { seconds: Math.round(job.progress) }) : t("status.opening");
    case "rendering": return job.before ? t("status.before", { seconds: Math.round(job.before), total: Math.round(job.plan.startSec) }) : t("status.rendering", { percent: percent(job) });
    case "done": return `${(!job.result.settings.width && run.SIZES[job.result.height]) || `${job.result.width}×${job.result.height}`} ${Math.round(job.result.rate)}fps`;
    default: return t(`status.${job.status}`);
  }
}

function addFiles(files) {
  const projects = [...files].filter((f) => /\.sb3$/i.test(f.name));
  run.addFiles(projects);
  return projects.length > 0;
}

function Home({ settings, add }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState(null);
  const picker = useRef();
  const { projects, lists } = readLinks(text, { typed: true });
  const lines = text.split("\n").length;
  const submit = () => {
    const { unread } = readLinks(text, { typed: true });
    if (unread) setProblem(lines > 1 ? { key: "home.unreadLine", values: { line: unread } } : { key: "home.unread" });
    else if (!add(text, { typed: true })) setProblem({ key: "home.empty" });
  };
  return (
    <div className="home">
      <h1>SimpleRender</h1>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="composer url">
          <textarea rows={Math.min(12, lines)} inputMode="url" enterKeyHint="go" autoFocus autoComplete="off" spellCheck="false" value={text}
            aria-label={t("home.input")} aria-invalid={Boolean(problem)} aria-describedby={problem ? "problem" : undefined} placeholder="https://scratch.mit.edu/projects/…"
            onChange={(e) => { setText(e.target.value); setProblem(null); }}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (text.trim()) submit(); } }} />
          {projects.length > 1 && <span className="count">{t("projects.count", { n: projects.length })}</span>}
          <button className="primary square" title={t(lists.length ? "home.choose" : "home.render")} aria-label={t(lists.length ? "home.choose" : "home.render")} disabled={!text.trim()}><Icon name="up" /></button>
        </div>
        <div className="bar">
          <Settings value={settings} onChange={run.saveSettings} />
          <span className="space" />
          <button type="button" className="quiet" {...keyed("open")} onClick={() => picker.current.click()}><Icon name="file" />{t("home.openFile")}<Key>open</Key></button>
          <input ref={picker} type="file" accept=".sb3" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
        </div>
      </form>
      {problem && <p id="problem" className="hint bad" role="alert">{say(problem)}</p>}
    </div>
  );
}

const same = (a, b) => a && b && Object.keys(a).every((k) => a[k] === b[k]);


/** Shares the video that was drawn, for those who may. */
function Share({ job }) {
  const { allowed, shared } = useAccount(), [copied, copy] = useCopied();
  const { percent, id, error } = shared[job.result.url] ?? {};
  if (!allowed) return null;
  if (id) return <button className="quiet" onClick={() => copy(linkOf(id))}><Icon name={copied ? "check" : "link"} />{t(copied ? "share.copied" : "share.copy")}</button>;
  return (
    <>
      {error && <span className="advice" role="alert">{say(error)}</span>}
      <button className="quiet" disabled={percent !== undefined} onClick={() => copy(shareJob(job)).catch(() => {})}><Icon name="link" />{percent === undefined ? t("share.create") : t("share.sending", { percent })}</button>
    </>
  );
}

function JobBar({ job, offer }) {
  const busy = run.isBusy(job);
  const used = job.result;
  const next = used && run.nextEngine(used.engine);
  const changed = !used || !same(job.settings, used.settings) || job.plan !== used.plan;
  return (
    <section className="composer" aria-label={t("job.settings")}>
      {job.scout && <Timeline job={job} disabled={busy} />}
      <div className="bar">
        <fieldset disabled={busy}><Settings value={job.settings} rate={job.rate} onChange={(s) => run.changeJob(job.id, s)} /></fieldset>
        <span className="space" />
        {busy
          ? <button className="quiet" {...keyed("cancel")} onClick={() => run.cancel(job.id)}>{t("job.cancel")}<Key>cancel</Key></button>
          : <>
              {next && <span className="advice">{t(used.engine === "ttw" ? "job.odd" : "job.unstable")}{" "}
                <button className="link" {...keyed("otherEngine")} onClick={() => run.rerun(job.id, { engine: next })}>{t("job.redrawWith", { engine: run.ENGINES[next] })}</button> <Key>otherEngine</Key></span>}
              {changed && <button className={used ? "quiet" : "primary"} {...keyed("redraw")} onClick={() => run.rerun(job.id)}>{t(used ? "job.redraw" : "job.render")}<Key>redraw</Key></button>}
              {used && <Share job={job} />}
              {used && <span className="save"><a className="primary button" {...keyed("save")} href={used.url} download={`${run.fileName(job)}.mp4`} onClick={() => run.saveByHand(job.id)}><Icon name="save" />{t("job.save", { size: megabytes(used.size) })}<Key>save</Key></a>
                {offer && <span className="bubble" role="status">{t("save.offer")}<span><button className="quiet" onClick={() => run.answerOffer(false)}>{t("save.no")}</button><button className="primary" onClick={() => run.answerOffer(true)}>{t("save.yes")}</button></span></span>}
              </span>}
            </>}
      </div>
    </section>
  );
}

function Stage({ job }) {
  if (!job) return null;
  if (job.status === "rendering") return <progress value={job.progress} aria-label={t("job.progress")} />;
  if (job.status === "done") {
    return <Player key={job.result.url} src={job.result.url} fps={job.result.rate} frames={job.result.frames} name={run.fileName(job)} />;
  }
  if (job.status === "ready") {
    return (
      <button className="waiting start" onClick={() => run.rerun(job.id)}>
        {job.thumbnail && <img src={job.thumbnail} alt="" />}
        <span>
          <i><Icon name="play" /></i>
          {t("job.start")}
          {job.source.url && <small>{job.source.url}</small>}
        </span>
      </button>
    );
  }
  return (
    <div className="waiting">
      {job.thumbnail && !job.failedLoad && <img src={job.thumbnail} alt="" />}
      <div role="status">
        <p>{say(job.error) || statusText(job)}</p>
        {job.errorDetail && <p className="detail">{say(job.errorDetail)}</p>}
        {job.status === "error" && <button className="quiet" {...keyed("redraw")} onClick={() => run.rerun(job.id)}>{t("job.retry")}<Key>redraw</Key></button>}
      </div>
    </div>
  );
}

function summary(job) {
  if (job.status === "rendering" && !job.before) return t("summary.rendering", { engine: run.ENGINES[job.activeEngine], fps: Math.round(job.speed || 0) });
  if (job.status !== "done") return "";
  const r = job.result;
  return t("summary.done", { engine: run.ENGINES[r.engine], frames: r.frames, seconds: fixed(r.seconds, 1), fps: Math.round(r.fps) });
}

/** Tabs need no room at the side, so narrow windows always have them. */
function useLayout({ layout, scale }) {
  const query = `(max-width: ${7.6 * scale}px)`;
  const narrow = useSyncExternalStore((fn) => {
    const media = matchMedia(query);
    media.addEventListener("change", fn);
    return () => media.removeEventListener("change", fn);
  }, () => matchMedia(query).matches);
  return narrow ? "tabs" : layout;
}

export function App() {
  const { jobs, explorers, selected, settings, page, offer } = useSyncExternalStore(run.subscribe, run.getState);
  const layout = useLayout(usePrefs()); // all text is written again when the language changes
  const job = page ? null : jobs.find((j) => j.id === selected);
  const explorer = page ? null : explorers.find((x) => x.id === selected);
  const List = layout === "tabs" ? Tabs : Sidebar;
  const [dropping, setDropping] = useState(false);
  /** Starts the projects that text links to, and lets the visitor choose from users and studios. */
  const add = (text, options) => {
    const found = readLinks(text, options);
    run.addProjects(found.projects);
    if (found.lists.length) run.explore(found.lists);
    return found.projects.length + found.lists.length > 0;
  };

  const startNew = () => {
    run.select(null);
    setTimeout(() => document.querySelector(".url textarea")?.focus());
  };

  useEffect(() => {
    const paste = (e) => {
      if (e.target.closest?.("input, textarea")) return;
      if (addFiles(e.clipboardData.files) || add(e.clipboardData.getData("text"))) e.preventDefault();
    };
    const over = (e) => { e.preventDefault(); setDropping(true); };
    const leave = (e) => { if (!e.relatedTarget) setDropping(false); };
    const drop = (e) => {
      e.preventDefault();
      setDropping(false);
      if (!addFiles(e.dataTransfer.files)) add(e.dataTransfer.getData("text"));
    };
    const on = { keydown: pressKey, paste, dragover: over, dragleave: leave, drop };
    for (const [name, fn] of Object.entries(on)) window.addEventListener(name, fn);
    return () => { for (const [name, fn] of Object.entries(on)) window.removeEventListener(name, fn); };
  }, []);

  const added = new Set(jobs.map((j) => j.source.pid));
  return (
    <div className="app" data-layout={layout}>
      <List jobs={jobs} explorers={explorers} selected={job?.id ?? explorer?.id} page={page} statusText={statusText} onNew={startNew} />
      <main className={job ? "" : page || explorer ? "empty picking" : "empty"}>
        {job && (
          <header>
            <h1>{job.source.pid ? <a href={pageOf(job.source.pid)} target="_blank" rel="noreferrer">{job.title}</a> : job.title}</h1>
            {job.author && <span>{job.author}</span>}
            <output>{summary(job)}</output>
          </header>
        )}
        {job?.notice && <p className="notice" role="status" title={say(job.noticeDetail)}>{say(job.notice)}</p>}
        <div className="stage">
          <div className="host" ref={run.attachHost} data-visible={job?.status === "rendering"} />
          <Stage job={job} />
        </div>
        {/* The others keep what was chosen, found and scrolled to. */}
        {explorers.map((x) => (
          <Activity key={x.id} mode={x === explorer ? "visible" : "hidden"}>
            <Picker explorer={x} settings={settings} added={added} />
          </Activity>
        ))}
        {page ? <Preferences page={page} /> : job ? !job.failedLoad && <JobBar key={job.id} job={job} offer={offer && !settings.autoDownload} /> : !explorer && <Home settings={settings} add={add} />}
      </main>
      {dropping && <div className="drop">{t("home.drop")}</div>}
    </div>
  );
}
