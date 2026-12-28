import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Icon } from "./Icon.jsx";
import { Key, keyed, pressKey } from "./Key.jsx";
import { Player } from "./Player.jsx";
import { Timeline } from "./Timeline.jsx";
import { pageOf, projectIds } from "./project.js";
import * as run from "./runner.js";

const BUSY = ["queued", "loading", "scouting", "rendering"];

function statusText(job) {
  switch (job.status) {
    case "queued": return "順番待ち";
    case "loading": return `素材を取得中 ${Math.round(job.progress * 100)}%`;
    case "scouting": return !job.progress ? "作品を読み込んでいます" : `本編を探しています（${job.progress.toFixed(0)}秒まで確認）`;
    case "rendering": return `描画中 ${Math.round(job.progress * 100)}%`;
    case "stopped": return "中止しました";
    case "error": return "失敗";
    default: return `${run.ENGINES[job.result.engine]}、${run.SIZES[job.result.height] ?? job.result.height} ${job.result.settings.fps}fps`;
  }
}

function add(text) {
  const ids = projectIds(text);
  run.addIds(ids);
  return ids.length > 0;
}
function addFiles(files) {
  const projects = [...files].filter((f) => /\.sb3$/i.test(f.name));
  projects.forEach(run.addFile);
  return projects.length > 0;
}

function Select({ label, named, hotkey, value, onChange, options }) {
  return (
    <label className="select">
      <span className={named ? "" : "sr-only"}>{label}</span>
      <select value={value} title={label} {...(hotkey && keyed(hotkey))} onChange={(e) => onChange(e.target.value)}>
        {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select>
      {hotkey && <Key>{hotkey}</Key>}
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
    <label className="select zoom" title="中央を基準に拡大し、はみ出した端を切ります">
      <span>拡大</span>
      <span className="percent"><input type="number" min="100" max="400" value={text ?? value} onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } }} />%</span>
    </label>
  );
}

const BACKGROUNDS = [["original", "そのまま"], ["#00ff00", "グリーンバック"], ["#0000ff", "ブルーバック"], ["custom", "色を選ぶ"]];

function Settings({ value, onChange }) {
  const fixed = BACKGROUNDS.some(([key]) => key === value.background);
  const changed = ["engine", "sounds", "crop", "zoom", "background", "svgUpscale"].some((key) => value[key] !== run.DEFAULTS[key]);
  return (
    <>
      <Select label="画質" hotkey="Q" value={value.height} onChange={(h) => onChange({ height: Number(h) })} options={Object.entries(run.SIZES)} />
      <Select label="FPS" hotkey="P" value={value.fps} onChange={(fps) => onChange({ fps: Number(fps) })} options={Object.entries(run.RATES)} />
      <Select label="モーションブラー" hotkey="B" value={value.blur} onChange={(b) => onChange({ blur: Number(b) })}
        options={[[0, "ブラーなし"], [0.25, "ブラー弱"], [0.5, "ブラー標準"], [1, "ブラー強"]]} />
      <button type="button" className="quiet more" {...keyed("G")} popoverTarget="more-settings" data-changed={changed}
        title="その他の設定" aria-label={changed ? "その他の設定（変更あり）" : "その他の設定"}><Icon name="settings" /><Key>G</Key></button>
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
      </div>
    </>
  );
}

function Home({ settings }) {
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);
  const picker = useRef();
  const submit = () => {
    if (add(text)) setText("");
    else setInvalid(true);
  };
  return (
    <div className="home">
      <h1>Scratchのイントロを動画にする</h1>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="composer url">
          <input type="text" inputMode="url" autoFocus autoComplete="off" spellCheck="false" value={text} aria-label="作品のURL" aria-invalid={invalid} aria-describedby={invalid ? "hint" : undefined}
            placeholder="https://scratch.mit.edu/projects/…"
            onChange={(e) => { setText(e.target.value); setInvalid(false); }}
            onPaste={(e) => { // a one-line box would join pasted lines into one broken URL
              const lines = e.clipboardData.getData("text");
              if (!/\n/.test(lines.trim())) return;
              e.preventDefault();
              setText(`${text} ${lines}`.trim().replace(/\s+/g, " "));
              setInvalid(false);
            }} />
          <button className="primary square" title="動画にする" aria-label="動画にする" disabled={!text.trim()}><Icon name="up" /></button>
        </div>
        <div className="bar">
          <Settings value={settings} onChange={run.saveSettings} />
          <span className="space" />
          <button type="button" className="quiet" {...keyed("⌘O")} onClick={() => picker.current.click()}><Icon name="file" />sb3を開く<Key>⌘O</Key></button>
          <input ref={picker} type="file" accept=".sb3" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
        </div>
      </form>
      {invalid && <p id="hint" className="hint bad" role="alert">作品のURLか番号が見つかりません。ScratchかTurboWarpなどの作品ページのURLを貼ってください。</p>}
    </div>
  );
}

