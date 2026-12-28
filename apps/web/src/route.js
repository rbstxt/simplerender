/**
 * Keeps the address and the selected project in step: /1386375516 is that project on Scratch, /UUID one on Placeholder,
 * /?project_url=… a file elsewhere, and / the start page. A project opened from a link waits for the visitor to start it.
 */
import { projectAt } from "./links.js";
import { addProjects, getState, select, subscribe } from "./runner.js";

const here = () => location.pathname + location.search + location.hash;
/** Explorers have no address of their own: the history remembers which one was open. */
const placeOf = ({ jobs, explorers, selected }) => ({ address: jobs.find((j) => j.id === selected)?.source.address ?? "/", explorer: explorers.find((x) => x.id === selected)?.id ?? null });
const explorerHere = () => history.state?.explorer ?? null;

function open() {
  const project = projectAt(location.href);
  if (!project) return select(getState().explorers.some((x) => x.id === explorerHere()) ? explorerHere() : null);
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
    const state = getState();
    if (state.selected === shown) return;
    const removed = shown && ![...state.jobs, ...state.explorers].some((j) => j.id === shown);
    shown = state.selected;
    const { address, explorer } = placeOf(state);
    // Going back must not bring a removed project back.
    if (address !== here() || explorer !== explorerHere()) history[removed ? "replaceState" : "pushState"](explorer && { explorer }, "", address);
  });
  window.addEventListener("popstate", open);
}
