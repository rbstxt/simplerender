/**
 * What can be done with the keyboard, and with which keys. A key is written as "Mod+Shift+K": Mod is ⌘ on a Mac and Ctrl elsewhere.
 * The visitor's own keys replace the ones here and are saved with the prefs.
 */
const { navigator } = globalThis;
export const MAC = /Mac|iP/i.test(navigator?.userAgentData?.platform || navigator?.platform || "");

/** [id, name in locales/*.json, keys, values for the name]. The keys of the app work beside those of the list and of the player. */
export const GROUPS = {
  app: [
    ["new", "list.new", ["N"]], ["previous", "keys.previous", ["["]], ["next", "keys.nextProject", ["]"]],
    ["quality", "option.quality", ["Q"]], ["fps", "option.fps", ["P"]], ["blur", "option.blur", ["B"]], ["more", "option.more", ["G"]],
    ["save", "keys.save", ["S"]], ["redraw", "job.redraw", ["R"]], ["otherEngine", "keys.otherEngine", ["E"]], ["cancel", "keys.cancel", ["X"]], ["resetRange", "timeline.reset", ["Z"]],
    ["open", "home.openFile", ["Mod+O"]], ["sidebar", "keys.sidebar", ["Mod+B"]], ["settings", "settings.title", ["Mod+Shift+,"]], ["search", "settings.search", ["Mod+F"]], ["help", "player.keys", ["?"]],
  ],
  list: [
    ["toggle", "keys.toggle", ["Space"]], ["selectAll", "keys.selectAll", ["Mod+A"]], ["render", "keys.render", ["Enter"]], ["view", "keys.view", ["V"]], ["details", "picker.details", ["I"]],
  ],
  player: [
    ["play", "keys.playPause", ["Space", "K"]], ["frameBack", "player.previous", [","]], ["frameForward", "player.next", ["."]],
    ["back1", "keys.back", ["Shift+ArrowLeft"], { n: 1 }], ["forward1", "keys.forward", ["Shift+ArrowRight"], { n: 1 }],
    ["back5", "keys.back", ["ArrowLeft"], { n: 5 }], ["forward5", "keys.forward", ["ArrowRight"], { n: 5 }],
    ["back10", "keys.back", ["J"], { n: 10 }], ["forward10", "keys.forward", ["L"], { n: 10 }], ["toStart", "keys.toStart", ["Home"]], ["toEnd", "keys.toEnd", ["End"]],
    ["louder", "keys.louder", ["ArrowUp"]], ["quieter", "keys.quieter", ["ArrowDown"]], ["mute", "player.mute", ["M"]], ["slower", "keys.slower", ["<"]], ["faster", "keys.faster", [">"]],
    ["fullscreen", "player.fullscreen", ["F"]], ["capture", "player.capture", ["C"]],
  ],
};
const ARROWS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
/** These cannot be changed. */
export const FIXED = {
  app: [],
  list: [["move", "keys.move", [...ARROWS, "Home", "End"]], ["extend", "keys.extend", [...ARROWS, "Home", "End"].map((k) => `Shift+${k}`)], ["clear", "keys.clear", ["Escape"]]],
  player: [["percent", "keys.percent", [..."0123456789"]]],
};
const ALL = new Map(Object.entries(GROUPS).flatMap(([group, rows]) => rows.map(([id, name, keys, values]) => [id, { id, group, name, keys, values }])));

let own = {};
export const setOwnKeys = (keys) => { own = keys ?? {}; };
export const keysOf = (id, keys = own) => (Object.hasOwn(keys, id) ? keys[id] : ALL.get(id).keys);
export const isOwn = (id) => Object.hasOwn(own, id);
/** Only what differs from the defaults is kept, so that new defaults reach everyone else. */
const differing = (keys) => Object.fromEntries(Object.entries(keys).filter(([id, k]) => k.join(" ") !== ALL.get(id).keys.join(" ")));
/** The visitor's keys after giving `id` these ones, and taking them from the commands in `from`. */
export function withKeys(id, keys, from = []) {
  const next = { ...own, [id]: keys };
  for (const other of from) next[other] = keysOf(other).filter((k) => !keys.includes(k));
  return differing(next);
}
export const withDefault = (id) => { const { [id]: _, ...rest } = own; return rest; };

const overlap = (a, b) => a === b || a === "app" || b === "app";
/** What else uses `key` where `id` works: {commands, fixed}, the latter as rows of FIXED. */
export function usersOf(key, id, keys = own) {
  const { group } = ALL.get(id);
  return {
    commands: [...ALL.values()].filter((c) => c.id !== id && overlap(group, c.group) && keysOf(c.id, keys).includes(key)),
    fixed: Object.entries(FIXED).filter(([g]) => overlap(group, g)).flatMap(([, rows]) => rows.filter(([, , used]) => used.includes(key))),
  };
}

