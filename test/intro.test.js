import test from "node:test";
import assert from "node:assert/strict";
import { pickMainIntro } from "../src/intro.js";

const play = (sprite, tMs, durSec, sound = "Music") => ({ sprite, tMs, durSec, sound });
const plan = (events, opts = {}) => pickMainIntro({ events, simulatedSec: 55 }, { soundAssets: new Map() }, opts);

test("ExcelDZN pre-roll and loop", () => {
  const p = plan([play("Alpha", 0, 15.29), play("Intro", 17017, 19.656), play("Intro", 38050, 19.656)]);
  assert.equal(p.startSec, 17.017);
  assert.equal(p.durationSec, 19.656);
});

test("repeating thumbnail does not outrank one full intro", () => {
  for (const sprite of ["TN2", "サムネ", "Alpha"]) {
    const p = plan([play(sprite, 0, 4), play(sprite, 4000, 4), play("Engine", 8000, 20)]);
    assert.equal(p.sprite, "Engine");
  }
});

test("loop ends at next playback, short sync cues ignored", () => {
  const p = plan([play("Engine", 0, 13.84), play("Record", 14000, 0.22, "sync"),
    play("Record", 14320, 16.99), play("Record", 28640, 16.99)]);
  assert.equal(p.startSec, 14.32);
  assert.equal(p.durationSec, 14.32);
});

test("single Alpha remains usable and explicit bounds win", () => {
  const p = plan([play("Alpha", 0, 12)], { startSec: 2, durationSec: 5 });
  assert.equal(p.audioOffsetSec, -2);
  assert.equal(p.durationSec, 5);
});

test("repeated short lead-in is excluded from the end of the first loop", () => {
  const events = [play("Engine", 0, 13.84), play("Record", 13867, 0.22, "sync"),
    play("Record", 14233, 16.99), play("Record", 27267, 0.22, "sync"), play("Record", 27633, 16.99)];
  assert.equal(plan(events).durationSec, 13.034);
  events[3].sound = "unrelated";
  assert.equal(plan(events).durationSec, 13.4);
});
