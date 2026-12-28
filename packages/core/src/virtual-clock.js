import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { DEFAULT_DAYS2000_OFFSET } from "./clock.js";

export { DEFAULT_DAYS2000_OFFSET };
export const SCAFFOLDING_DIR = path.dirname(path.dirname(createRequire(import.meta.url).resolve("@turbowarp/scaffolding")));

const MS_PER_DAY = 86400000;
const EPOCH_2000_MS = 946684800000; // 2000-01-01T00:00:00.000Z

/**
 * Patch @turbowarp/scaffolding's bundled VM + compiler so every Scratch wall-clock
 * sensing block obeys `runtime.currentMSecs`:
 *   - compiled `sensing_dayssince2000`
 *   - interpreted `sensing_dayssince2000`
 *   - compiled `sensing_current` (year/month/date/dayofweek/hour/minute/second)
 *   - interpreted `sensing_current`
 */
export function readScaffoldingWithVirtualClock({ days2000Offset = DEFAULT_DAYS2000_OFFSET } = {}) {
  let src = fs.readFileSync(path.join(SCAFFOLDING_DIR, "dist/scaffolding-min.js"), "utf8");
  const offsetMs = Math.round(Number(days2000Offset) * MS_PER_DAY);
  if (!Number.isFinite(offsetMs)) {
    throw new Error(`Invalid days2000Offset: ${days2000Offset}`);
  }

  // 1. Compiled daysSince2000 helper (required)
  const compiledDaysFrom = "const daysSince2000 = () => (Date.now() - 946684800000)";
  if (src.split(compiledDaysFrom).length !== 2) {
    throw new Error("Compiled daysSince2000 helper not found in scaffolding-min.js");
  }
  const compiledDaysTo = `const daysSince2000 = () => (${offsetMs} + globalState.thread.target.runtime.currentMSecs)`;
  src = src.replace(compiledDaysFrom, () => compiledDaysTo);

  // 2. Interpreted daysSince2000 method (required)
  const interpDaysRe =
    /daysSince2000\(\)\{const [a-z]=new Date\(2e3,0,1\),[a-z]=new Date,[a-z]=[a-z]\.getTimezoneOffset\(\)-[a-z]\.getTimezoneOffset\(\);let [a-z]=[a-z]\.valueOf\(\)-[a-z]\.valueOf\(\);return [a-z]\+=60\*\([a-z]\.getTimezoneOffset\(\)-[a-z]\)\*1e3,[a-z]\/864e5\}/;
  if (!interpDaysRe.test(src)) {
    throw new Error("Interpreted daysSince2000() method not found in scaffolding-min.js");
  }
  src = src.replace(interpDaysRe, () => `daysSince2000(){return(${offsetMs}+this.runtime.currentMSecs)/864e5}`);

  // 3. Compiled sensing_current (7 cases: year/month/date/dayofweek/hour/minute/second)
  const compiledCurrentFrom = "(new Date().get";
  if (src.split(compiledCurrentFrom).length === 8) {
    const virtualEpoch = EPOCH_2000_MS + offsetMs;
    src = src.replaceAll(compiledCurrentFrom, `(new Date(${virtualEpoch} + runtime.currentMSecs).get`);
  }

  // 4. Interpreted sensing_current
  const interpCurrentRe = /current\(([a-z])\)\{const ([a-z])=([a-z])\.toString\(\1\.CURRENTMENU\)\.toLowerCase\(\),([a-z])=new Date;/;
  if (interpCurrentRe.test(src)) {
    const virtualEpoch = EPOCH_2000_MS + offsetMs;
    src = src.replace(
      interpCurrentRe,
      (_, a, b, c, d) =>
        `current(${a}){const ${b}=${c}.toString(${a}.CURRENTMENU).toLowerCase(),${d}=new Date(${virtualEpoch}+this.runtime.currentMSecs);`,
    );
  }

  return Buffer.from(src, "utf8");
}
