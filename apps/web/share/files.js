/**
 * Where videos are kept. Any object with these methods will do; keys look like "v/ID.mp4":
 *   begin(key, type) → upload        starts a file that comes in parts, all but the last of the same size
 *   part(key, upload, n, bytes) → etag
 *   finish(key, upload, [{partNumber, etag}])
 *   abort(key, upload)
 *   put(key, bytes, type)
 *   remove(keys)
 *   read(key, headers, method) → Response   200, 206, 304, 404 or 416, for the Range and If-None-Match in `headers`
 */
import { AwsClient } from "aws4fetch";

/** An R2 bucket bound to the Worker. */
export function r2(bucket) {
  return {
    begin: async (key, type) => (await bucket.createMultipartUpload(key, { httpMetadata: { contentType: type } })).uploadId,
    part: async (key, upload, n, bytes) => (await bucket.resumeMultipartUpload(key, upload).uploadPart(n, bytes)).etag,
    finish: (key, upload, parts) => bucket.resumeMultipartUpload(key, upload).complete(parts),
    abort: (key, upload) => bucket.resumeMultipartUpload(key, upload).abort(),
    put: (key, bytes, type) => bucket.put(key, bytes, { httpMetadata: { contentType: type } }),
    remove: (keys) => bucket.delete(keys),
    async read(key, headers, method = "GET") {
      if (method === "HEAD") {
        const found = await bucket.head(key);
        return new Response(null, found ? { headers: { "Content-Length": found.size, ETag: found.httpEtag } } : { status: 404 });
      }
      let found;
      try {
        found = await bucket.get(key, { range: headers, onlyIf: headers });
      } catch {
        return new Response(null, { status: 416 });
      }
      if (!found) return new Response(null, { status: 404 });
      const { size, httpEtag, range, body } = found;
      if (!body) return new Response(null, { status: 304, headers: { ETag: httpEtag } });
      if (!headers.has("Range") || !range) return new Response(body, { headers: { "Content-Length": size, ETag: httpEtag } });
      const offset = range.suffix === undefined ? range.offset ?? 0 : Math.max(0, size - range.suffix), length = Math.min(range.length ?? size, size - offset);
      return new Response(body, { status: 206, headers: { "Content-Length": length, "Content-Range": `bytes ${offset}-${offset + length - 1}/${size}`, ETag: httpEtag } });
    },
  };
}

/** Anything that speaks S3: R2, AWS, MinIO, Backblaze B2, ... `endpoint` has no bucket in it. */
export function s3({ endpoint, bucket, region = "auto", accessKeyId, secretAccessKey }) {
  const client = new AwsClient({ accessKeyId, secretAccessKey, region, service: "s3" });
  const at = (key, query = "") => `${endpoint.replace(/\/$/, "")}/${bucket}/${key}${query}`;
  const ask = async (url, options) => {
    const response = await client.fetch(url, options);
    // A finished upload may answer 200 and still tell of an error.
    const text = response.status === 204 ? "" : await response.text();
    if (!response.ok || /<Error>/.test(text)) throw new Error(`S3 ${options.method}: ${response.status} ${text.match(/<Code>([^<]*)/)?.[1] ?? ""}`);
    return { text, etag: response.headers.get("ETag") };
  };
  const of = (upload, more = "") => `?${more}uploadId=${encodeURIComponent(upload)}`;
  const xml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return {
    begin: async (key, type) => (await ask(at(key, "?uploads="), { method: "POST", headers: { "Content-Type": type } })).text.match(/<UploadId>([^<]+)/)[1],
    part: async (key, upload, n, bytes) => (await ask(at(key, of(upload, `partNumber=${n}&`)), { method: "PUT", body: bytes })).etag,
    finish: (key, upload, parts) => ask(at(key, of(upload)), { method: "POST", headers: { "Content-Type": "application/xml" }, body:
      `<CompleteMultipartUpload>${parts.map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${xml(p.etag)}</ETag></Part>`).join("")}</CompleteMultipartUpload>` }),
    abort: (key, upload) => ask(at(key, of(upload)), { method: "DELETE" }),
    put: (key, bytes, type) => ask(at(key), { method: "PUT", headers: { "Content-Type": type }, body: bytes }),
    remove: (keys) => Promise.all(keys.map((key) => ask(at(key), { method: "DELETE" }))),
    async read(key, headers, method = "GET") {
      const wanted = ["Range", "If-None-Match"].filter((name) => headers.has(name)).map((name) => [name, headers.get(name)]);
      const response = await client.fetch(at(key), { method, headers: Object.fromEntries(wanted) });
      if (![200, 206, 304, 404, 416].includes(response.status)) throw new Error(`S3 ${method}: ${response.status}`);
      const kept = ["Content-Length", "Content-Range", "ETag"].filter((name) => response.headers.has(name)).map((name) => [name, response.headers.get(name)]);
      if (response.ok && method === "GET") return new Response(response.body, { status: response.status, headers: Object.fromEntries(kept) });
      await response.body?.cancel();
      return new Response(null, { status: response.status, headers: response.ok || response.status === 304 ? Object.fromEntries(kept) : {} });
    },
  };
}
