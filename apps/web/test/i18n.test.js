import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { LANGUAGES, matchLanguage, say, setWords, t } from "../src/i18n.js";
import { findIn, searchEntries } from "../src/search.js";
import { FIXED, GROUPS } from "../src/shortcuts.js";

const src = new URL("../src/", import.meta.url);
const read = (code) => JSON.parse(readFileSync(new URL(`locales/${code}.json`, src)));
const ja = read("ja");
const slots = (text) => [...text.matchAll(/\{\w+\}/g)].map(String).sort().join();

test("every language says everything, with the same values and its own plural forms", () => {
  assert.deepEqual(readdirSync(new URL("locales/", src)).sort(), Object.keys(LANGUAGES).map((c) => `${c}.json`).sort());
  for (const code of Object.keys(LANGUAGES)) {
    const words = read(code);
    assert.deepEqual(Object.keys(words), Object.keys(ja), code);
    for (const [key, text] of Object.entries(ja)) {
      if (typeof text === "string") assert.equal(slots(words[key]), slots(text), `${code} ${key}`);
      else {
        // A newer ICU may know more forms than this one.
        for (const form of new Intl.PluralRules(code).resolvedOptions().pluralCategories) assert.ok(form in words[key], `${code} ${key} ${form}`);
        for (const form of Object.values(words[key])) assert.ok([slots(text.other), ""].includes(slots(form)), `${code} ${key}`);
      }
    }
  }
});

test("the interface only asks for words that exist", () => {
  for (const file of readdirSync(src).filter((f) => /\.jsx?$/.test(f))) {
    const code = readFileSync(new URL(file, src), "utf8");
    for (const [, key] of code.matchAll(/"((?:status|summary|home|projects|job|list|option|timeline|picker|player|keys|settings|notice|error|detail|save|share)\.[a-zA-Z0-9]+)"/g)) assert.ok(key in ja, `${file}: ${key}`);
  }
  for (const [, key] of [...Object.values(GROUPS), ...Object.values(FIXED)].flat()) assert.ok(key in ja, key);
});

test("languages are matched, and messages follow them", () => {
  assert.equal(matchLanguage(["zh-Hant-HK"]), "zh-TW");
  assert.equal(matchLanguage(["zh"]), "zh-CN");
  assert.equal(matchLanguage(["sv", "pt-PT"]), "pt-BR");
  assert.equal(matchLanguage(["sv"]), "en");
  const message = [{ key: "a", values: { n: 1 } }, { key: "b", values: { names: ["X", "Y"] } }];
  setWords("en", { a: { one: "{n} file.", other: "{n} files." }, b: "{names}!" });
  assert.equal(say(message), "1 file. X and Y!");
  assert.equal(t("a", { n: 1200 }), "1,200 files.");
  setWords("ja", { a: { other: "{n}個。" }, b: "{names}！" });
  assert.equal(say(message), "1個。X、Y！");
});

test("settings are found by kana, accents and other words, titles first", () => {
  assert.deepEqual(findIn("UIフォント", "ふぉ"), [2, 4]);
  assert.deepEqual(findIn("Réglages", "reg"), [0, 3]);
  assert.equal(findIn("Zoom", "x"), null);
  const entries = [{ title: "Colors", words: "theme", place: "" }, { title: "Theme", words: "", place: "" }].map((e) => ({ ...e, top: false }));
  assert.deepEqual(searchEntries(entries, "theme").map((e) => e.title), ["Theme", "Colors"]);
});
