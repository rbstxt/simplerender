import assert from "node:assert/strict";
import test from "node:test";
import { belongsTo, isWanted, positionAt, soundMode, voicesOf } from "../src/sound.js";

test("every sound that played is kept, with restarts, stops and changes", () => {
  const a = {}, b = {};
  const [song, first, second, other] = voicesOf([
    { at: 1, target: 0, sound: 0, voice: a, volume: 100, pitch: 0, pan: 0 },
    { at: 2, target: 1, sound: 0, voice: b, volume: 50, pitch: 120, pan: 100 },
    { at: 3, voice: a, volume: 0, pitch: 120, pan: 0 },
    { at: 4, target: 1, sound: 0, voice: b },
    { at: 5, stop: true, target: 1, sound: 0 },
    { at: 6, target: 1, sound: 1, voice: b },
    { at: 7, stop: true },
  ]);
  assert.deepEqual([song, first, second, other].map((v) => [v.start, v.end]), [[1, 7], [2, 4], [4, 5], [6, 7]]);
  assert.deepEqual(first.states, [{ at: 2, gain: 0.5, rate: 2, pan: 1 }]);
  assert.equal(positionAt(song, 2).position, 1);
  assert.deepEqual(positionAt(song, 4), { position: 4, state: { at: 3, gain: 0, rate: 2, pan: 0 } }); // twice as fast from 3s
});

test("a song that only reaches into the range is left out", () => {
  assert.equal(belongsTo({ start: 0, end: 14.5 }, 13.1, 26.2), false); // the end of the part before
  assert.equal(belongsTo({ start: 26, end: 40 }, 13.1, 26.2), false); // the start of the part after
  assert.equal(belongsTo({ start: 13.1, end: 26.2 }, 13.1, 26.2), true);
  assert.equal(belongsTo({ start: 0, end: 180 }, 60, 70), true); // a short range within a long song
  assert.equal(belongsTo({ start: 15, end: 15.3 }, 13.1, 26.2), true); // a short effect
  assert.equal(belongsTo({ start: 0, end: 10 }, 13.1, 26.2), false);
});

test("only the chosen song plays until the range is set by hand", () => {
  assert.equal(soundMode("auto", { sound: "a" }), "song");
  assert.equal(soundMode("auto", { sound: "a", ranged: true }), "range");
  assert.equal(soundMode("song", { sound: "a", ranged: true }), "song");
  assert.equal(soundMode("song", { sound: null }), "range");
  assert.equal(soundMode("all", { sound: null }), "all");
  const behind = { start: 0, end: 23 }, tail = { start: 0, end: 5 }, before = { start: 0, end: 3 };
  assert.deepEqual(["song", "range", "all"].map((m) => isWanted(m, behind, false, 4, 21.6)), [false, true, true]);
  assert.deepEqual(["song", "range", "all"].map((m) => isWanted(m, tail, false, 4, 21.6)), [false, false, true]);
  assert.equal(isWanted("song", { start: 4, end: 21.6 }, true, 4, 21.6), true);
  assert.equal(isWanted("all", before, false, 4, 21.6), false);
});
