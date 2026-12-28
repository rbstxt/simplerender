/** Puts the engines into public/engines. FastWarp and TurboTurboWarp are separate GPL programs, fetched here. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { SCAFFOLDING_DIR, readScaffoldingWithVirtualClock } from "@simplerender/core/virtual-clock.js";

const web = path.resolve(import.meta.dirname, "..");
const source = path.resolve(web, "../../packages/engines");
const out = path.join(web, "public/engines");
fs.rmSync(out, { recursive: true, force: true });

for (const name of ["fastwarp", "ttw"]) {
  const cache = path.join(web, ".engines", name);
  execFileSync("bash", [path.join(source, name, "setup.sh"), cache], { stdio: "inherit" });
  fs.cpSync(cache, path.join(out, name), { recursive: true });
  fs.copyFileSync(path.join(source, name, "adapter.js"), path.join(out, name, "adapter.js"));
}

fs.mkdirSync(path.join(out, "turbowarp"), { recursive: true });
fs.writeFileSync(path.join(out, "turbowarp/scaffolding.js"), readScaffoldingWithVirtualClock());
fs.copyFileSync(path.join(SCAFFOLDING_DIR, "LICENSE"), path.join(out, "turbowarp/LICENSE"));
