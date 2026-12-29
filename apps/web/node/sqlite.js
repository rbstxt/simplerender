/** SQLite with the part of D1's interface that share/ uses. */
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

const MIGRATIONS = new URL("../migrations/", import.meta.url);

export function sqlite(path) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL");
  const { user_version: done } = db.prepare("PRAGMA user_version").get();
  readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort().forEach((file, i) => {
    if (i >= done) db.exec(`BEGIN; ${readFileSync(new URL(file, MIGRATIONS), "utf8")}; PRAGMA user_version = ${i + 1}; COMMIT`);
  });
  const statement = (sql, values = []) => ({
    bind: (...next) => statement(sql, next),
    first: async () => db.prepare(sql).get(...values) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...values) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...values).changes) } }),
  });
  return { prepare: (sql) => statement(sql), batch: (statements) => Promise.all(statements.map((s) => s.all())) };
}
