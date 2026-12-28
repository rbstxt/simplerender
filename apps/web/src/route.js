/** Keeps the address and the selected project in step: /1386375516 is that project on Scratch, /UUID one on Placeholder, / is the start page. */
import { idInPath } from "./project.js";
import { addIds, getState, select, subscribe } from "./runner.js";

function open() {
  const pid = idInPath(location.pathname);
  const { jobs, selected } = getState();
  if (!pid) return select(null);
  if (jobs.find((j) => j.id === selected)?.source.pid === pid) return;
  const job = jobs.findLast((j) => j.source.pid === pid);
  if (job) select(job.id);
  else addIds([pid]);
}

export function followAddress() {
  open();
  let shown = getState().selected;
  subscribe(() => {
    const { jobs, selected } = getState();
    if (selected === shown) return;
    const removed = shown && !jobs.some((j) => j.id === shown);
    shown = selected;
    const path = `/${jobs.find((j) => j.id === selected)?.source.pid ?? ""}`;
    // Going back must not bring a removed project back.
    if (path !== location.pathname) history[removed ? "replaceState" : "pushState"](null, "", path);
  });
  window.addEventListener("popstate", open);
}
