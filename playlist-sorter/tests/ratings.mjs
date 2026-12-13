// A song keeps one rating however often it plays: the latest play holds the newest rating and note.
import assert from "node:assert/strict";
import { oneRatingEach } from "../lib/ratings.ts";

const key = song => song.toLowerCase();

// Nothing to move: the same array comes back.
const plain = [{song:"A", rating:8}, {song:"B"}];
assert.equal(oneRatingEach(plain, key), plain, "unchanged history is returned as is");

// A replay rated again replaces the old rating instead of adding a second one.
const replayed = oneRatingEach([{song:"A", rating:8, note:"great"}, {song:"B"}, {song:"a", rating:3}], key);
assert.deepEqual(replayed, [{song:"A"}, {song:"B"}, {song:"a", rating:3, note:"great"}],
  "one rating per song, on the latest play, keeping the note");
assert.equal(replayed.filter(item => item.rating !== undefined).length, 1, "no duplicate ratings");

// A replay not rated yet carries the earlier rating forward.
assert.deepEqual(oneRatingEach([{song:"A", rating:7, listen:"completed"}, {song:"A"}], key),
  [{song:"A", listen:"completed"}, {song:"A", rating:7}], "the latest play holds the rating");

// Older sessions that copied the rating onto every play end up with one.
assert.deepEqual(oneRatingEach([{song:"A", rating:6}, {song:"A", rating:6}, {song:"A", rating:6}], key),
  [{song:"A"}, {song:"A"}, {song:"A", rating:6}], "duplicates collapse");

// An emptied note clears the earlier one.
assert.ok(oneRatingEach([{song:"A", note:"old"}, {song:"A", note:""}], key).every(item => !item.note),
  "a cleared note stays cleared");

console.log("Ratings test passed");
