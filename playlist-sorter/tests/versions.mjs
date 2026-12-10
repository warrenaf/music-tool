// Versions of one song (remixes, live, TV size, covers) are recognized and come back only now and then.
import assert from "node:assert/strict";
import { baseTitle, isVersion, sameSong, versionGap, versionGate, versionSpacing } from "../lib/versions.ts";

const song = (name, artistName = "TK from Ling tosite sigure") => ({attributes: {name, artistName}});

assert.equal(baseTitle("unravel (Acoustic Version)"), "unravel");
assert.equal(baseTitle("Unravel - TV Size"), "unravel");
assert.equal(baseTitle("Blinding Lights [Chromatics Remix]"), "blinding lights");
assert.equal(baseTitle("(Intro)"), "intro", "a title that is all details keeps them");
assert.ok(isVersion("Yesterday - Remastered 2009"));
assert.ok(isVersion("Shape of You (Acoustic)"));
assert.ok(isVersion("Levitating (feat. DaBaby) [Remix]"));
assert.ok(isVersion("Kataomoi (Sped Up)"));
assert.ok(!isVersion("Stay (feat. Justin Bieber)"), "a featured artist is the same recording's credit");
assert.ok(!isVersion("Midnight City"));

assert.ok(sameSong(song("unravel"), song("unravel (Acoustic Version)")));
assert.ok(sameSong(song("unravel"), song("Unravel", "TK from Ling tosite sigure & Aimer")), "a shared artist");
assert.ok(sameSong(song("Blinding Lights"), song("Blinding Lights (Chromatics Remix)", "Chromatics")), "a remix by someone else");
assert.ok(!sameSong(song("Home", "Edward Sharpe"), song("Home", "Michael Bublé")), "the same title by unrelated artists");
assert.ok(!sameSong(song("unravel"), song("Katharsis")));

let made = 0;
const filler = count => Array.from({length: count}, () => song("Filler " + ++made, "Artist " + made));
// Right after a song plays, its other versions wait.
let blocked = versionGate([song("unravel"), ...filler(5)]);
assert.ok(blocked(song("unravel (TV Size)")));
assert.ok(!blocked(song("Katharsis")), "other songs by the artist are unaffected");
assert.ok(!blocked(song("Home", "Michael Bublé")));
// Long enough later, one other version may play.
blocked = versionGate([song("unravel"), ...filler(versionGap)]);
assert.ok(!blocked(song("unravel (TV Size)")));
// But not a third version of the same song.
blocked = versionGate([song("unravel"), ...filler(versionGap), song("unravel (TV Size)"), ...filler(versionGap)]);
assert.ok(blocked(song("unravel (Live)")));
// And only one version of any earlier song within a few picks.
blocked = versionGate([song("unravel"), song("Kataomoi", "Aimer"), ...filler(versionGap), song("unravel (TV Size)"), ...filler(2)]);
assert.ok(blocked(song("Kataomoi (Acoustic)", "Aimer")));
blocked = versionGate([song("unravel"), song("Kataomoi", "Aimer"), ...filler(versionGap), song("unravel (TV Size)"), ...filler(versionSpacing)]);
assert.ok(!blocked(song("Kataomoi (Acoustic)", "Aimer")));
console.log("Versions test passed");
