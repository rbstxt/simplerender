import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_DAYS2000_OFFSET, projectTime } from "../src/clock.js";

test("no frame falls on a round time, however late the timer was reset", () => {
  // Engines add the time to a date, which leaves about 0.0002 ms of precision.
  const clock = (frame, fps) => 946684800000 + DEFAULT_DAYS2000_OFFSET * 86400000 + projectTime(frame * 1000 / fps);
  for (const fps of [30, 60, 120]) {
    for (const reset of [0, 1, 188, 1000]) {
      assert.equal(clock(reset, fps) - clock(reset, fps), 0);
      for (let frame = fps / 10; frame < 90 * fps; frame += fps / 10) {
        const timer = (clock(reset + frame, fps) - clock(reset, fps)) / 1000;
        const late = timer - frame / fps;
        assert.ok(late > 0 && late < 0.001, `${frame / fps} s: ${late}`);
      }
    }
  }
});
