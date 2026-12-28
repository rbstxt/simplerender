/**
 * Keeps the address and the selected project in step: /1386375516 is that project on Scratch, /UUID one on Placeholder,
 * /?project_url=… a file elsewhere, /users/NAME and /studios/ID what they hold on Scratch, and / the start page. A project opened from a link waits for the visitor to start it.
 */
import { listAt, projectAt } from "./links.js";
import { addProjects, explore, getState, select, subscribe } from "./runner.js";

const here = () => location.pathname + location.search + location.hash;
const addressOf = ({ kind, id }) => `/${kind}/${id}`;
/** Several users and studios opened together have no address: the history remembers them as `explorer`. */
function placeOf({ jobs, explorers, selected }) {
  const { id, lists } = explorers.find((x) => x.id === selected) ?? {};
  if (lists?.length === 1) return { address: addressOf(lists[0]), explorer: null };
  return { address: jobs.find((j) => j.id === selected)?.source.address ?? "/", explorer: id ?? null };
}
const explorerHere = () => history.state?.explorer ?? null;

function open() {
  const list = listAt(location.href);
  if (list) {
    if (here() !== addressOf(list)) history.replaceState(null, "", addressOf(list));
    return explore([list]);
  }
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
