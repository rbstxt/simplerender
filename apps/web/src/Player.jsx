import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon.jsx";
import { keyText } from "./Key.jsx";

const SPEEDS = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
const HELP = [
  ["Space　K", "再生と一時停止"], [",　.", "1コマ戻る、進む"], ["←　→", "5秒戻る、進む"], ["Shift + ←　→", "1秒戻る、進む"],
  ["J　L", "10秒戻る、進む"], ["0〜9", "全体の0〜90%へ移動"], ["Home　End", "最初、最後へ移動"], ["↑　↓", "音量"],
  ["M", "消音"], ["<　>", "再生速度"], ["F", "全画面"], ["C", "この画面を画像で保存"], ["?", "この一覧"],
  ["N", "新しい作品"], ["[　]", "前の作品、次の作品"], ["S", "保存"], ["R", "描き直す"], ["E", "別のエンジンで描き直す"], ["X", "描画を中止"],
  ["Z", "範囲を自動判定に戻す"], ["Q　P　B", "画質、FPS、ブラー"], ["G", "その他の設定"], [keyText("⌘B"), "サイドバーを開閉"], [keyText("⌘O"), "sb3を開く（新しい作品の画面）"],
];
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const clock = (s) => {
  const hundredths = Math.floor(s * 100 + 1e-6);
  return `${Math.floor(hundredths / 6000)}:${(hundredths % 6000 / 100).toFixed(2).padStart(5, "0")}`;
};
const loadVolume = () => { try { return { volume: 1, muted: false, ...JSON.parse(localStorage.getItem("volume")) }; } catch { return { volume: 1, muted: false }; } };

