import test from "node:test";
import assert from "node:assert/strict";
import { pickMainIntro, soundKind } from "../src/intro.js";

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

test("an intro of several styles is taken from its first part", () => {
  const styles = [play("Engine", 17, 5.61, "Part1"), play("Sprite1", 5750, 2.72, "Part2 (3)"), play("Intro", 8500, 2.67, "Part3 (1)"), play("Part1", 11283, 5.48, "Part4")];
  const p = plan(styles);
  assert.deepEqual([p.startSec, p.songs.length, +p.durationSec.toFixed(3)], [0.017, 4, 16.746]);
  assert.equal(soundKind(p, "Sprite1", "Part2 (3)"), "song");
  // The first part repeats when the project loops: the scout stops there.
  const looped = plan([...styles, play("Engine", 17000, 5.61, "Part1")]);
  assert.deepEqual([looped.startSec, looped.songs.length], [0.017, 4]);
});

test("the host's own intro is not a style of the main one", () => {
  for (const own of ["My Intro by @a", "Intro by @a"]) {
    const p = plan([play(own, 3000, 14, "Uprise"), play("Intro - b", 17000, 7.5, "Escape")]);
    assert.deepEqual([p.startSec, p.songs.length], [17, 1]);
    const parts = plan([play(own, 3000, 14, "Uprise"), play("a", 17000, 4, "[Part1] Feel"), play("b", 21000, 4, "[Part2] Feel")]);
    assert.deepEqual([parts.startSec, parts.songs.length], [17, 2]);
  }
});

test("a track of effects beside the song is not a part", () => {
  const p = plan([play("Intro", 1000, 8.84, "Song"), play("Intro", 1000, 8.77, "Slice SFX"), play("Intro", 11380, 8.84, "Song")]);
  assert.deepEqual([p.startSec, p.sound, p.durationSec], [1, "Song", 8.84]);
  assert.equal(soundKind(p, "Intro", "Slice SFX"), "own");
});

test("a song without a name is still the song", () => {
  const p = plan([play("Intro", 0, 23.5, "")]);
  assert.equal(p.sound, "");
  assert.equal(p.durationSec, 23.5);
});
