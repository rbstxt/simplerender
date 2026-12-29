import assert from "node:assert/strict";
import test from "node:test";
import { listAt, projectAt, readLinks, settingsAddress, settingsAt } from "../src/links.js";
import { arrange } from "../src/lists.js";
import { downloadProject, prepareProject } from "../src/project.js";
import relay from "../worker.js";
import { unzip, zip } from "../src/zip.js";

const projectIds = (text) => readLinks(text).projects.map((p) => p.pid);
const idInPath = (path) => projectAt(`https://render.example${path}`)?.pid;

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
  const { files, missing } = await downloadProject({ pid: SHARE }, { signal: new AbortController().signal, onMeta() {}, onProgress() {} });
  assert.equal(new TextDecoder().decode(files.get("a.svg")), "svg");
  assert.deepEqual(missing, ["gone.svg"]);
  assert.ok(asked.every((url) => url.startsWith("/share/")));
});

test("links work with the parameters TurboWarp has", () => {
  const at = (path) => projectAt(`https://render.example${path}`);
  assert.deepEqual(at("/123?fps=30&turbo&username=a%20b&clones=Infinity&offscreen&limitless&size=640x360"), {
    address: "/123?fps=30&size=640x360&username=a+b&clones=Infinity&offscreen&limitless", pid: "123", fps: 30,
    options: { username: "a b", size: [640, 360], runtimeOptions: { maxClones: 1e9, fencing: false, miscLimits: false } },
  });
  assert.equal(at("/123?60fps").fps, 60);
  assert.equal(at("/123/fullscreen").pid, "123");
  assert.deepEqual(at("/#123?token=x_y"), { address: "/123?token=x_y", pid: "123", token: "x_y", options: {} });
  const file = at("/?project_url=example.com/a.sb3&project_title=A&extension=https://example.com/x.js");
  assert.deepEqual([file.url, file.title, file.pid], ["https://example.com/a.sb3", "A", undefined]);
  assert.deepEqual(at(file.address), file);
  assert.equal(at(`/?project_url=https://share.turbowarp.org/api/projects/${SHARE}`).pid, SHARE);
  for (const path of ["/", "/?project_url=", "/?token=1", "/other"]) assert.equal(at(path), null, path);
  assert.ok(!at("/?project_url=javascript:alert(1)")?.url.startsWith("javascript")); // read as an address on the web
  assert.equal(readLinks("https://turbowarp.org/?project_url=example.com/a.sb3").projects[0].url, "https://example.com/a.sb3");
});

test("many links are read at once, and one that cannot be read is told", () => {
  const { projects, lists, unread } = readLinks("https://scratch.mit.edu/projects/1445027493/\n\nこれも 818985345\nhttps://scratch.mit.edu/users/Ashibara_Art/projects/\nhttps://scratch.mit.edu/studios/5842709/");
  assert.deepEqual(projects.map((p) => p.pid), ["1445027493", "818985345"]);
  assert.deepEqual(lists, [{ kind: "users", id: "Ashibara_Art" }, { kind: "studios", id: "5842709" }]);
  assert.equal(unread, null);
  assert.equal(readLinks("1445027493\nhttps://example.com/1").unread, 2);
});

test("a line of @names means users", () => {
  const names = (text) => readLinks(text).lists.map((l) => `${l.kind}/${l.id}`);
  assert.deepEqual(names("@Ashibara_Art"), ["users/Ashibara_Art"]);
  assert.deepEqual(names(" ＠-Asolo- @a_b\n1445027493\n@A_B"), ["users/-Asolo-", "users/A_B"]);
  assert.deepEqual(names("Music by @someone 1445027493\nme@example.com"), []);
  assert.equal(readLinks("@Ashibara_Art").unread, null);
});

test("the input takes a name without @, and digits for a project", () => {
  const read = (text) => { const { projects, lists, unread } = readLinks(text, { typed: true }); return [projects.map((p) => p.pid), lists.map((l) => l.id), unread]; };
  assert.deepEqual(read("ashibara_art"), [[], ["ashibara_art"], null]);
  assert.deepEqual(read(" -Asolo- \n1445027493\n@123456\n104\n1234-a"), [["1445027493", "104"], ["-Asolo-", "123456", "1234-a"], null]);
  assert.deepEqual(read("https://scratch.mit.edu/users/a_b/"), [[], ["a_b"], null]);
  assert.equal(read("example.com")[2], 1);
  assert.deepEqual(read("music by someone"), [[], [], null]);
  assert.deepEqual(readLinks("ashibara_art").lists, []); // pasted elsewhere on the page
});

