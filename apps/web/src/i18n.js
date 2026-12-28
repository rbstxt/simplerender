/** Everything the interface says, from locales/*.json. */
export const LANGUAGES = {
  ja: "日本語", en: "English", "zh-CN": "简体中文", "zh-TW": "繁體中文", ko: "한국어", es: "Español", "pt-BR": "Português (Brasil)", fr: "Français", de: "Deutsch",
  it: "Italiano", pl: "Polski", ru: "Русский", uk: "Українська", tr: "Türkçe", id: "Bahasa Indonesia", vi: "Tiếng Việt", th: "ไทย",
};

/** The first of the visitor's languages that there is a translation for. */
export function matchLanguage(wanted) {
  for (const tag of wanted) {
    const { language, script, region } = new Intl.Locale(tag);
    if (language === "zh") return script === "Hant" || (!script && ["TW", "HK", "MO"].includes(region)) ? "zh-TW" : "zh-CN";
    if (language === "pt") return "pt-BR";
    if (Object.hasOwn(LANGUAGES, language)) return language;
  }
  return "en";
}

let code = "ja", words = {}, plurals = new Intl.PluralRules(code);
export const language = () => code;
export function setWords(next, messages) {
  code = next;
  words = messages;
  plurals = new Intl.PluralRules(code);
}

export const list = (items) => new Intl.ListFormat(code, { type: "conjunction" }).format(items);
const show = (value) => (typeof value === "number" ? value.toLocaleString(code) : Array.isArray(value) ? list(value) : value);
/** With a fixed number of digits after the point. */
export const fixed = (value, digits) => value.toLocaleString(code, { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** `values.n` chooses between plural forms. */
export function t(key, values) {
  let text = words[key] ?? key;
  if (typeof text === "object") text = text[plurals.select(values.n)] ?? text.other;
  return values ? text.replace(/\{(\w+)\}/g, (slot, name) => (name in values ? show(values[name]) : slot)) : text;
}
export const withKey = (key, hotkey) => t("withKey", { label: t(key), key: hotkey });

/** Messages are kept as {key, values}, or several in an array, so that they follow the language. Plain text stays as it is. */
export function say(message) {
  if (Array.isArray(message)) return message.map(say).join(/^(ja|zh|th)/.test(code) ? "" : " ");
  return message?.key ? t(message.key, message.values) : message;
}