const NAMED = "Space|Enter|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Arrow(?:Up|Down|Left|Right)|F\\d{1,2}";
const KEY = new RegExp(`^(?:Mod\\+)?(?:Ctrl\\+)?(?:Alt\\+)?(?:Shift\\+)?(?:[^\\s\\p{Ll}]|${NAMED})$`, "u");
/** What the keys write without Shift: on this keyboard where the browser tells, else on a US one. */
const PLAIN = { Comma: ",", Period: ".", Slash: "/", Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Minus: "-", Equal: "=", Backquote: "`" };
let layout = null;
navigator?.keyboard?.getLayoutMap?.().then((map) => { layout = map; }, () => {});
const plainAt = (code) => [layout?.get(code), PLAIN[code], code?.match(/^(?:Key|Digit)(.)$/)?.[1]].find((c) => /^[!-~]$/.test(c))?.toUpperCase();
/** The key that an event is about, or null for others, such as Shift alone. */
export function keyIn(e, mac = MAC) {
  const typed = e.key === " " ? "Space" : e.key;
  // Option writes other letters, and other alphabets have no shortcuts: what counts there is the place on the keyboard.
  const place = e.code?.match(/^(?:Key|Digit)(.)$/)?.[1];
  // ⇧⌘, is that, and not ⌘<.
  const plain = e.shiftKey && (e.metaKey || e.ctrlKey || e.altKey) && [...typed].length === 1 && plainAt(e.code);
  const name = plain ? plain : place && [...typed].length === 1 && (e.altKey || !/^[ -~]$/.test(typed)) ? place : [...typed].length === 1 ? typed.toUpperCase() : typed;
  const shifts = e.shiftKey && (plain || name.length > 1 || name.toLowerCase() !== name || name === place); // "?" already says it
  const key = `${(mac ? e.metaKey : e.ctrlKey) ? "Mod+" : ""}${mac && e.ctrlKey ? "Ctrl+" : ""}${e.altKey ? "Alt+" : ""}${shifts ? "Shift+" : ""}${name}`;
  return KEY.test(key) ? key : null;
}
/** Keys that also work while typing. */
export const isCommand = (key) => /^(?:Mod|Ctrl)\+/.test(key);

const SIGNS = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Escape: "Esc", PageUp: "Page Up", PageDown: "Page Down" };
const MAC_SIGNS = { Mod: "⌘", Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Enter: "↵", Backspace: "⌫" };
const MAC_ORDER = ["Ctrl", "Alt", "Shift", "Mod"];
/** How a key is shown, in parts: ["⇧", "⌘", "B"] on a Mac and ["Ctrl", "Shift", "B"] elsewhere. */
export function partsOf(key, mac = MAC) {
  const [, mods, name] = key.match(/^((?:(?:Mod|Ctrl|Alt|Shift)\+)*)(.+)$/su);
  const held = mods.split("+").filter(Boolean);
  if (mac) held.sort((a, b) => MAC_ORDER.indexOf(a) - MAC_ORDER.indexOf(b));
  return [...held, name].map((part) => (mac && MAC_SIGNS[part]) || SIGNS[part] || (part === "Mod" ? "Ctrl" : part));
}
export const showKey = (key, mac = MAC) => partsOf(key, mac).join(mac ? "" : "+");

const FORMAT = "simplerender-shortcuts";
export const exportKeys = () => `${JSON.stringify({ format: FORMAT, version: 1, keys: Object.fromEntries([...ALL.keys()].map((id) => [id, keysOf(id)])) }, null, 2)}\n`;
/** The visitor's keys from an exported file. Throws if it is something else, or if one key would do two things. */
export function importKeys(text, mac = MAC) {
  const file = JSON.parse(text);
  if (file?.format !== FORMAT || file.version !== 1 || typeof file.keys !== "object" || !file.keys) throw new Error("not a shortcuts file");
  const keys = {};
  for (const [id, list] of Object.entries(file.keys)) {
    if (!ALL.has(id)) continue; // from another version
    if (!Array.isArray(list) || !list.every((k) => typeof k === "string" && KEY.test(k))) throw new Error(`bad keys for ${id}`);
    // Elsewhere than on a Mac there is no other Ctrl.
    keys[id] = [...new Set(mac ? list : list.map((k) => k.replace(/^(?:Mod\+)?Ctrl\+/, "Mod+")))];
  }
  for (const id of ALL.keys()) {
    for (const key of keysOf(id, keys)) {
      const { commands, fixed } = usersOf(key, id, keys);
      if (commands.length + fixed.length) throw new Error(`${key} is used twice`);
    }
  }
  return differing(keys);
}
