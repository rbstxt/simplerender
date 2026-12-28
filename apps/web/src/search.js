/** Finds settings as OpenCode does: wherever the words are, and in any letter case, accent or kana. */
const foldChar = (char) => {
  const c = char.normalize("NFKD").replace(/\p{Mn}/gu, "").toLowerCase();
  return c.replace(/[ァ-ヶ]/g, (k) => String.fromCharCode(k.charCodeAt(0) - 0x60));
};

/** Where `query` is in `text`, as [start, end], or null. */
export function findIn(text, query) {
  const wanted = [...query.trim()].map(foldChar).join("");
  if (!wanted) return null;
  let folded = "";
  const from = []; // for each folded character, where it came from
  let at = 0;
  for (const char of text) {
    for (const c of foldChar(char)) { folded += c; from.push([at, at + char.length]); }
    at += char.length;
  }
  const start = folded.indexOf(wanted);
  return start < 0 ? null : [from[start][0], from[start + wanted.length - 1][1]];
}

/** Titles that match come first, then those found by their other words. */
export function searchEntries(entries, query) {
  const rank = (e) => (findIn(e.title, query) ? 0 : findIn(`${e.words} ${e.place}`, query) ? 1 : 2);
  return entries.map((e) => [rank(e), e]).filter(([r]) => r < 2).sort((a, b) => b[1].top - a[1].top || a[0] - b[0]).map(([, e]) => e);
}
