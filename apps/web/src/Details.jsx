/** What Scratch says about a project, beside the list it is chosen from. */
import { useEffect, useState } from "react";
import { Icon } from "./Icon.jsx";
import { hint } from "./Key.jsx";
import { language, t } from "./i18n.js";
import { pageOf } from "./project.js";

export const picture = (id, size) => `https://uploads.scratch.mit.edu/get_image/project/${id}_${size}.png`;

const known = new Map(); // project id -> what Scratch answered
function useFacts(id) {
  const [, setRound] = useState(0);
  useEffect(() => {
    if (!id || known.has(id)) return;
    const controller = new AbortController();
    // Not for every project that the arrow keys pass.
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`https://trampoline.turbowarp.org/api/projects/${id}`, { signal: controller.signal });
        if (!response.ok) return;
        known.set(id, await response.json());
        setRound((n) => n + 1);
      } catch {} // the list already says the most important things
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [id]);
  return known.get(id);
}

const STATS = ["views", "loves", "favorites", "remixes"];
const DATES = ["modified", "created", "shared"];
const TEXTS = [["detail.instructions", "instructions"], ["detail.notes", "description"]];

function One({ project, author }) {
  const facts = useFacts(project.id);
  const stats = facts?.stats ?? { views: project.views };
  const history = facts?.history ?? { shared: project.shared };
  return (
    <>
      <img className="cover" key={project.id} src={picture(project.id, "480x360")} alt="" />
      <h2>{project.title || t("picker.untitled")}</h2>
      <p className="by">#{project.id}<span>{facts?.author?.username ?? author}</span></p>
      <dl className="stats">{STATS.map((key) => <div key={key}><dd>{stats[key]?.toLocaleString(language()) ?? "–"}</dd><dt>{t(`detail.${key}`)}</dt></div>)}</dl>
      {TEXTS.map(([title, key]) => facts?.[key]?.trim() && <section key={key}><h3>{t(title)}</h3><p>{facts[key].trim()}</p></section>)}
      <dl className="dates">{DATES.map((key) => history[key] && (
        <div key={key}><dt>{t(`detail.${key}`)}</dt><dd>{new Date(history[key]).toLocaleString(language(), { dateStyle: "medium", timeStyle: "short" })}</dd></div>
      ))}</dl>
    </>
  );
}

const Several = ({ projects }) => (
  <>
    <div className="stack">{projects.slice(-3).map((p) => <img key={p.id} src={picture(p.id, "480x360")} alt="" />)}</div>
    <h2>{t("picker.items", { n: projects.length })}</h2>
  </>
);

/** `chosen`: the chosen projects, in the order they were chosen. `current`: the one the keys are at. */
export function Details({ chosen, current, author, onClear, onClose }) {
  const several = chosen.length > 1;
  return (
    <aside className="details" aria-label={t("picker.details")}>
      <header>
        <span>{t("picker.details")}</span>
        <button type="button" className="quiet square" title={hint("picker.close", "details")} aria-label={t("picker.close")} onClick={onClose}><Icon name="close" /></button>
      </header>
      <div className="facts">{several ? <Several projects={chosen} /> : <One project={current} author={current.author ?? author} />}</div>
      <footer>
        {several ? <button type="button" className="quiet" onClick={onClear}>{t("picker.clear")}</button>
          : <a className="quiet button" href={pageOf(current.id)} target="_blank" rel="noreferrer"><Icon name="out" />{t("detail.open")}</a>}
      </footer>
    </aside>
  );
}
