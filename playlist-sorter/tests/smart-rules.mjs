// The local engine follows session rules: favored artists, genres, eras and title or album words
// raise a song's score, rejected ones lower it, and malformed rules are dropped or clamped.
import assert from "node:assert/strict";
import { cleanRules, indexRules, ruleScore } from "../lib/smart-rules.ts";

const rules = cleanRules({
  artists: [{name: "Goose house", weight: 3}, {name: "TK from Ling tosite sigure", weight: -2}, {name: "", weight: 2}, {name: "Aimer", weight: 40}],
  genres: [{name: "Anime", weight: 2}, {name: "Metal", weight: -3}],
  eras: [{from: 2008, to: 2018, weight: 1}, {from: 2020, to: 2010, weight: 3}],
  words: [{name: "TV Size", weight: -2}, {name: "Acoustic", weight: 1}],
  fits: ["Anime. J-Pop. Acoustic ballad. 2010s.", 5], misfits: [], searches: ["Goose house Hikaru Nara"], extra: "ignored",
});
assert.deepEqual(rules.artists.map(item => item.weight), [3, -2, 3], "empty names are dropped and weights clamped to ±3");
assert.equal(rules.eras.length, 1, "reversed year ranges are dropped");
assert.deepEqual(rules.fits, ["Anime. J-Pop. Acoustic ballad. 2010s."]);

const index = indexRules(rules);
const score = song => ruleScore(index, {genres: [], ...song});
const fit = score({title: "Hikaru Nara (Acoustic)", artist: "Goose house", genres: ["Anime", "Music"], year: 2014});
const plain = score({title: "Some Song", artist: "Unknown", genres: ["Pop"], year: 1995});
const rejected = score({title: "unravel (TV Size)", artist: "TK from Ling tosite sigure", genres: ["Metal"], year: 2014});
assert.ok(fit > 1.5, "a song matching the artist, genre, era and a word scores high");
assert.equal(plain, 0, "a song the rules don't mention is neutral");
assert.ok(rejected < -1.5, "a rejected artist, genre and version scores low");
assert.ok(score({title: "Song", artist: "goose HOUSE", year: 2030}) > 1, "artist names match regardless of case");
assert.ok(score({title: "Acoustics", artist: "x"}) === 0, "words match whole words only");
assert.ok(Math.abs(score({title: "A Acoustic", artist: "Goose house", genres: ["Anime", "Anime", "Anime"], year: 2010})) <= 2, "scores stay within ±2");
assert.equal(ruleScore(undefined, {title: "x", artist: "y", genres: []}), 0, "no rules, no effect");
console.log("Smart rules test passed");
