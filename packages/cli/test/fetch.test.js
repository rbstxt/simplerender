import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/fetch-sb3.py", import.meta.url));

test("fetch-sb3 --id reads Scratch and Placeholder links", () => {
  const id = (source) => execFileSync("python3", ["-I", SCRIPT, "--id", source], { encoding: "utf8" }).trim();
  const share = "2d662d0a-2e64-4841-9820-5c79a2d95784";
  assert.equal(id(`https://share.turbowarp.org/projects/${share}`), share);
  assert.equal(id(share), share);
  assert.equal(id("https://scratch.mit.edu/projects/1285592106/"), "1285592106");
  assert.equal(id("1285592106"), "1285592106");
});

test("fetch-sb3 --check rejects an .sb3 with missing assets", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sb3-"));
  try {
    const asset = `${"a".repeat(32)}.svg`;
    fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify({ targets: [{ costumes: [{ md5ext: asset }], sounds: [] }] }));
    fs.writeFileSync(path.join(dir, asset), "<svg/>");
    const check = (...files) => {
      const out = path.join(dir, `${files.length}.sb3`);
      execFileSync("zip", ["-q", out, ...files], { cwd: dir });
      return spawnSync("python3", ["-I", SCRIPT, "--check", out]).status;
    };
    assert.equal(check("project.json"), 1);
    assert.equal(check("project.json", asset), 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
