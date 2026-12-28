/** How the app itself looks. What a video looks like is in runner.js. */
import { useSyncExternalStore } from "react";
import { setOwnKeys } from "./shortcuts.js";
import { LANGUAGES, matchLanguage, setWords } from "./i18n.js";

const DEFAULTS = { layout: "sidebar", view: "list", language: "system", colors: "system", font: "", scale: 100, motion: "system", keys: {} };
export const SCALES = [80, 90, 100, 110, 125, 150];
const saved = () => { try { return JSON.parse(localStorage.getItem("prefs")); } catch { return null; } };
let prefs = { ...DEFAULTS, ...saved() };
const listeners = new Set();
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const usePrefs = () => useSyncExternalStore(subscribe, () => prefs);

const still = matchMedia("(prefers-reduced-motion: reduce)");
const root = document.documentElement;
function apply() {
  setOwnKeys(prefs.keys);
  root.style.colorScheme = prefs.colors === "system" ? "" : prefs.colors; // index.html does this too, before the first paint
  root.style.fontFamily = prefs.font.trim() ? `${JSON.stringify(prefs.font.trim())}, system-ui, sans-serif` : "";
  root.style.setProperty("--scale", prefs.scale / 100);
  root.toggleAttribute("data-still", prefs.motion === "system" ? still.matches : prefs.motion === "on");
}
still.addEventListener("change", apply);

async function loadWords() {
  const wanted = prefs.language;
  const code = Object.hasOwn(LANGUAGES, wanted) ? wanted : matchLanguage(navigator.languages);
  const messages = (await import(`./locales/${code}.json`)).default;
  if (wanted !== prefs.language) return; // changed again meanwhile
  setWords(code, messages);
  root.lang = code;
}

export async function setPrefs(patch) {
  prefs = { ...prefs, ...patch };
  localStorage.setItem("prefs", JSON.stringify(prefs));
  apply();
  if ("language" in patch) await loadWords();
  prefs = { ...prefs }; // the words changed as well
  for (const fn of listeners) fn();
}

export function startPrefs() {
  apply();
  return loadWords();
}
window.addEventListener("languagechange", () => setPrefs({ language: prefs.language }));
export const isStill = () => root.hasAttribute("data-still");
