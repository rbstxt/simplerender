import { soundKind } from "@simplerender/core/intro.js";
import { isWanted, soundMode } from "@simplerender/core/sound.js";
import { useRef } from "react";
import { Key, keyed } from "./Key.jsx";
import { language, t } from "./i18n.js";
import { changePlan, resetPlan } from "./runner.js";

const clock = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const seconds = (s) => new Intl.NumberFormat(language(), { style: "unit", unit: "second", unitDisplay: "narrow", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(s);

/** Every longer sound the project played, with how long it really sounded. */
function plays({ events, simulatedSec }) {
  return events.flatMap((e, i) => {
    if (e.stop || e.durSec < 1) return [];
    const cut = events.slice(i + 1).find((n) => n.tMs > e.tMs + 100 && (n.stop || (n.sprite === e.sprite && n.sound === e.sound)));
    const start = e.tMs / 1000;
    const end = Math.min(start + e.durSec, cut ? cut.tMs / 1000 : Infinity);
    return [{ ...e, start, end, shown: Math.min(end, simulatedSec) }];
  });
}

export function Timeline({ job, disabled }) {
  const track = useRef();
  const { scout, plan, settings } = job;
  const fps = Number(settings.fps) || job.result?.rate || 60;
  const sounds = plays(scout);
  const lanes = [...new Set(sounds.map((s) => `${s.sprite}\0${s.sound}`))];
  const from = plan.startSec, to = plan.startSec + plan.durationSec;
  const mode = soundMode(settings.sounds, plan);
  const used = (s) => isWanted(mode, s, soundKind(plan, s.sprite, s.sound), from, to);
  const length = Math.max(scout.simulatedSec, to, 1);
  const x = (s) => `${(s / length) * 100}%`;

  const move = (edge, seconds) => {
    const t = Math.round(seconds * fps) / fps;
    if (edge === "start") {
      const startSec = Math.max(0, Math.min(t, to - 0.5));
      changePlan(job.id, { startSec, durationSec: to - startSec, ranged: true });
    } else {
      changePlan(job.id, { durationSec: Math.max(0.5, Math.min(t, 600) - from), ranged: true });
    }
  };
  const handle = (edge, value, label) => (
    <button className={`handle ${edge}`} style={{ left: x(value) }} disabled={disabled}
      role="slider" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={length} aria-valuetext={clock(value)}
      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const box = track.current.getBoundingClientRect();
        move(edge, Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * length);
      }}
      onKeyDown={(e) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        if (step) { e.preventDefault(); move(edge, value + step * (e.shiftKey ? 1 : 1 / fps)); }
      }} />
  );
  const choose = (s) => changePlan(job.id, {
    sprite: s.sprite, sound: s.sound, songs: undefined, audioPath: scout.files[`${s.sprite}\0${s.sound}`], soundStartSec: s.start, startSec: s.start, durationSec: s.end - s.start, ranged: false,
  });

  return (
    <div className="timeline">
      <div className="track" ref={track} style={{ "--lanes": Math.max(1, lanes.length) }}>
        {sounds.map((s) => (
          <button key={`${s.tMs}${s.sprite}${s.sound}`} className="sound" disabled={disabled}
            data-used={used(s)}
            style={{ left: x(s.start), width: x(s.shown - s.start), "--lane": lanes.indexOf(`${s.sprite}\0${s.sound}`) }}
            title={t("timeline.use", { sound: s.sound || "–", sprite: s.sprite })} onClick={() => choose(s)}>
            <span>{s.sound || s.sprite}</span>
          </button>
        ))}
        <div className="outside" style={{ left: 0, width: x(from) }} />
        <div className="outside" style={{ left: x(to), right: 0 }} />
        <div className="range" style={{ left: x(from), width: x(plan.durationSec) }} />
        {handle("start", from, t("timeline.start"))}
        {handle("end", to, t("timeline.end"))}
      </div>
      <p>
        <span className="span">{clock(from)} – {clock(to)}</span>
        <span>{seconds(plan.durationSec)}</span>
        {!sounds.some(used) && <span>{t("timeline.silent")}</span>}
        {job.planEdited && !disabled && <button className="quiet" {...keyed("resetRange")} onClick={() => resetPlan(job.id)}>{t("timeline.reset")}<Key>resetRange</Key></button>}
      </p>
    </div>
  );
}
