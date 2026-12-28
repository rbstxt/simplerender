/**
 * Keeps the address and the selected project in step: /1386375516 is that project on Scratch, /UUID one on Placeholder,
 * /?project_url=… a file elsewhere, and / the start page. A project opened from a link waits for the visitor to start it.
 */
import { projectAt } from "./links.js";
import { addProjects, getState, select, subscribe } from "./runner.js";

const here = () => location.pathname + location.search + location.hash;
function open() {
  const project = projectAt(location.href);
  if (!project) return select(null);
  const { jobs, selected } = getState();
  const { address } = project;
  if (here() !== address) history.replaceState(null, "", address);
  if (jobs.find((j) => j.id === selected)?.source.address === address) return;
  const job = jobs.find((j) => j.source.address === address);
  if (job) select(job.id);
  else addProjects([project], { ready: true });
}

export function followAddress() {
  open();
  let shown = getState().selected;
  subscribe(() => {
    const { jobs, selected } = getState();
    if (selected === shown) return;
    const removed = shown && !jobs.some((j) => j.id === shown);
    shown = selected;
    const address = jobs.find((j) => j.id === selected)?.source.address ?? "/";
    // Going back must not bring a removed project back.
    if (address !== here()) history[removed ? "replaceState" : "pushState"](null, "", address);
  });
  window.addEventListener("popstate", open);
}
