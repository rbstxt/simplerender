import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { isGray, withoutTint } from "../src/color-effect.js";

test("the shaders of the engines lose only what tints grays", () => {
  // As it is in TurboWarp's file, where the shader is a string.
  const file = fs.readFileSync(createRequire(import.meta.url).resolve("@turbowarp/scaffolding"), "utf8");
  const from = file.lastIndexOf("vec3 hsv = convertRGB2HSV"), text = file.slice(from, file.indexOf("#endif", from)).replace(/\\n/g, "\n").replace(/\\t/g, "\t");
  const kept = withoutTint(text);
  assert.match(text, /hsv\.y < minSaturation/);
  assert.doesNotMatch(kept, /hsv\.[zy] </);
  assert.match(kept, /hsv\.x = mod\(hsv\.x \+ u_color, 1\.0\);/);
  // As TurboTurboWarp writes it.
  assert.equal(withoutTint("a; if (h.z < 0.055) h = vec3(0.0, 1.0, 0.055); else if (h.y < 0.09) h = vec3(0.0, 0.09, h.z);\nb;"), "a; \nb;");
});

test("grays are told from colors", () => {
  for (const color of [[1, 1, 1], [0.5, 0.5, 0.5], [0, 0, 0], [1, 0.95, 0.95], [0.05, 0, 0]]) assert.ok(isGray(color), color.join());
  for (const color of [[1, 0, 0], [1, 0.85, 0.85], [0.1, 0, 0]]) assert.ok(!isGray(color), color.join());
});
