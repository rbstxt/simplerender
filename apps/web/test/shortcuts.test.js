import assert from "node:assert/strict";
import test from "node:test";
import { GROUPS, exportKeys, importKeys, keyIn, keysOf, setOwnKeys, showKey, usersOf, withDefault, withKeys } from "../src/shortcuts.js";

const IDS = Object.values(GROUPS).flat().map(([id]) => id);
const press = (key, more = {}) => ({ key, code: "", ...more });

test("no key does two things at once", () => {
  assert.equal(new Set(IDS).size, IDS.length);
  for (const id of IDS) for (const key of keysOf(id)) assert.deepEqual(usersOf(key, id), { commands: [], fixed: [] }, `${id} ${key}`);
});

test("keys are read the same with other alphabets, Option and Shift", () => {
  assert.equal(keyIn(press("k", { code: "KeyK" })), "K");
  assert.equal(keyIn(press("л", { code: "KeyK" })), "K");
  assert.equal(keyIn(press("˚", { code: "KeyK", altKey: true })), "Alt+K");
  assert.equal(keyIn(press("K", { code: "KeyK", shiftKey: true })), "Shift+K");
  assert.equal(keyIn(press("?", { code: "Slash", shiftKey: true })), "?");
  assert.equal(keyIn(press("b", { code: "KeyB", metaKey: true }), true), "Mod+B");
  assert.equal(keyIn(press("b", { code: "KeyB", ctrlKey: true }), false), "Mod+B");
  // Browsers differ in whether Shift changes the letter while ⌘ is held.
  for (const key of [",", "<", ";"]) assert.equal(keyIn(press(key, { code: "Comma", metaKey: true, shiftKey: true }), true), "Mod+Shift+,");
  assert.equal(keyIn(press("!", { code: "Digit1", ctrlKey: true, shiftKey: true }), false), "Mod+Shift+1");
  assert.equal(showKey(keysOf("settings")[0], true), "⇧⌘,");
  assert.equal(showKey(keysOf("settings")[0], false), "Ctrl+Shift+,");
  assert.equal(keyIn(press("ArrowLeft", { shiftKey: true })), "Shift+ArrowLeft");
  assert.equal(keyIn(press(" ")), "Space");
  for (const key of ["Shift", "Escape", "Tab", "Dead"]) assert.equal(keyIn(press(key)), null);
  assert.equal(showKey("Mod+Shift+B", true), "⇧⌘B");
  assert.equal(showKey("Mod++", false), "Ctrl++");
});

test("a key moves from one command to another, and only changes are kept", () => {
  assert.deepEqual(usersOf("S", "mute").commands.map((c) => c.id), ["save"]);
  assert.deepEqual(usersOf("V", "mute").commands, []); // the list and the player are never on screen together
  assert.equal(usersOf("5", "mute").fixed.length, 1);
  const keys = withKeys("mute", ["S"], ["save"]);
  assert.deepEqual(keys, { mute: ["S"], save: [] });
  setOwnKeys(keys);
  assert.deepEqual(importKeys(exportKeys()), keys);
  assert.deepEqual(withDefault("mute"), { save: [] });
  assert.deepEqual(withKeys("save", ["S"], ["mute"]), { mute: [] });
  setOwnKeys({});
  assert.deepEqual(importKeys(exportKeys()), {});
});

test("files that make no sense are refused", () => {
  const file = (keys) => JSON.stringify({ format: "simplerender-shortcuts", version: 1, keys });
  for (const text of ["", "null", "{}", file({ mute: "S" }), file({ mute: ["nonsense"] }), file({ mute: ["S"] }), file({ mute: ["Escape"] })]) assert.throws(() => importKeys(text), undefined, text);
  assert.deepEqual(importKeys(file({ unknown: ["S"], mute: ["Ctrl+M"] }), false), { mute: ["Mod+M"] });
});
