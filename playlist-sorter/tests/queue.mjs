// Queue order: added songs plus Up next, which the listener can move anywhere.
import assert from "node:assert/strict";
import { addToTop, arrange, headOf, moveSong, removeSong, upNextIndex } from "../lib/queue.ts";

const key = song => song.id;
const song = id => ({id, type:"songs", attributes:{name:id, artistName:"x"}});
const names = queue => headOf(queue).map(key);
const [a, b, c, auto, asked] = ["a", "b", "c", "auto", "asked"].map(song);

// Defaults: a request plays first, the automatic pick last.
assert.deepEqual(names({manual:[a, b], upNext:{song:auto, basis:""}}), ["a", "b", "auto"]);
assert.deepEqual(names({manual:[a, b], upNext:{song:asked, request:"piano", basis:""}}), ["asked", "a", "b"]);
assert.equal(upNextIndex({manual:[a]}), -1);

// Moving any song, including the automatic pick, keeps the order the listener chose.
let queue = {manual:[a, b], upNext:{song:auto, basis:""}};
queue = moveSong(queue, "auto", 0, key);
assert.deepEqual(names(queue), ["auto", "a", "b"]);
queue = moveSong(queue, "b", 1, key);
assert.deepEqual(names(queue), ["auto", "b", "a"]);
queue = moveSong(queue, "auto", 99, key);
assert.deepEqual(names(queue), ["b", "a", "auto"], "moves past the end land last");
assert.equal(moveSong(queue, "missing", 0, key), queue);

// Adding goes to the top; removing keeps the rest in place.
assert.deepEqual(names(addToTop(moveSong(queue, "auto", 1, key), c, key)), ["c", "b", "auto", "a"]);
assert.deepEqual(names(addToTop({manual:[a], upNext:{song:asked, request:"piano", basis:""}}, c, key)), ["asked", "c", "a"],
  "an unmoved request stays ahead of added songs");
assert.deepEqual(names(removeSong(moveSong(queue, "auto", 1, key), "b", key)), ["auto", "a"]);

// Playing the top song, or songs consumed in the background, keeps the order of the rest.
const played = arrange(queue, headOf(queue).slice(1), key);
assert.deepEqual(names(played), ["a", "auto"]);
assert.equal(arrange(queue, [a, b], key).upNext, undefined, "Up next drops out once it has played");
console.log("Queue test passed");
