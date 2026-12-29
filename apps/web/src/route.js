/**
 * Keeps the address and what is shown in step: /1386375516 is that project on Scratch, /UUID one on Placeholder,
 * /?project_url=… a file elsewhere, /users/NAME and /studios/ID what they hold on Scratch, /settings/PAGE the settings,
 * and / the start page. A project opened from a link waits for the visitor to start it.
 */
import { listAt, projectAt, settingsAddress, settingsAt } from "./links.js";
import { addProjects, explore, getState, openSettings, select, subscribe } from "./runner.js";

const here = () => location.pathname + location.search + location.hash;
const addressOf = ({ kind, id }) => `/${kind}/${id}`;
/** Files, and several users and studios opened together, have no address: the history remembers them as `item`. */
function placeOf({ jobs, explorers, selected, page }) {
  if (page) return { address: settingsAddress(page), item: null };
  const lists = explorers.find((x) => x.id === selected)?.lists;
  const address = lists?.length === 1 ? addressOf(lists[0]) : jobs.find((j) => j.id === selected)?.source.address;
  return address ? { address, item: null } : { address: "/", item: selected };
}
const itemHere = () => history.state?.item ?? null;

function open() {
  const page = settingsAt(location.href);
  if (page) {
    if (here() !== settingsAddress(page)) history.replaceState(null, "", settingsAddress(page));
    return openSettings(page);
  }
  const list = listAt(location.href);
  if (list) {
    if (here() !== addressOf(list)) history.replaceState(null, "", addressOf(list));
    return explore([list]);
  }
  const project = projectAt(location.href);
  const { jobs, explorers, selected, page: settings } = getState();
  if (!project) return select([...jobs, ...explorers].some((x) => x.id === itemHere()) ? itemHere() : null);
  const { address } = project;
  if (here() !== address) history.replaceState(null, "", address);
  if (!settings && jobs.find((j) => j.id === selected)?.source.address === address) return;
  const job = jobs.find((j) => j.source.address === address);
  if (job) select(job.id);
  else addProjects([project], { ready: true });
}

export function followAddress() {
  open();
  let { selected, page } = getState();
  subscribe(() => {
    const state = getState();
    if (state.selected === selected && state.page === page) return;
    const removed = !page && selected && ![...state.jobs, ...state.explorers].some((j) => j.id === selected);
    ({ selected, page } = state);
    const { address, item } = placeOf(state);
    // Going back must not bring a removed project back.
    if (address !== here() || item !== itemHere()) history[removed ? "replaceState" : "pushState"](item && { item }, "", address);
  });
  window.addEventListener("popstate", open);
}
