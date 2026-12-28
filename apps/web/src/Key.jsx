/**
 * Shortcuts live on the buttons and menus they press: spread `keyed("N")` on one and show <Key>N</Key> in it.
 * So a shortcut works exactly when its button does.
 */
const MAC = /Mac|iP/.test(navigator.platform);
const isCommand = (key) => key.length > 1; // "⌘O" also works while typing

export const keyed = (key) => ({ "data-key": key, "aria-keyshortcuts": isCommand(key) ? `${MAC ? "Meta" : "Control"}+${key.at(-1)}` : key });
export const keyText = (key) => (isCommand(key) && !MAC ? `Ctrl ${key.at(-1)}` : key);
export const Key = ({ children }) => <kbd aria-hidden="true" data-always={isCommand(children) || undefined}>{keyText(children)}</kbd>;

/** Browsers also draw the focus ring after clicks and shortcuts. It only helps while moving with Tab. */
export function watchFocus() {
  const show = (on) => document.documentElement.toggleAttribute("data-tabbing", on);
  window.addEventListener("pointerdown", () => show(false), true);
  window.addEventListener("keydown", (e) => { if (e.key === "Tab") show(true); else if (/^[a-z[\]]$/i.test(e.key)) show(false); }, true);
}

export function pressKey(e) {
  if (e.defaultPrevented || e.altKey || e.repeat || e.isComposing || document.fullscreenElement) return;
  const command = MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!command && (e.metaKey || e.ctrlKey || e.target.closest?.("select, textarea, input:not([type=range])"))) return;
  if (e.shiftKey) return;
  const key = (command ? "⌘" : "") + e.key.toUpperCase();
  const target = [...document.querySelectorAll("[data-key]")].find((el) => el.dataset.key === key && !el.matches(":disabled") && el.getClientRects().length);
  if (!target) return;
  e.preventDefault();
  if (target.tagName === "INPUT") return target.select();
  if (target.tagName !== "SELECT") return target.click();
  target.focus();
  try { target.showPicker(); } catch {} // where it is missing, the arrow keys change the focused menu
}