export function Player({ src, fps, frames, name }) {
  const duration = frames / fps;
  const box = useRef(), video = useRef(), bar = useRef(), time = useRef(), tip = useRef(), help = useRef();
  const wanted = useRef(null); // where to go once the seek under way is done
  const resume = useRef(false);
  const idle = useRef();
  const [playing, setPlaying] = useState(false);
  const [full, setFull] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [sound, setSound] = useState(loadVolume);

  const now = () => wanted.current ?? video.current.currentTime;
  const paint = () => {
    if (!video.current) return;
    const t = Math.min(now(), duration);
    bar.current.value = t / duration;
    bar.current.style.setProperty("--at", t / duration);
    bar.current.setAttribute("aria-valuetext", clock(t));
    time.current.textContent = clock(t);
  };
  /** Dragging and held keys ask faster than the video can seek: only the newest place counts. */
  const seek = (t) => {
    wanted.current = clamp(t, 0, (frames - 0.5) / fps);
    if (!video.current.seeking) video.current.currentTime = wanted.current;
    paint();
  };
  const seeked = () => {
    if (wanted.current !== null && Math.abs(video.current.currentTime - wanted.current) > 0.001) video.current.currentTime = wanted.current;
    else wanted.current = null;
    paint();
  };
  const step = (n) => {
    video.current.pause();
    seek((Math.floor(now() * fps + 0.001) + n + 0.5) / fps); // the middle of a frame is safe from rounding
  };
  const toggle = () => { if (video.current.paused) video.current.play().catch(() => {}); else video.current.pause(); };
  const fullscreen = () => { if (document.fullscreenElement) document.exitFullscreen(); else box.current.requestFullscreen?.().catch(() => {}); };
  const capture = () => {
    const canvas = document.createElement("canvas");
    canvas.width = video.current.videoWidth;
    canvas.height = video.current.videoHeight;
    if (!canvas.width) return;
    canvas.getContext("2d").drawImage(video.current, 0, 0);
    const at = clock(video.current.currentTime).replace(":", "-");
    canvas.toBlob((blob) => {
      const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `${name} ${at}.png` });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    });
  };
  const changeVolume = (volume) => setSound({ volume: clamp(Math.round(volume * 100) / 100, 0, 1), muted: false });
  const mute = () => setSound((s) => (s.volume ? { ...s, muted: !s.muted } : { volume: 1, muted: false }));
  const changeSpeed = (n) => setSpeed((s) => SPEEDS[clamp(SPEEDS.indexOf(s) + n, 0, SPEEDS.length - 1)]);
  const wake = () => {
    delete box.current.dataset.idle;
    clearTimeout(idle.current);
    idle.current = setTimeout(() => { if (box.current) box.current.dataset.idle = ""; }, 2500);
  };

  const keys = {
    " ": toggle, k: toggle, ",": () => step(-1), ".": () => step(1), j: () => seek(now() - 10), l: () => seek(now() + 10),
    arrowleft: (e) => seek(now() - (e.shiftKey ? 1 : 5)), arrowright: (e) => seek(now() + (e.shiftKey ? 1 : 5)),
    arrowup: () => changeVolume(sound.volume + 0.05), arrowdown: () => changeVolume(sound.volume - 0.05),
    home: () => seek(0), end: () => seek(duration), m: mute, f: fullscreen, c: capture, "<": () => changeSpeed(-1), ">": () => changeSpeed(1),
    "?": () => help.current.togglePopover(),
  };
  const once = new Set([" ", "k", "m", "f", "c", "?"]);
  const press = useRef();
  press.current = (e, tabbed) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
    const el = e.target;
    if (el.closest?.("select, textarea, input:not([type=range])")) return;
    const key = e.key.toLowerCase();
    const button = el.closest?.("button, a");
    if (button && key === " " && tabbed && !button.matches("[role=slider]")) return; // reached with Tab: press it
    const run = /^[0-9]$/.test(key) ? () => seek(duration * key / 10) : Object.hasOwn(keys, key) ? keys[key] : null;
    if (!run) return;
    e.preventDefault();
    wake();
    // Focus left behind by the mouse would show a ring, and releasing Space would press that button.
    if (!tabbed && (button || box.current.contains(el))) el.blur();
    if (!e.repeat || !once.has(key)) run(e);
  };

  useEffect(() => {
    let tabbed = false;
    const down = (e) => { if (e.key === "Tab") tabbed = true; press.current(e, tabbed); };
    const point = () => { tabbed = false; };
    const change = () => setFull(document.fullscreenElement === box.current);
    window.addEventListener("keydown", down);
    window.addEventListener("pointerdown", point, true);
    document.addEventListener("fullscreenchange", change);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("pointerdown", point, true);
      document.removeEventListener("fullscreenchange", change);
      clearTimeout(idle.current);
    };
  }, []);
  useEffect(() => {
    if (!playing) return;
    let id;
    const tick = () => { paint(); id = requestAnimationFrame(tick); };
    tick();
    return () => cancelAnimationFrame(id);
  }, [playing]);
  useEffect(() => { video.current.playbackRate = speed; }, [speed]);
  useEffect(() => {
    video.current.volume = sound.volume;
    video.current.muted = sound.muted;
    try { localStorage.setItem("volume", JSON.stringify(sound)); } catch {}
  }, [sound]);

  const silent = sound.muted || !sound.volume;
  const hover = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const at = clamp((e.clientX - r.left - 6) / (r.width - 12), 0, 1); // 6px: half the knob
    tip.current.textContent = clock(at * duration);
    tip.current.style.setProperty("--at", at);
  };
  const button = (icon, label, onClick, extra) =>
    <button type="button" className="quiet square" title={label} aria-label={label} onClick={onClick} {...extra}><Icon name={icon} /></button>;

  return (
    <div className="player" ref={box} data-playing={playing} onPointerMove={wake}>
      <video ref={video} src={src} loop playsInline onClick={toggle} onDoubleClick={fullscreen}
        onPlay={() => setPlaying(true)} onPause={() => { setPlaying(false); paint(); }} onSeeked={seeked} onTimeUpdate={paint} />
      <div className="controls">
        {button(playing ? "pause" : "play", playing ? "一時停止（Space）" : "再生（Space）", toggle)}
        {button("previous", "1コマ戻る（,）", () => step(-1), { className: "quiet square wide" })}
        {button("next", "1コマ進む（.）", () => step(1), { className: "quiet square wide" })}
        <span className="time"><span ref={time}>0:00.00</span> / {clock(duration)}</span>
        <span className="seek">
          <input ref={bar} type="range" min="0" max="1" step="any" defaultValue="0" aria-label="再生位置"
            onChange={(e) => seek(e.target.value * duration)}
            onPointerMove={hover}
            onPointerDown={() => { resume.current = !video.current.paused; video.current.pause(); }}
            onPointerUp={() => { if (resume.current) video.current.play().catch(() => {}); resume.current = false; }}
            onPointerCancel={() => { resume.current = false; }} />
          <output ref={tip} aria-hidden="true" />
        </span>
        {button(silent ? "muted" : "volume", silent ? "消音を解除（M）" : "消音（M）", mute)}
        <input className="wide volume" type="range" min="0" max="1" step="0.01" value={sound.muted ? 0 : sound.volume} aria-label="音量"
          style={{ "--at": sound.muted ? 0 : sound.volume }} onChange={(e) => changeVolume(Number(e.target.value))} />
        <label className="select">
          <span className="sr-only">再生速度</span>
          <select value={speed} title="再生速度（< と >）" onChange={(e) => setSpeed(Number(e.target.value))}>
            {SPEEDS.map((s) => <option key={s} value={s}>{s}倍</option>)}
          </select>
        </label>
        {button("camera", "この画面を画像で保存（C）", capture)}
        {button("keys", "キー操作の一覧（?）", undefined, { className: "quiet square wide keys", popoverTarget: "player-keys" })}
        {button(full ? "shrink" : "expand", full ? "全画面を終わる（F）" : "全画面（F）", fullscreen)}
      </div>
      <dl id="player-keys" className="keys-list" ref={help} popover="auto" aria-label="キー操作">
        {HELP.map(([key, text]) => <div key={key}><dt>{text}</dt><dd>{key}</dd></div>)}
      </dl>
    </div>
  );
}
