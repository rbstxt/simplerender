import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Icon } from "./Icon.jsx";
import { Key, keyed, pressKey } from "./Key.jsx";
import { Picker } from "./Picker.jsx";
import { Player } from "./Player.jsx";
import { Settings } from "./Settings.jsx";
import { Sidebar } from "./Sidebar.jsx";
import { Timeline } from "./Timeline.jsx";
import { readLinks } from "./links.js";
import { pageOf } from "./project.js";
import * as run from "./runner.js";

function statusText(job) {
  switch (job.status) {
    case "ready": return "開始前";
    case "queued": return "順番待ち";
    case "loading": return `素材を取得中 ${Math.round(job.progress * 100)}%`;
    case "scouting": return !job.progress ? "作品を読み込んでいます" : `本編を探しています（${job.progress.toFixed(0)}秒まで確認）`;
    case "rendering": return job.before ? `本編の手前を再生中（${job.before.toFixed(0)}秒 / ${job.plan.startSec.toFixed(0)}秒）` : `描画中 ${Math.round(job.progress * 100)}%`;
    case "stopped": return "中止しました";
    case "error": return "失敗";
    default: return `${run.SIZES[job.result.height] ?? job.result.height} ${job.result.settings.fps}fps`;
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
  const { projects, lists } = readLinks(text);
  const lines = text.split("\n").length;
  const submit = () => {
    const { unread } = readLinks(text);
    if (unread) setProblem(lines > 1 ? `${unread}行目を読み取れません。ScratchかTurboWarpなどのリンクか、作品の番号にしてください。` : "リンクを読み取れません。ScratchかTurboWarpなどのリンクか、作品の番号を貼ってください。");
    else if (!add(text)) setProblem("作品のリンクか番号を貼ってください。");
  };
  return (
    <div className="home">
      <h1>Scratchのイントロを動画にする</h1>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="composer url">
          <textarea rows={Math.min(12, lines)} inputMode="url" enterKeyHint="go" autoFocus autoComplete="off" spellCheck="false" value={text}
            aria-label="作品、ユーザー、スタジオのURLか@ユーザー名" aria-invalid={Boolean(problem)} aria-describedby={problem ? "problem" : undefined} placeholder="https://scratch.mit.edu/projects/…"
            onChange={(e) => { setText(e.target.value); setProblem(null); }}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (text.trim()) submit(); } }} />
          {projects.length > 1 && <span className="count">{projects.length}作品</span>}
          <button className="primary square" title={lists.length ? "作品を選ぶ" : "動画にする"} aria-label={lists.length ? "作品を選ぶ" : "動画にする"} disabled={!text.trim()}><Icon name="up" /></button>
        </div>
        <div className="bar">
          <Settings value={settings} onChange={run.saveSettings} />
          <span className="space" />
          <button type="button" className="quiet" {...keyed("⌘O")} onClick={() => picker.current.click()}><Icon name="file" />sb3を開く<Key>⌘O</Key></button>
          <input ref={picker} type="file" accept=".sb3" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
        </div>
      </form>
      {problem && <p id="problem" className="hint bad" role="alert">{problem}</p>}
    </div>
  );
}

const same = (a, b) => a && b && Object.keys(a).every((k) => a[k] === b[k]);

const megabytes = (bytes) => `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)}MB`;

function JobBar({ job }) {
  const busy = run.isBusy(job);
  const used = job.result;
  const next = used && run.nextEngine(used.engine);
  const changed = !used || !same(job.settings, used.settings) || job.plan !== used.plan;
  return (
    <section className="composer" aria-label="書き出しの設定">
      {job.scout && <Timeline job={job} disabled={busy} />}
      <div className="bar">
        <fieldset disabled={busy}><Settings value={job.settings} onChange={(s) => run.changeJob(job.id, s)} /></fieldset>
        <span className="space" />
        {busy
          ? <button className="quiet" {...keyed("X")} onClick={() => run.cancel(job.id)}>中止<Key>X</Key></button>
          : <>
              {next && <span className="advice">{used.engine === "ttw" ? "描画がおかしいときは" : "それでも安定しないときは"}
                <button className="link" {...keyed("E")} onClick={() => run.rerun(job.id, { engine: next })}>{run.ENGINES[next]}で描き直す</button> <Key>E</Key></span>}
              {changed && <button className={used ? "quiet" : "primary"} {...keyed("R")} onClick={() => run.rerun(job.id)}>{used ? "描き直す" : "描画する"}<Key>R</Key></button>}
              {used && <a className="primary button" {...keyed("S")} href={used.url} download={`${run.fileName(job)}.mp4`} onClick={() => run.markSaved(job.id)}><Icon name="save" />保存・{megabytes(used.size)}<Key>S</Key></a>}
            </>}
      </div>
    </section>
  );
}

