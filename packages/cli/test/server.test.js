import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseArgs } from "../src/render.js";
import { startServer } from "../src/server.js";

test("options of the command become settings of the renderer", () => {
  const { settings, pick, look, workers } = parseArgs(["--sb3", "a", "--out", "b"].concat("--no-blur", "--fps", "auto", "--bg", "green", "--start", "2.5", "--workers", "3"));
  assert.deepEqual([settings.blur, settings.fps, settings.background, settings.engine], [0, "auto", "green", "turbowarp"]);
  assert.deepEqual([pick, look, workers], [{ startSec: 2.5 }, false, 3]);
  assert.throws(() => parseArgs(["--sb3", "a"]), /--out/);
  assert.throws(() => parseArgs(["--sb3", "a", "--out", "b", "--fps", "x"]), /--fps x/);
  assert.throws(() => parseArgs(["--sb3", "a", "--out", "b", "--fit", "x"]), /native/);
});

test("the command serves every module the renderer loads, and nothing outside", async () => {
  const sb3 = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sr-")), "a.sb3");
  fs.writeFileSync(sb3, "sb3");
  const server = await startServer({ sb3, engine: "turbowarp", decode: (bytes) => bytes });
  try {
    const get = (name) => fetch(server.origin + name);
    const { imports } = JSON.parse((await (await get("/")).text()).match(/importmap">(.*?)<\/script>/)[1]);
    const seen = new Set(), queue = ["/page.js", "/modules/renderer/frame/main.js"];
    for (let name; (name = queue.pop());) {
      if (seen.has(name)) continue;
      seen.add(name);
      const response = await get(name);
      assert.equal(response.status, 200, name);
      assert.equal(response.headers.get("access-control-allow-origin"), "*");
      if (name.endsWith("/mp4.js")) continue; // only the web app encodes in the browser
      for (const [, wanted] of (await response.text()).matchAll(/(?:from |import |import\()"([^"]+)"/g)) {
        const mapped = Object.keys(imports).find((prefix) => wanted.startsWith(prefix));
        assert.ok(mapped || wanted.startsWith("."), `${name} imports ${wanted}`);
        queue.push(mapped ? imports[mapped] + wanted.slice(mapped.length) : new URL(wanted, `http://x${name}`).pathname);
      }
    }
    assert.ok(seen.has("/modules/renderer/frame/zsmb.js") && seen.has("/modules/core/bars.js"));
    assert.equal(await (await get("/project.sb3")).text(), "sb3");
    for (const name of ["/modules/core/%2e%2e/package.json", "/modules/core/..%2f..%2fpackage.json", "/none"]) assert.equal((await get(name)).status, 404, name);
  } finally {
    await server.close();
  }
});
