/** Links to finished videos, for people who signed in with Discord and are on the list. The server's side is ../share/index.js. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { fixed } from "./i18n.js";

const PICTURE = 1280; // the most pixels across that the picture of a video has
/** `off`: this server has no such feature. `shared`: by the address of a job's result, {percent} while it is sent, then {id} or {error}. `videos`: null until they were asked for. */
let state = { user: null, allowed: false, ready: false, off: false, videos: null, shared: {} };
const listeners = new Set();
const set = (patch) => { state = { ...state, ...patch }; for (const fn of listeners) fn(); };
export const useAccount = () => useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, () => state);

export const linkOf = (id) => `${location.origin}/v/${id}`;
export const megabytes = (bytes) => `${fixed(bytes / 1e6, bytes < 1e7 ? 1 : 0)}MB`;

/** Copies a text that is still to come. Asked for right at the click: Safari and Firefox do not allow it later. */
async function copyLater(text) {
  const blob = text.then((value) => new Blob([value], { type: "text/plain" }));
  blob.catch(() => {});
  try {
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
  } catch {
    const value = await text;
    // Nothing can be copied while the visitor is in another window.
    if (!document.hasFocus()) await new Promise((resolve) => window.addEventListener("focus", resolve, { once: true }));
    await navigator.clipboard.writeText(value);
  }
}

/** Copies text, or what a promise brings, and says so for a moment. */
export function useCopied() {
  const [copied, setCopied] = useState(false), timer = useRef();
  useEffect(() => () => clearTimeout(timer.current), []);
  return [copied, async (text) => {
    await (typeof text === "string" ? navigator.clipboard.writeText(text) : copyLater(text));
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  }];
}

async function ask(path, options) {
  const response = await fetch(`/api/${path}`, options);
  if (response.ok) return response.json();
  throw Object.assign(new Error(`${path}: ${response.status}`), { status: response.status, ...await response.json().catch(() => ({})) });
}
const send = (path, method, value) => ask(path, { method, body: JSON.stringify(value), headers: { "Content-Type": "application/json" } });

// Most visitors never sign in, so that only those who did are asked for at the start.
const KNOWN = "account";
export async function refresh() {
  try {
    const { user, allowed } = await ask("me");
    if (user) localStorage.setItem(KNOWN, "1"); else localStorage.removeItem(KNOWN);
    set({ user, allowed, ready: true, videos: user ? await ask("videos") : null });
  } catch (error) {
    if (error.error !== "off") console.warn(error);
    set({ ready: true, off: error.error === "off" });
  }
}
if (localStorage.getItem(KNOWN)) refresh();
new BroadcastChannel("account").onmessage = refresh;

/** In a window of its own: this page has videos that would be lost. */
export function login() {
  const width = 500, height = 800;
  const opened = window.open("/auth/login", "login", `popup,width=${width},height=${height},left=${screenX + (outerWidth - width) / 2},top=${screenY + (outerHeight - height) / 2}`);
  if (!opened) window.open("/auth/login", "_blank");
}
export async function logout() {
  await fetch("/auth/logout", { method: "POST" });
  await refresh();
}
export async function unshare(id) {
  await ask(`videos/${id}`, { method: "DELETE" });
  set({ videos: state.videos.filter((v) => v.id !== id), shared: Object.fromEntries(Object.entries(state.shared).filter(([, s]) => s.id !== id)) });
}

/** A JPEG of the video. Of three moments, the one with most to see: it makes the largest file. */
async function pictureOf(url) {
  const video = Object.assign(document.createElement("video"), { muted: true, preload: "auto", src: url });
  const until = (event) => new Promise((resolve, reject) => {
    video.addEventListener(event, resolve, { once: true });
    video.addEventListener("error", () => reject(video.error), { once: true });
  });
  await until("loadeddata");
  const scale = Math.min(1, PICTURE / video.videoWidth);
  const canvas = new OffscreenCanvas(Math.round(video.videoWidth * scale), Math.round(video.videoHeight * scale)), context = canvas.getContext("2d");
  let best = null;
  for (const at of [.25, .5, .75]) {
    const seeked = until("seeked");
    video.currentTime = video.duration * at;
    await seeked;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const picture = await canvas.convertToBlob({ type: "image/jpeg", quality: .85 });
    if (!best || picture.size > best.size) best = picture;
  }
  video.removeAttribute("src");
  video.load();
  return best;
}

async function again(work, times = 3) {
  for (let n = 1; ; n++) {
    try {
      return await work();
    } catch (error) {
      if (n === times || (error.status >= 400 && error.status < 500)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * n));
    }
  }
}

const REASONS = {
  large: (limit) => ({ key: "share.tooLarge", values: { size: megabytes(limit) } }),
  daily: (n) => ({ key: "share.daily", values: { n } }),
  full: () => ({ key: "share.full" }),
};

/** @returns {Promise<string>} the link. A failure is shown at the job too. */
export async function shareJob({ title, author, source, result }) {
  const { url, width, height, rate, frames } = result;
  const show = (value) => set({ shared: { ...state.shared, [url]: value } });
  show({ percent: 0 });
  let id;
  try {
    const video = await (await fetch(url)).blob(), picture = await pictureOf(url);
    const begun = await send("videos", "POST", { title, author, project: source.pid && `/${source.pid}`, width, height, fps: rate, frames, size: video.size });
    id = begun.id;
    await again(() => ask(`videos/${id}/picture`, { method: "PUT", body: picture }));
    const count = Math.ceil(video.size / begun.part), parts = [];
    let next = 0;
    await Promise.all(Array.from({ length: 3 }, async () => {
      while (next < count) {
        const i = next++;
        parts[i] = await again(() => ask(`videos/${id}/parts/${i + 1}`, { method: "PUT", body: video.slice(i * begun.part, (i + 1) * begun.part) }));
        show({ percent: Math.round(parts.filter(Boolean).length / count * 100) });
      }
    }));
    const done = await send(`videos/${id}/done`, "POST", { parts });
    set({ videos: [done, ...state.videos ?? []] });
    show({ id });
    return linkOf(id);
  } catch (error) {
    console.error(error);
    if (id) ask(`videos/${id}`, { method: "DELETE" }).catch(() => {}); // the server forgets it later otherwise
    show({ error: REASONS[error.error]?.(error.limit) ?? { key: "share.failed" } });
    if (error.status === 401 || error.status === 403) refresh();
    throw error;
  }
}
