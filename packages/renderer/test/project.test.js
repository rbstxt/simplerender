import assert from "node:assert/strict";
import test from "node:test";
import { LOSS, createBudget } from "../src/frame/quality.js";
import { openProject, prepareProject } from "../src/project.js";
import { unzip, zip } from "../src/zip.js";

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

test("the loss only grows while a video would take too much", async () => {
  const budget = createBudget({ fps: 60, most: 6e6 }), at = (mbps, frames) => { for (let i = 0; i < frames; i++) budget.took(mbps * 1e6 / 8 / 60); return budget.loss(); };
  assert.equal(at(3, 60), LOSS);
  assert.ok(at(20, 30) > LOSS + 5);
  assert.ok(at(20, 200) <= 40);
  assert.equal(at(1, 200), LOSS);
});

test("a file that is no project says why", async () => {
  const code = (files) => openProject(files).then(() => null, (error) => error.code);
  const packed = (name, text) => new Blob(zip(new Map([[name, new TextEncoder().encode(text)]]))).arrayBuffer();
  assert.equal(await code(new ArrayBuffer(50)), "not-sb3");
  assert.equal(await code(await packed("a.txt", "")), "no-json");
  assert.equal(await code(await packed("project.json", "{}")), "format");
  assert.equal(await code(await packed("project.json", '{"targets":[]}')), null);
});
