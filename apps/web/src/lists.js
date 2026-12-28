/** What users share and studios hold on Scratch, through worker.js. */
import { language } from "./i18n.js";
import { UserError } from "./project.js";

export const LIST_URL = { users: (id) => `https://scratch.mit.edu/users/${id}/projects/`, studios: (id) => `https://scratch.mit.edu/studios/${id}` };

/** One page. `next` is where the following one begins, or null. */
export async function readList({ kind, id }, offset, signal) {
  for (let tries = 0; ; tries++) {
    let response;
    try {
      response = await fetch(`/scratch/${kind}/${encodeURIComponent(id)}?offset=${offset}`, { signal });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new UserError("error.list");
    }
    if (response.ok) return response.json();
    if (response.status === 404) throw new UserError(kind === "users" ? "error.noUser" : "error.noStudio", { id });
    if (response.status !== 429 || tries === 6) throw new UserError("error.listStatus", { status: response.status });
    await new Promise((r) => setTimeout(r, response.headers.get("Retry-After") * 1000));
    signal.throwIfAborted();
  }
}

export const ORDERS = {
  listed: null,
  new: (a, b) => b.id - a.id,
  old: (a, b) => a.id - b.id,
  views: (a, b) => b.views - a.views,
  title: (a, b) => a.title.localeCompare(b.title, language(), { numeric: true }),
};

export function arrange(projects, query, order) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = projects.filter((p) => words.every((word) => `${p.title} ${p.author ?? ""} ${p.id}`.toLowerCase().includes(word)));
  return ORDERS[order] ? found.sort(ORDERS[order]) : found;
}
