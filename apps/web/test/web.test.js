import assert from "node:assert/strict";
import test from "node:test";
import { downloadProject, idInPath, prepareProject, projectIds } from "../src/project.js";
import relay from "../worker.js";
import { unzip, zip } from "../src/zip.js";

test("projects are found in pasted text", () => {
  assert.deepEqual(projectIds("https://scratch.mit.edu/projects/1445027493/ と https://turbowarp.org/818985345?fps=60\n1454215742 1445027493"),
    ["1445027493", "818985345", "1454215742"]);
  for (const link of ["https://turbowarp.org/1445027493/editor", "fastwarp.org/1445027493", "https://fastwarp.org/1445027493?engine=vm",
    "ttw.kobajin.com/?fps=250#1445027493", "https://ttw.kobajin.com/?fps=1000#1445027493", "https://ttw.kobajin.com/#1445027493"]) {
    assert.deepEqual(projectIds(link), ["1445027493"], link);
  }
  assert.deepEqual(projectIds("https://example.com/12345 hello 123 v1.23456"), []);
});

const SHARE = "2d662d0a-2e64-4841-9820-5c79a2d95784";
test("Placeholder projects are found in text and in the address", () => {
  assert.deepEqual(projectIds(`https://share.turbowarp.org/projects/${SHARE} 1445027493`), [SHARE, "1445027493"]);
  assert.equal(idInPath(`/${SHARE}`), SHARE);
  assert.equal(idInPath("/1445027493/"), "1445027493");
  for (const path of ["/", "/frame", `/${SHARE}0`]) assert.equal(idInPath(path), undefined);
});

test("Placeholder projects load through the relay", async (t) => {
  const asked = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    asked.push(url);
    if (url.endsWith("/info")) return Response.json({ title: "作品", assets: { "a.svg": "f".repeat(64) } });
    if (url.includes("/assets/")) return new Response("svg");
    return Response.json({ targets: [{ costumes: [{ md5ext: "a.svg" }, { md5ext: "gone.svg" }], sounds: [] }] });
  });
  const { files, missing } = await downloadProject(SHARE, { signal: new AbortController().signal, onMeta() {}, onProgress() {} });
  assert.equal(new TextDecoder().decode(files.get("a.svg")), "svg");
  assert.deepEqual(missing, ["gone.svg"]);
  assert.ok(asked.every((url) => url.startsWith("/share/")));
});

test("the relay describes a project from both versions of Placeholder, and passes on nothing else", async (t) => {
  const asked = [];
  let page = "";
  t.mock.method(globalThis, "fetch", async (url) => {
    asked.push(url);
    return url.endsWith("/assets") ? Response.json({ "b.svg": "2" }) : new Response(page);
  });
  let success = true;
  const limiter = { limit: async () => ({ success }) };
  const ask = (path, init) => relay.fetch(new Request(`https://render.example/share/${path}`, init), { PROJECT_LIMIT: limiter, ASSET_LIMIT: limiter });
  for (const path of ["", "https://example.com/", `projects/${SHARE}/report`, "projects/new", "assets/abc"]) {
    assert.equal((await ask(path)).status, 404, path);
  }
  assert.equal((await ask(`projects/${SHARE}`, { method: "DELETE" })).status, 405);
  success = false;
  assert.equal((await ask(`assets/${"a".repeat(64)}`)).status, 429);
  success = true;
  assert.deepEqual(asked, []);
  page = '<meta property="og:title" content="A &amp;lt; &#39;B&#39;">';
  assert.deepEqual(await (await ask(`projects/${SHARE}/info`)).json(), { title: "A &lt; 'B'", assets: { "b.svg": "2" } });
  page += '<div data-md5exts-to-sha256="{&quot;a.svg&quot;:&quot;1&quot;}">';
  assert.deepEqual((await (await ask(`projects/${SHARE}/info`)).json()).assets, { "a.svg": "1" });
  assert.match((await ask(`assets/${"a".repeat(64)}`)).headers.get("Cache-Control"), /immutable/);
});

test("a project's address describes it to link previews", async (t) => {
  let project = { title: '</title><script>"$&', description: `${"あ".repeat(300)}`, instructions: "" };
  t.mock.method(globalThis, "fetch", async () => (project ? Response.json(project) : new Response(null, { status: 404 })));
  const index = "<head><title>SimpleRender</title></head>";
  const env = { ASSETS: { fetch: async () => new Response(index) }, PROJECT_LIMIT: { limit: async () => ({ success: true }) } };
  const page = async (path) => (await relay.fetch(new Request(`https://render.example${path}`), env)).text();
  const html = await page("/1386375516");
  assert.ok(html.includes('property="og:title" content="&lt;/title&gt;&lt;script&gt;&quot;$&amp;"'));
  assert.ok(html.includes(`property="og:description" content="${"あ".repeat(199)}…"`));
  assert.ok(html.includes("/1386375516_480x360.png"));
  assert.ok(!html.includes("<script>"));
  assert.equal(await page("/other"), index);
  project = null;
  assert.equal(await page("/1386375516"), index);
});

test("prepared project replaces the backdrop and keeps the rest", async () => {
  const stage = { isStage: true, name: "Stage", blocks: {}, comments: {}, costumes: [{ name: "a", assetId: "x", dataFormat: "png" }],
    sounds: [{ name: "音", assetId: "s", dataFormat: "wav", rate: 100, sampleCount: 250 }] };
  const source = { project: { targets: [stage] }, files: new Map([["s.wav", Uint8Array.of(1, 2, 3)]]) };
  const { sb3, sounds } = prepareProject(source, { background: "#00ff00", fps: 60 });
  const files = await unzip(await sb3.arrayBuffer());
  const project = JSON.parse(new TextDecoder().decode(files.get("project.json")));
  assert.match(new TextDecoder().decode(files.get(project.targets[0].costumes[0].md5ext)), /#00ff00/);
  assert.deepEqual([...files.get("s.wav")], [1, 2, 3]);
  assert.deepEqual(sounds[0].sounds[0], { name: "音", file: "s.wav", duration: 2.5 });
  assert.equal(source.project.targets[0].costumes[0].assetId, "x");
});

test("zip files are valid for other tools", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const file = `${mkdtempSync("/tmp/simplerender-test-")}/a.zip`;
  writeFileSync(file, Buffer.from(await new Blob(zip(new Map([["あ.txt", Uint8Array.of(104, 105)]]))).arrayBuffer()));
  assert.match(execFileSync("unzip", ["-t", file], { encoding: "utf8" }), /No errors/);
});