const same = (a, b) => a && b && Object.keys(a).every((k) => a[k] === b[k]);

function JobBar({ job }) {
  const busy = BUSY.includes(job.status);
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
              {used && <a className="primary button" {...keyed("S")} href={used.url} download={`${job.title.replace(/[\\/:*?"<>|\n]+/g, " ").trim() || "intro"}.mp4`} onClick={() => run.markSaved(job.id)}><Icon name="save" />保存<Key>S</Key></a>}
            </>}
      </div>
    </section>
  );
}

function Stage({ job }) {
  if (!job) return null;
  if (job.status === "rendering") return <progress value={job.progress} aria-label="描画の進み具合" />;
  if (job.status === "done") {
    return <Player key={job.result.url} src={job.result.url} fps={job.result.settings.fps} frames={job.result.frames} />;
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
  if (job.status === "rendering") return `${run.ENGINES[job.activeEngine]}で描画中、${Math.round(job.speed || 0)}fps`;
  if (job.status !== "done") return "";
  const r = job.result;
  return `${run.ENGINES[r.engine]}で${r.frames}フレームを${r.seconds.toFixed(1)}秒で描画（${Math.round(r.fps)}fps）、${(r.size / 1e6).toFixed(1)}MB`;
}

export function App() {
  const { jobs, selected, settings } = useSyncExternalStore(run.subscribe, run.getState);
  const job = jobs.find((j) => j.id === selected);
  const [dropping, setDropping] = useState(false);
  const at = jobs.indexOf(job);
  const neighbor = (j) => ({ [at - 1]: "[", [at + 1]: "]" })[jobs.indexOf(j)];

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
      <nav aria-label="作品">
        <button className="brand" aria-label="SimpleRender、新しい作品" onClick={() => run.select(null)}>SimpleRender</button>
        <button className={job ? "row" : "row active"} {...keyed("N")} onClick={() => { run.select(null); document.querySelector(".url input")?.focus(); }}><Icon name="add" />新しい作品<Key>N</Key></button>
        <ul>
          {jobs.map((j) => (
            <li key={j.id} className={j === job ? "active" : ""}>
              <button className="row" aria-current={j === job} {...(neighbor(j) && keyed(neighbor(j)))} onClick={() => run.select(j.id)}>
                {j.thumbnail ? <img src={j.thumbnail} alt="" /> : <span className="thumb" />}
                <span className="name">{j.title}<small className={j.status === "error" ? "bad" : ""}>{statusText(j)}</small></span>
                {neighbor(j) && <Key>{neighbor(j)}</Key>}
              </button>
              <button className="quiet square remove" aria-label={`${j.title}を一覧から消す`} title="一覧から消す" onClick={() => run.remove(j.id)}><Icon name="close" /></button>
              {BUSY.includes(j.status) && j.status !== "queued" && <i style={{ scale: `${j.status === "rendering" ? j.progress : 0} 1` }} />}
            </li>
          ))}
        </ul>
        <footer>
          <a href="https://github.com/rbstxt/simplerender">GitHub</a>
          <a href="https://github.com/TurboTurboWarp/1">TurboTurboWarp</a>
          <a href="https://github.com/rbstxt/fastwarp">FastWarp</a>
          <a href="https://github.com/TurboWarp/scaffolding">TurboWarp</a>
        </footer>
      </nav>
      <main className={job ? "" : "empty"}>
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
        {!job ? <Home settings={settings} /> : !job.failedLoad && <JobBar key={job.id} job={job} />}
      </main>
      {dropping && <div className="drop">sb3ファイルかURLをドロップして追加</div>}
    </div>
  );
}