function Stage({ job }) {
  if (!job) return null;
  if (job.status === "rendering") return <progress value={job.progress} aria-label="描画の進み具合" />;
  if (job.status === "done") {
    return <Player key={job.result.url} src={job.result.url} fps={job.result.settings.fps} frames={job.result.frames} name={run.fileName(job)} />;
  }
  if (job.status === "ready") {
    return (
      <button className="waiting start" onClick={() => run.rerun(job.id)}>
        {job.thumbnail && <img src={job.thumbnail} alt="" />}
        <span>
          <i><Icon name="play" /></i>
          描画を始める
          {job.source.url && <small>{job.source.url}</small>}
        </span>
      </button>
    );
  }
  return (
    <div className="waiting">
      {job.thumbnail && !job.failedLoad && <img src={job.thumbnail} alt="" />}
      <div role="status">
        <p>{job.error || statusText(job)}</p>
        {job.errorDetail && <p className="detail">{job.errorDetail}</p>}
        {job.status === "error" && <button className="quiet" {...keyed("R")} onClick={() => run.rerun(job.id)}>再試行<Key>R</Key></button>}
      </div>
    </div>
  );
}

function summary(job) {
  if (job.status === "rendering" && job.before) return "";
  if (job.status === "rendering") return `${run.ENGINES[job.activeEngine]}で描画中、${Math.round(job.speed || 0)}fps`;
  if (job.status !== "done") return "";
  const r = job.result;
  return `${run.ENGINES[r.engine]}で${r.frames}フレームを${r.seconds.toFixed(1)}秒で描画（${Math.round(r.fps)}fps）`;
}

export function App() {
  const { jobs, selected, settings } = useSyncExternalStore(run.subscribe, run.getState);
  const job = jobs.find((j) => j.id === selected);
  const [dropping, setDropping] = useState(false);
  const [lists, setLists] = useState(null);
  /** Starts the projects that text links to, and lets the visitor choose from users and studios. */
  const add = (text) => {
    const found = readLinks(text);
    run.addProjects(found.projects);
    if (found.lists.length) {
      setLists(found.lists);
      run.select(null);
    }
    return found.projects.length + found.lists.length > 0;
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

  return (
    <div className="app">
      <Sidebar jobs={jobs} selected={job?.id} statusText={statusText} onNew={() => { setLists(null); run.select(null); }} />
      <main className={job ? "" : lists ? "empty picking" : "empty"}>
        {job && (
          <header>
            <h1>{job.source.pid ? <a href={pageOf(job.source.pid)} target="_blank" rel="noreferrer">{job.title}</a> : job.title}</h1>
            {job.author && <span>{job.author}</span>}
            <output>{summary(job)}</output>
          </header>
        )}
        {job?.notice && <p className="notice" role="status" title={job.noticeDetail}>{job.notice}</p>}
        <div className="stage">
          <div className="host" ref={run.attachHost} data-visible={job?.status === "rendering"} />
          <Stage job={job} />
        </div>
        {!job && lists ? <Picker key={lists.map((l) => l.id).join()} lists={lists} settings={settings} added={new Set(jobs.map((j) => j.source.pid))}
          onAdd={(projects) => { setLists(null); run.addProjects(projects); }} onClose={() => setLists(null)} />
          : !job ? <Home settings={settings} add={add} /> : !job.failedLoad && <JobBar key={job.id} job={job} />}
      </main>
      {dropping && <div className="drop">sb3ファイルかURLをドロップして追加</div>}
    </div>
  );
}
