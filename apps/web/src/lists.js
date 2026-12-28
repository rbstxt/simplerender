/** What users share and studios hold on Scratch, through worker.js. */
export const LIST_URL = { users: (id) => `https://scratch.mit.edu/users/${id}/projects/`, studios: (id) => `https://scratch.mit.edu/studios/${id}` };

/** One page. `next` is where the following one begins, or null. */
export async function readList({ kind, id }, offset, signal) {
  for (let tries = 0; ; tries++) {
    let response;
    try {
      response = await fetch(`/scratch/${kind}/${encodeURIComponent(id)}?offset=${offset}`, { signal });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new Error("一覧を読み込めませんでした。通信状況を確認してください。");
    }
    if (response.ok) return response.json();
    if (response.status === 404) throw new Error(kind === "users" ? `ユーザー「${id}」が見つかりません。` : `スタジオ ${id} が見つかりません。`);
    if (response.status !== 429 || tries === 6) throw new Error(`一覧を読み込めませんでした（HTTP ${response.status}）。時間をおいて再試行してください。`);
    await new Promise((r) => setTimeout(r, response.headers.get("Retry-After") * 1000));
    signal.throwIfAborted();
  }
}

export const ORDERS = {
  listed: ["Scratchの並び順", null],
  new: ["新しい順", (a, b) => b.id - a.id],
  old: ["古い順", (a, b) => a.id - b.id],
  views: ["閲覧数順", (a, b) => b.views - a.views],
  title: ["タイトル順", (a, b) => a.title.localeCompare(b.title, "ja", { numeric: true })],
};

export function arrange(projects, query, order) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = projects.filter((p) => words.every((word) => `${p.title} ${p.author ?? ""} ${p.id}`.toLowerCase().includes(word)));
  return ORDERS[order][1] ? found.sort(ORDERS[order][1]) : found;
}
