import assert from "node:assert/strict";
import test from "node:test";
import { prepareProject, projectIds } from "../src/project.js";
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
