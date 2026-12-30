/** Runs in the browser page that the command opens: the renderer of the web app, told what to do by render.js. */
import { openProject } from "@simplerender/renderer/project.js";
import { renderProject } from "@simplerender/renderer/render.js";

/** `knowledge`: what another page found out about the project. The functions with `tell` are those of render.js. */
window.renderPart = async ({ knowledge, allowSoftware, ...options }) => {
  const source = await openProject(await (await fetch("/project.sb3")).arrayBuffer());
  const stop = new AbortController();
  let known = knowledge ?? {};
  const { buffer, ...result } = await renderProject({
    ...options, source, signal: stop.signal, known: () => known,
    frame: { host: document.body, silentMs: 180000 },
    on: {
      scouting: () => window.tellScouting(),
      async scouted({ autoPlan, ...rest }) { known = { ...rest, plan: autoPlan }; },
      start: (about) => window.tellStart(about, known),
      progress: (value) => window.tellProgress(value),
      lost: (n) => window.tellLost(n),
      software: () => { if (!allowSoftware) stop.abort(new Error("The browser draws without a GPU (--allow-software-gpu lets it)")); },
    },
  });
  return { ...result, missing: source.missing, ...(options.look && { scout: known.scout }) };
};
