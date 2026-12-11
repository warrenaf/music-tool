// Shuffle starred: random order, every starred song once before repeats, never the same song twice in a row.
import assert from "node:assert/strict";
import { shufflePick } from "../lib/shuffle.ts";

const key = song => song.toLowerCase();
const songs = ["A", "B", "C", "D"];
assert.equal(shufflePick([], [], key), undefined, "nothing starred, nothing to play");

// A full cycle plays each song exactly once.
const played = [];
for (let i = 0; i < songs.length; i++) played.push({song: shufflePick(songs, played, key)});
assert.deepEqual(played.map(item => item.song).sort(), songs, "each starred song plays once per cycle");

// The next cycle starts over, but never with the song that just played.
for (let run = 0; run < 50; run++) {
  const next = shufflePick(songs, played, key);
  assert.notEqual(next, played.at(-1).song, "a song never follows itself");
}

// Songs played before shuffling (or another copy of the same recording) count as played.
assert.equal(shufflePick(["A", "B"], [{song: "a"}], key), "B");
// Songs that aren't starred don't count, and duplicates in the starred list don't double a song's chances.
assert.equal(shufflePick(["A", "A", "B"], [{song: "Z"}, {song: "B"}], key), "A");
// With one starred song, it repeats.
assert.equal(shufflePick(["A"], [{song: "A"}], key), "A");
// The order is random.
assert.equal(shufflePick(songs, [], key, () => 0), "A");
assert.equal(shufflePick(songs, [], key, () => 0.99), "D");
console.log("Shuffle test passed");