test("a project file from a link brings its costumes from Scratch, and a token opens one that is not shared", async (t) => {
  const asked = [];
  const project = { targets: [{ costumes: [{ md5ext: "a.svg" }], sounds: [] }] };
  t.mock.method(globalThis, "fetch", async (url) => {
    asked.push(url);
    if (url.includes("trampoline")) return new Response(null, { status: 404 });
    return url.endsWith("/get/") ? new Response("svg") : Response.json(project);
  });
  const how = { signal: new AbortController().signal, onMeta() {}, onProgress() {} };
  assert.deepEqual((await downloadProject({ url: "https://example.com/a.json" }, how)).missing, []);
  assert.deepEqual(asked, ["https://example.com/a.json", "https://assets.scratch.mit.edu/internalapi/asset/a.svg/get/"]);
  await downloadProject({ pid: "123", token: "a&b" }, how);
  assert.ok(asked.includes("https://projects.scratch.mit.edu/123?token=a%26b"));
  await assert.rejects(downloadProject({ pid: "123" }, how), { say: { key: "error.notFound", values: undefined } });
});

test("the relay lists projects of users and studios for this site only, and keeps them briefly", async (t) => {
  const asked = [];
  t.mock.method(globalThis, "fetch", async (url, { cf }) => {
    asked.push(url);
    assert.ok(cf.cacheTtlByStatus["200-299"] <= 60);
    if (/studios\/\d+$/.test(url)) return Response.json({ title: "S" });
    return Response.json(Array.from({ length: url.includes("offset=0") ? 40 : 1 }, (_, i) => ({ id: i, title: "t", username: "u", description: "x" })));
  });
  let success = true;
  const ask = (path, init) => relay.fetch(new Request(`https://render.example/scratch/${path}`, init), { LIST_LIMIT: { limit: async () => ({ success }) } });
  for (const path of ["", "users/", "users/a%2Fb", "studios/x", "projects/1", "users/a/messages"]) assert.equal((await ask(path)).status, 404, path);
  for (const offset of ["-40", "1", "x", "99999999"]) assert.equal((await ask(`users/a?offset=${offset}`)).status, 400, offset);
  assert.equal((await ask("users/a", { method: "POST" })).status, 405);
  assert.equal((await ask("users/a", { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
  success = false;
  assert.equal((await ask("users/a")).status, 429);
  assert.deepEqual(asked, []);
  success = true;
  const first = await (await ask("studios/5")).json(), last = await (await ask("studios/5?offset=40")).json();
  assert.deepEqual([first.title, first.projects.length, first.next, last.next], ["S", 40, 40, null]);
  assert.deepEqual(first.projects[1], { id: "1", title: "t", author: "u" });
});

test("a list can be searched and sorted", () => {
  const list = [{ id: "9", title: "Intro 10", views: 1 }, { id: "10", title: "intro 2", views: 5 }, { id: "8", title: "ゲーム", author: "Me", views: 3 }];
  const ids = (...how) => arrange(list, ...how).map((p) => p.id);
  assert.deepEqual(ids("INTRO", "listed"), ["9", "10"]);
  assert.deepEqual(ids("", "new"), ["10", "9", "8"]);
  assert.deepEqual(ids("", "views"), ["10", "8", "9"]);
  assert.deepEqual(ids("intro", "title"), ["10", "9"]);
  assert.deepEqual(ids("me", "listed"), ["8"]);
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
  const index = '<head><meta property="og:title" content="SimpleRender">\n<meta name="twitter:card" content="x"><title>SimpleRender</title></head>';
  const env = { ASSETS: { fetch: async () => new Response(index) }, PROJECT_LIMIT: { limit: async () => ({ success: true }) } };
  const page = async (path) => (await relay.fetch(new Request(`https://render.example${path}`), env)).text();
  const html = await page("/1386375516");
  assert.ok(html.includes('property="og:title" content="&lt;/title&gt;&lt;script&gt;&quot;$&amp;"'));
  assert.ok(html.includes(`property="og:description" content="${"あ".repeat(199)}…"`));
  assert.ok(html.includes("/1386375516_480x360.png"));
  assert.ok(!html.includes("<script>"));
  assert.equal(html.match(/og:title|twitter:card/g).length, 2);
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

  const changed = prepareProject(source, { background: "original", fps: 60, size: [640, 360], runtimeOptions: { maxClones: 9 } });
  assert.deepEqual([changed.stageWidth, changed.stageHeight, changed.twconfig.runtimeOptions], [640, 360, { maxClones: 9 }]);
  const saved = JSON.parse(new TextDecoder().decode((await unzip(await changed.sb3.arrayBuffer())).get("project.json")));
  assert.match(Object.values(saved.targets[0].comments)[0].text, /"maxClones":9.* \/\/ _twconfig_$/);
});

test("zip files are valid for other tools", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const file = `${mkdtempSync("/tmp/simplerender-test-")}/a.zip`;
  writeFileSync(file, Buffer.from(await new Blob(zip(new Map([["あ.txt", Uint8Array.of(104, 105)]]))).arrayBuffer()));
  assert.match(execFileSync("unzip", ["-t", file], { encoding: "utf8" }), /No errors/);
});

test("this site has addresses for users and studios, and reads those of projects as Scratch writes them", () => {
  const at = (path) => listAt(`https://render.example${path}`);
  assert.deepEqual(at("/users/-KiwiFX-"), { kind: "users", id: "-KiwiFX-" });
  assert.deepEqual(at("/users/griffpatch/projects/"), { kind: "users", id: "griffpatch" });
  assert.deepEqual(at("/studios/123/"), { kind: "studios", id: "123" });
  for (const path of ["/", "/123", "/users/", "/users/a.b", "/studios/abc", "/projects/123"]) assert.equal(at(path), null, path);
  assert.equal(projectAt("https://render.example/projects/1277914436/editor?fps=30").address, "/1277914436?fps=30");
  const { lists, projects } = readLinks("https://render.1zworks.com/users/griffpatch render.1zworks.com/studios/5 https://render.1zworks.com/projects/1277914436");
  assert.deepEqual(lists, [{ kind: "users", id: "griffpatch" }, { kind: "studios", id: "5" }]);
  assert.deepEqual(projects.map((p) => p.address), ["/1277914436"]);
});

test("every settings page has an address", () => {
  const at = (path) => settingsAt(`https://render.1zworks.com${path}`);
  for (const page of ["general", "appearance", "shortcuts", "about"]) assert.equal(at(settingsAddress(page)), page);
  assert.equal(at("/settings/"), "general");
  assert.equal(at("/settings/about/"), "about");
  assert.equal(at("/settings/unknown"), "general");
  for (const path of ["/", "/123", "/settingsx", "/settings/about/more", "/users/settings"]) assert.equal(at(path), null, path);
});

test("the worker opens the app at any address, but never in place of a missing file", async () => {
  const { default: worker } = await import("../worker.js");
  const env = { ASSETS: { fetch: async () => new Response("<title>app</title>", { headers: { "Content-Type": "text/html" } }) } };
  const get = (path) => worker.fetch(new Request(`https://render.example${path}`, { headers: { "Sec-Fetch-Mode": "navigate" } }), env);
  for (const path of ["/123", "/settings/about", "/users/name"]) assert.equal(await (await get(path)).text(), "<title>app</title>", path);
  for (const path of ["/assets/none.js", "/scratch/none", "/share/none", "/api/me"]) assert.equal((await get(path)).status, 404, path);
});

test("the loss only grows while a video would take too much", async () => {
  const { LOSS, createBudget } = await import("../frame/quality.js");
  const budget = createBudget({ fps: 60, most: 6e6 }), at = (mbps, frames) => { for (let i = 0; i < frames; i++) budget.took(mbps * 1e6 / 8 / 60); return budget.loss(); };
  assert.equal(at(3, 60), LOSS);
  assert.ok(at(20, 30) > LOSS + 5);
  assert.ok(at(20, 200) <= 40);
  assert.equal(at(1, 200), LOSS);
});
