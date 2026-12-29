/** Files in a folder, with the interface described in ../share/files.js. */
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

/** The part of a file that a Range header asks for: [first, last], null for all of it, or false when there is no such part. */
export function rangeOf(header, size) {
  const [, first, last] = header?.match(/^bytes=(\d*)-(\d*)$/) ?? [];
  if (!first && !last) return null;
  const from = first ? Number(first) : Math.max(0, size - Number(last)), to = first && last ? Math.min(Number(last), size - 1) : size - 1;
  return from <= to && from < size ? [from, to] : false;
}

/** Answers with a file, or 404. */
export async function answer(path, headers, method = "GET") {
  const found = await stat(path).catch(() => null);
  if (!found?.isFile()) return new Response(null, { status: 404 });
  const { size, mtimeMs } = found, ETag = `"${size.toString(36)}-${Math.floor(mtimeMs).toString(36)}"`;
  if (headers.get("If-None-Match") === ETag) return new Response(null, { status: 304, headers: { ETag } });
  const range = rangeOf(headers.get("Range"), size);
  if (range === false) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  const [start, end] = range ?? [0, size - 1];
  return new Response(method === "HEAD" || !size ? null : Readable.toWeb(createReadStream(path, { start, end })), {
    status: range ? 206 : 200, headers: { "Content-Length": String(end - start + 1), ETag, ...(range && { "Content-Range": `bytes ${start}-${end}/${size}` }) },
  });
}

export function disk(folder) {
  const at = (key) => join(folder, key), parts = (upload) => join(folder, "uploads", upload);
  const write = async (path, bytes) => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, new Uint8Array(bytes)); };
  return {
    begin: async () => { const upload = crypto.randomUUID(); await mkdir(parts(upload), { recursive: true }); return upload; },
    part: async (key, upload, n, bytes) => { await write(join(parts(upload), String(n)), bytes); return String(n); },
    async finish(key, upload, list) {
      const whole = join(parts(upload), "whole");
      await pipeline(async function* () { for (const { partNumber } of list) yield await readFile(join(parts(upload), String(partNumber))); }, createWriteStream(whole));
      await mkdir(dirname(at(key)), { recursive: true });
      await rename(whole, at(key));
      await rm(parts(upload), { recursive: true, force: true });
    },
    abort: (key, upload) => rm(parts(upload), { recursive: true, force: true }),
    put: (key, bytes) => write(at(key), bytes),
    remove: (keys) => Promise.all(keys.map((key) => rm(at(key), { force: true }))),
    read: (key, headers, method) => answer(at(key), headers, method),
  };
}
