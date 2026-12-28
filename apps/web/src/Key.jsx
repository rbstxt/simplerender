/**
 * Shortcuts live on the buttons and menus they press: spread `keyed("new")` on one and show <Key>new</Key> in it.
 * So a shortcut works exactly when its button does. Which keys these are is in shortcuts.js.
 */
import { t, withKey } from "./i18n.js";
import { FIXED, GROUPS, MAC, isCommand, keyIn, keysOf, showKey } from "./shortcuts.js";

const spoken = (key) => key.replace("Mod+", MAC ? "Meta+" : "Control+").replace("Ctrl+", "Control+");
export const keyed = (id) => ({ "data-key": id, "aria-keyshortcuts": keysOf(id).map(spoken).join(" ") || undefined });
export function Key({ children: id }) {
  const [key] = keysOf(id);
  return key ? <kbd aria-hidden="true" data-always={isCommand(key) || undefined}>{showKey(key)}</kbd> : null;
}
/** A button's title with its keys. `name` is in locales/*.json. */
export function hint(name, ...ids) {
  const keys = ids.flatMap((id) => keysOf(id).slice(0, 1)).map((k) => showKey(k)).join("　");
  return keys ? withKey(name, keys) : t(name);
}

/** What the ? key shows. */
export const KeyList = ({ groups, ...props }) => (
  <dl {...props} className="keys-list" popover="auto" aria-label={t("player.keys")}>
    {groups.flatMap((group) => [
      ...GROUPS[group].map(([id, name, , values]) => ({ id, name, values, keys: keysOf(id).map((k) => showKey(k)).join("　") })),
      ...FIXED[group].map(([id, name, keys]) => ({ id, name, keys: fixedText(keys) })),
    ]).filter((row) => row.keys).map((row) => <div key={row.id}><dt>{t(row.name, row.values)}</dt><dd>{row.keys}</dd></div>)}
  </dl>
);
export const fixedText = (keys) => (keys.length === 10 ? "0〜9" : keys.slice(0, 4).map((k) => showKey(k)).join("　"));

/** Browsers also draw the focus ring after clicks and shortcuts. It only helps while moving with Tab. */
export function watchFocus() {
  const show = (on) => document.documentElement.toggleAttribute("data-tabbing", on);
  window.addEventListener("pointerdown", () => show(false), true);
  window.addEventListener("keydown", (e) => { if (e.key === "Tab") show(true); else if (/^[a-z[\]]$/i.test(e.key)) show(false); }, true);
}

export function pressKey(e) {
  if (e.defaultPrevented || e.repeat || e.isComposing || document.fullscreenElement) return;
  const key = keyIn(e);
  if (!key || (!isCommand(key) && e.target.closest?.("textarea, input:not([type=range], [type=checkbox])"))) return;
  const target = [...document.querySelectorAll("[data-key]")].find((el) => keysOf(el.dataset.key).includes(key) && !el.matches(":disabled") && el.getClientRects().length);
  if (!target) return;
  e.preventDefault();
  if (target.tagName === "INPUT") return target.select();
  target.click();
}
