// Variety limits: the sliders cap how often one artist or genre plays, the direction's own words
// lift those caps, and when a pool can't meet a cap the least-heard items are kept.
import assert from "node:assert/strict";
import { artistCap, dueShare, genreCap, varietyFocus, varietyOverrides, withinCap } from "../lib/variety.ts";
import { energyRanks, genreLevel } from "../lib/energy.ts";
import { cleanRules } from "../lib/smart-rules.ts";

assert.deepEqual([0, 0.25, 0.5, 0.75, 1].map(artistCap), [Infinity, 6, 3, 2, 1], "artist caps per 12 songs");
assert.deepEqual([0, 0.5, 0.75, 1].map(genreCap), [Infinity, 6, 4, 3], "genre caps are looser");

const song = (artist, genre) => ({attributes: {name: artist + " song", artistName: artist, genreNames: [genre]}});
const recent = ["a", "a", "a", "b"];
const items = ["a", "b", "c"];
assert.deepEqual(withinCap(items, item => item, recent, 3), {items: ["b", "c"], relaxed: false}, "an artist at its cap is held back");
assert.deepEqual(withinCap(items, item => item, recent, Infinity).items, items, "no cap at 0");
assert.deepEqual(withinCap(["a", "b"], item => item, ["a", "a", "b"], 1), {items: ["b"], relaxed: true},
  "when every artist is over the cap, the least-heard one is kept");
assert.deepEqual(withinCap(["x", undefined], item => item, ["x"], 1).items, [undefined], "items without a key are never limited");

const pool = [song("Radiohead", "Alternative"), song("Goose house", "J-Pop"), song("Aimer", "Anime")];
const plain = varietyFocus("warm music for a rainy evening", pool);
assert.equal(plain.onlyArtists.size + plain.genres.size, 0, "a mood direction lifts no limits");
assert.equal(plain.artistRepeats, false);
assert.deepEqual([...varietyFocus("only play songs by Radiohead", pool).onlyArtists], ["radiohead"], "local phrase matching finds one-artist directions");
assert.deepEqual([...varietyFocus("J-Pop ballads for the train", pool).genres], ["j pop"], "a named genre is the direction's");
assert.equal(varietyFocus("allow the same artist back to back", pool).artistRepeats, true);
const smart = varietyFocus("just Radiohead and Aimer please", pool, {onlyArtists: ["Radiohead", "Aimer"], artistRepeats: false, genres: ["Anime"]});
assert.deepEqual([...smart.onlyArtists].sort(), ["aimer", "radiohead"], "Claude's reading of the direction counts");
assert.deepEqual([...smart.genres], ["anime"]);
const notes = varietyOverrides(smart, genre => genre === "anime" ? "Anime" : genre);
assert.deepEqual(notes, ["Artist Variability is paused: your direction asks for specific artists.",
  "Genre Variability doesn’t limit Anime: your direction asks for it."]);
assert.deepEqual(varietyOverrides(plain, genre => genre), [], "nothing to say when the sliders apply");

// Only-genre directions limit the session to those genres, read locally or from Claude.
const mixed = [...pool, song("Survive Said The Prophet", "J-Rock"), song("Olivia Rodrigo", "Pop")];
const anime = varietyFocus("bittersweet and angsty anime type songs, like the intro to banana fish. Only anime or japanese songs.", mixed);
assert.deepEqual([...anime.onlyGenres].sort(), ["anime", "j pop", "j rock"], "\"only anime or Japanese songs\" names Japanese genres, not Pop");
assert.ok(anime.genres.has("anime"), "limited genres aren't held back by the genre limit");
assert.deepEqual([...varietyFocus("nothing but J-Pop.", mixed).onlyGenres], ["j pop"]);
assert.equal(varietyFocus("sad anime songs", mixed).onlyGenres.size, 0, "a genre named without only is a preference");
assert.equal(varietyFocus("only sad songs", mixed).onlyGenres.size, 0, "only before a mood names no genre");
assert.deepEqual([...varietyFocus("sad songs", mixed, {onlyArtists: [], artistRepeats: false, genres: [], onlyGenres: ["Anime"]}).onlyGenres], ["anime"]);
assert.deepEqual(varietyOverrides(anime, genre => genre), ["Only anime, j pop, j rock songs play: your direction asks for them."]);

// Focus from Claude is cleaned like the rest of the rules, and missing focus means no overrides.
const cleaned = cleanRules({focus: {onlyArtists: ["Radiohead", "Radiohead", "", 4], artistRepeats: "yes", genres: ["Anime"]}});
assert.deepEqual(cleaned.focus, {onlyArtists: ["Radiohead"], artistRepeats: false, genres: ["Anime"], onlyGenres: []});
assert.deepEqual(cleanRules({}).focus, {onlyArtists: [], artistRepeats: false, genres: [], onlyGenres: []});
assert.deepEqual(cleanRules({focus: {onlyGenres: ["Anime", "J-Pop", "Anime"]}}).focus.onlyGenres, ["Anime", "J-Pop"]);

// Outside and replay shares are spread evenly rather than by chance.
const run = (target, picks = 20) => { const flags = []; for (let i = 0; i < picks; i++) flags.push(dueShare(target, flags)); return flags; };
assert.deepEqual(run(0, 5), [false, false, false, false, false]);
assert.deepEqual(run(1, 5), [true, true, true, true, true]);
assert.deepEqual(run(0.5, 6), [false, true, false, true, false, true], "0.5 alternates");
for (const target of [0.2, 0.3, 0.5, 0.7]) {
  const flags = run(target, 40);
  for (let start = 0; start + 10 <= flags.length; start++) {
    const share = flags.slice(start, start + 10).filter(Boolean).length / 10;
    assert.ok(Math.abs(share - target) <= 0.1 + 1e-9, `share ${share} stays near ${target} in every 10 picks`);
  }
}

// Energy: Claude's estimate counts most, then the text and the genres; the result is a rank from 0 to 1.
assert.ok(genreLevel(["Metal"]) > genreLevel(["Pop"]) && genreLevel(["Pop"]) > genreLevel(["Classical"]));
assert.equal(genreLevel(["Music"]), 0.5, "unknown genres are neutral");
const ranks = energyRanks([{text:-0.1, genres:["Classical"]}, {text:0, genres:["Pop"]}, {text:0.1, genres:["Metal"]}]);
assert.deepEqual(ranks, [0, 0.5, 1]);
assert.deepEqual(energyRanks([{text:0.1, genres:["Metal"], known:0.1}, {text:-0.1, genres:["Classical"], known:0.9}]), [0, 1],
  "Claude's estimates outweigh text and genre");
assert.deepEqual(energyRanks([{text:0, genres:[]}, {text:0, genres:[]}]), [0.5, 0.5], "ties share a rank");
console.log("Variety test passed");
