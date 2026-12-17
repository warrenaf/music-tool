import { embedTexts } from "./embeddings";
import { energyRanks, fastAnchors, slowAnchors } from "./energy";
import type { MusicAccess } from "./music";
import { defaultSettings, type RecommendationSettings } from "./recommendation-settings";
import type { Song } from "./music";
import { artistCap, genreCap, mixVibes, normalize, repeatRules, songGenres, varietyFocus, varietyWindow, withinCap } from "./variety";
import { recordingKey, searchCatalogSongs, searchStyleSongs, songKey } from "./pool";
import { versionGate } from "./versions";
import { usingDownloads } from "./downloads";
import { cachedPlan, smartPlan, smartReady, smartUpdate } from "./smart";
import { indexRules, ruleScore, type SessionRules, type SmartPlan } from "./smart-rules";

export type Feedback = { song: Song; rating?: number; note?: string; queued?: boolean; vibe?: string; listen?: "completed" | "skipped" };

/** What Claude has taught the local engine about the session's direction. Saved with the session. */
export type SmartMemory = {
  /** The direction these rules and ratings belong to. A new direction starts over. */
  direction: string;
  rules: SessionRules;
  /** Claude's 0–10 fit ratings, by recording. */
  ratings: Record<string, number>;
  /** Claude's 0–10 energy estimates (slow and calm to fast and intense), by recording. */
  energy?: Record<string, number>;
  /** The listener's explicit feedback when Claude last saw it (see tasteMark). */
  mark: string;
  /** Rule searches already run, so the backlog moves on. */
  used: string[];
};
/** The song chosen to play next, shown to the listener before it plays. */
/** position: where it plays among the listener's added songs, once the listener has moved songs around (see lib/queue). */
export type UpNext = {song: Song; vibe?: string; request?: string; basis: string; position?: number};

/**
 * The listener's explicit feedback: ratings, notes, skips and stars. Songs played to the end
 * aren't included, so letting a session play never by itself calls for new rules.
 */
export function tasteMark(history: Feedback[], starred: ReadonlySet<string>) {
  return history.flatMap(item => {
    const key = recordingKey(item.song);
    const star = starred.has(key);
    return item.rating !== undefined || item.note || item.listen === "skipped" || star
      ? [[key, item.rating ?? "", item.note ?? "", item.listen === "skipped" ? "s" : "", star ? "*" : ""].join("\t")] : [];
  }).join("\n");
}

/** The session so far, as Claude reads it. */
function historyLines(history: Feedback[], starred: ReadonlySet<string>) {
  return history.slice(-20).map(item => {
    const details = [item.rating !== undefined ? "rated " + item.rating + "/10" : "",
      item.note ? "note: " + item.note.slice(0, 200) : "", item.listen ?? "", item.queued ? "chosen by the listener" : "",
      starred.has(recordingKey(item.song)) ? "starred" : ""].filter(Boolean);
    return item.song.attributes.name + " – " + item.song.attributes.artistName + (details.length ? " | " + details.join(", ") : "");
  });
}

/** The most staple songs a session can have. */
export const stapleLimit = 5;
const stapleLine = (song: Song) => (song.attributes.name + " – " + song.attributes.artistName).slice(0, 90);
/**
 * The direction as Claude reads it: the listener's words, then the staple songs the session is
 * built around. Without staples it's the direction itself, so existing plans and caches still match.
 */
export function stapleDirection(direction: string, staples: Song[] = []) {
  if (!staples.length) return direction;
  const tail = "Staple songs to build the vibe around: " + staples.slice(0, stapleLimit).map(stapleLine).join("; ") + ".";
  return (direction.slice(0, 1000 - tail.length - 2).trim() + "\n\n" + tail).trim();
}

export function skipFeedback(playhead: number, duration: number): Feedback["listen"] {
  const remaining = duration - playhead;
  return playhead > 0 && remaining >= 0 && remaining <= 30 ? undefined : "skipped";
}

const weight = (item: Feedback) => (item.rating === undefined ? 0 : (item.rating - 5.5) / 2.25)
  + (item.queued ? 4 : 0)
  + (item.listen === "completed" ? 1 : item.listen === "skipped" && item.rating === undefined ? -1 : 0);
function describe(song: Song) {
  const { name, artistName, albumName, genreNames, releaseDate, composerName } = song.attributes;
  const year = releaseDate?.match(/^\d{4}/)?.[0];
  const era = year ? year + ", " + year.slice(0, 3) + "0s" : "";
  return [name, artistName, albumName, ...(genreNames ?? []), era, composerName].filter(Boolean).join(". ").slice(0, 800);
}
const similarity = (a: number[], b: number[]) => a.reduce((sum, value, i) => sum + value * b[i], 0);

function searchPhrase(instructions: string) {
  return instructions.trim().replace(/^(?:please\s+)?(?:play|find|queue|put on)\s+/i, "").replace(/\s+by\s+/i, " ");
}

/**
 * Splits a next-song request into a specific song ("Zombie by The Cranberries") or a style
 * ("something hyperpop", "a chill song", "something by Charli XCX"). Style requests are matched
 * against music, not song titles.
 */
export function parseRequest(text: string) {
  let term = text.trim().replace(/[.!?]+$/, "")
    .replace(/^(?:(?:can|could|would) you\s+|please\s+)+/i, "")
    .replace(/^(?:play|find|queue|put on|give me|let'?s hear|i(?:'d like| want)(?: to (?:hear|listen to))?)\s+/i, "")
    .replace(/^me\s+/i, "").trim();
  if (/^(?:something|anything|whatever|music|songs?)$/i.test(term)) return {term:"music", style:true};
  const quoted = term.match(/^["“'‘](.+)["”'’]$/);
  if (quoted) return {term:quoted[1].trim(), style:false};
  let style = false;
  const strip = (pattern: RegExp) => {
    const next = term.replace(pattern, "").trim();
    if (next && next !== term) { term = next; style = true; }
  };
  strip(/^(?:(?:something|anything|some|any|another|more|other)\s+)+/i);
  strip(/\s+(?:songs?|tracks?|tunes?|music|stuff|vibes?|bangers?|jams?)$/i);
  if (style) term = term.replace(/^an?\s+/i, "").trim() || term;
  strip(/^(?:(?:songs?|tracks?|tunes?|music)\s+)?(?:by|from)\s+/i);
  strip(/^(?:like|similar to|that sounds like)\s+/i);
  return {term, style};
}

export async function catalogPool(direction: string, access: MusicAccess | null, signal: AbortSignal, plan?: SmartPlan, staples: Song[] = []) {
  const [positive] = direction.split(/\b(?:but avoid|avoid|without|exclude|no)\s+/i);
  const examples = [...positive.matchAll(/\(([^()]+)\)|"([^"]+)"/g)]
    .flatMap(([, list, title]) => title ? [title] : list.split(/[,;]/));
  const request = positive.replace(/\([^()]*\)/g, " ").trim()
    .replace(/^(?:i(?:'d like| want)(?: to (?:hear|listen to))?|play|find|give me)\s+/i, "")
    .replace(/^(?:(?:some|something|a mix of|a blend of)\s+)+/i, "");
  const style = request.split(/\s+(?:for|while|when)\s+/i)[0];
  const phrases = [style, ...examples, ...style.split(/[,;]|\s+(?:and|or)\s+/i), request];
  const unique = new Map<string, string>();
  for (const phrase of phrases) {
    const term = searchPhrase(phrase.trim().replace(/^(?:(?:only|just)\s+)?(?:songs|tracks|music)\s+by\s+/i, ""))
      .replace(/\s+/g, " ").trim().slice(0, 100);
    const key = normalize(term);
    if (key) unique.set(key, term);
  }
  // Staple songs' artists come first, so a session without sources starts around them.
  const stapleTerms = [...new Set(staples.map(song => song.attributes.artistName))].slice(0, 3);
  const terms = [...new Set([...stapleTerms, ...unique.values()])].slice(0, 6 + stapleTerms.length);
  // Smart mode searches for the artists and songs Claude suggests, plus Apple's mood playlists.
  // The direction's own words still run, so a plan can only add songs.
  if (!plan || usingDownloads()) return searchCatalogSongs(terms.length ? terms : ["music"], access, signal);
  const [songs, ...playlists] = await Promise.all([
    searchCatalogSongs([...plan.rules.searches.slice(0, 8), ...terms.slice(0, 2 + stapleTerms.length)], access, signal),
    ...plan.playlists.slice(0, 2).map(term => searchStyleSongs(term, access, signal).catch(error => {
      if (signal.aborted) throw error;
      return [] as Song[];
    }))
  ]);
  return [...new Map([...songs, ...playlists.flat()].map(song => [songKey(song), song])).values()];
}

export async function picks(songs: Song[], seen: Set<string>, prompt: string, history: Feedback[], signal: AbortSignal, settings = defaultSettings, starred: ReadonlySet<string> = new Set(), referencePool = songs, oneOff = false, memory?: Pick<SmartMemory, "rules" | "ratings" | "energy">, limit = 3, staples: Song[] = []) {
  const {energy, artistVariability, genreVariability} = settings;
  const recent = history.slice(-16);
  const anchors = [...new Map([...referencePool, ...history.map(item => item.song)].map(song =>
    [recordingKey(song), song])).entries()].filter(([key]) => starred.has(key)).slice(-8).map(([, song]) => song);
  // Staple songs anchor every pick more strongly than starred songs. A one-off request ignores them.
  const staplesUsed = oneOff ? [] : staples.slice(0, stapleLimit);
  const stapleArtists = new Set(staplesUsed.map(song => normalize(song.attributes.artistName)));
  const stapleGenres = new Set(staplesUsed.flatMap(songGenres));
  const [positive, ...avoid] = prompt.split(/\b(?:but avoid|avoid|without|exclude|no)\s+/i);
  const vibes = mixVibes(positive, referencePool);
  const rules = repeatRules(prompt);
  const last = recent.at(-1)?.song;
  const lastArtist = last ? normalize(last.attributes.artistName) : "";
  const lastGenre = last && songGenres(last)[0];
  const artistHistory = new Map<string, number>();
  const genreHistory = new Map<string, number>();
  history.forEach(({song}, index) => {
    artistHistory.set(normalize(song.attributes.artistName), index);
    const genre = songGenres(song)[0];
    if (genre) genreHistory.set(genre, index);
  });
  function repeatPressure(lastPlayed?: number) {
    if (lastPlayed === undefined) return 0;
    return 0.5 + 0.5 / (history.length - lastPlayed);
  }

  const words = normalize(positive).split(" ").filter(word => word.length > 3);
  // Session rules and Claude's ratings, when there are any, steer every pick. They cost nothing
  // to follow, so they apply offline and after the daily allowance is used up.
  const sessionRules = memory?.rules;
  const ruleIndex = indexRules(sessionRules);
  const ratings = memory?.ratings ?? {};
  const requestedTrack = oneOff ? normalize(searchPhrase(positive)) : "";
  const playedRecordings = new Set(history.map(item => recordingKey(item.song)));
  let candidates = songs.filter(song => !seen.has(songKey(song)) && !playedRecordings.has(recordingKey(song))).map(song => {
    const artist = normalize(song.attributes.artistName);
    const genres = songGenres(song);
    const text = normalize(describe(song));
    const lexical = words.reduce((n, word) => n + Number(text.includes(word)), 0);
    const name = normalize(song.attributes.name);
    const exact = requestedTrack === name || requestedTrack === name + " " + artist;
    const affinities = vibes.map(vibe => (vibe.artists.has(artist) ? 2 : 0)
      + (genres.some(genre => vibe.genres.has(genre)) ? 1 : 0));
    const genre = genres[0];
    const year = Number(song.attributes.releaseDate?.slice(0, 4)) || undefined;
    const ruled = ruleScore(ruleIndex, {artist:song.attributes.artistName, genres:song.attributes.genreNames ?? [], year,
      title:song.attributes.name, album:song.attributes.albumName});
    const rating = ratings[recordingKey(song)];
    // A rating replaces the rules' guess for that song: Claude judged the recording itself.
    const guided = rating === undefined ? ruled : (rating - 5) * 0.45 + ruled * 0.3;
    const kinship = (stapleArtists.has(artist) ? 2 : 0) + genres.filter(item => stapleGenres.has(item)).length * 0.5;
    return {song, artist, genre, affinities, lexical, exact, guided, kinship, sample:Math.random(),
      artistRepeat:repeatPressure(artistHistory.get(artist)),
      genreRepeat:genre ? repeatPressure(genreHistory.get(genre)) : 0};
  });
  if (!candidates.length) return [];
  // Other versions of songs already played (remixes, live takes, TV sizes, covers) come back only
  // now and then; see lib/versions. A song asked for by name is exempt, and when nothing else is
  // left the limit gives way.
  const versionBlocked = versionGate(history.map(item => item.song));
  const freshSongs = candidates.filter(item => item.exact || !versionBlocked(item.song));
  if (freshSongs.length) candidates = freshSongs;
  // Limits come before scoring: first what the direction says, then the variety settings. Scores
  // (similarity, ratings, Claude's rules) only rank songs inside the limits, so they can't override them.
  const focus = varietyFocus(prompt, referencePool, sessionRules?.focus);
  // Only-artist directions apply when the session has songs by those artists at all.
  const requestedArtist = referencePool.some(song => focus.onlyArtists.has(normalize(song.attributes.artistName)));
  if (requestedArtist) candidates = candidates.filter(item => focus.onlyArtists.has(item.artist));
  // Only-genre directions ("only anime or Japanese songs") keep to songs in those genres. Apple's
  // genres miss some fits (a Japanese band filed under Rock), so a song also passes when Claude
  // favored its artist or rated it as fitting. Like only-artist, this applies when the session
  // has songs in those genres at all.
  const requestedGenre = !requestedArtist && focus.onlyGenres.size > 0
    && referencePool.some(song => songGenres(song).some(genre => focus.onlyGenres.has(genre)));
  if (requestedGenre) candidates = candidates.filter(item => item.exact || songGenres(item.song).some(genre => focus.onlyGenres.has(genre))
    || (ruleIndex?.artists.get(item.artist) ?? 0) > 0 || (ratings[recordingKey(item.song)] ?? 0) >= 6);
  const allowArtistRepeat = requestedArtist || focus.artistRepeats || oneOff;
  const recentPlays = history.slice(-(varietyWindow - 1));
  let relaxed = false;
  if (!allowArtistRepeat) {
    const limited = withinCap(candidates, item => item.artist, recentPlays.map(item => normalize(item.song.attributes.artistName)),
      artistCap(artistVariability));
    candidates = limited.items;
    relaxed = limited.relaxed;
  }
  if (!oneOff) {
    // Genres the direction asks for aren't limited.
    candidates = withinCap(candidates, item => item.genre && !focus.genres.has(item.genre) ? item.genre : undefined,
      recentPlays.map(item => songGenres(item.song)[0]).filter((genre): genre is string => !!genre && !focus.genres.has(genre)), genreCap(genreVariability)).items;
  }
  if (!candidates.length) return [];
  const artistVariation = allowArtistRepeat ? 0 : artistVariability;
  const genreVariation = oneOff ? 0 : genreVariability;
  if (!allowArtistRepeat && rules.avoidArtist) {
    const newArtists = candidates.filter(item => item.artist !== lastArtist);
    if (newArtists.length) candidates = newArtists;
  }
  if (!oneOff && lastGenre && rules.genre) {
    const newGenres = candidates.filter(item => item.genre && item.genre !== lastGenre);
    if (newGenres.length) candidates = newGenres;
  }

  // At maximum variability, favor unused artists and genres before ranking songs.
  // When the pool has cycled through them, the oldest plays have the lowest pressure.
  if (artistVariation === 1 || genreVariation === 1) {
    const pressure = (item: typeof candidates[number]) =>
      Number(artistVariation === 1) * item.artistRepeat + Number(genreVariation === 1) * item.genreRepeat;
    const minimum = candidates.reduce((lowest, item) => Math.min(lowest, pressure(item)), Infinity);
    candidates = candidates.filter(item => pressure(item) === minimum);
  }

  const diversityWeight = (value: number) => 1.8 * value ** 2 - 0.45 * (1 - value) ** 2;
  const artistWeight = allowArtistRepeat ? 0 : diversityWeight(artistVariation);
  const genreWeight = oneOff ? 0 : diversityWeight(genreVariation);
  const varietyPenalty = (item: typeof candidates[number]) =>
    artistWeight * item.artistRepeat + genreWeight * item.genreRepeat;

  const instructions = [positive.trim() || "music", ...(avoid.length ? [avoid.join(" ").trim() || "music"] : [])];
  const notes = recent.flatMap((item, index) => item.note ? [{text:item.note, item, index}] : []).slice(-6);
  const directionTexts = [...instructions, ...vibes.map(vibe => vibe.text)];
  // The rules' descriptions of songs that fit and don't fit are embedded like the direction.
  const fits = sessionRules?.fits ?? [], misfits = sessionRules?.misfits ?? [];
  const planTexts = [...fits, ...misfits];
  const contextTexts = [...directionTexts, ...recent.map(item => describe(item.song)), ...notes.map(note => note.text),
    ...anchors.map(describe), ...planTexts, ...staplesUsed.map(describe)];
  const budget = 80 - contextTexts.length;
  const shortlist = new Set<typeof candidates[number]>();
  const artistLimit = new Map<string, number>();
  const lexicalScore = (item: typeof candidates[number]) =>
    Number(item.exact) * 5 + item.lexical * 0.18 + item.guided * 0.6 + item.sample * 0.35 - varietyPenalty(item);
  function take(ordered: typeof candidates, count: number, cap: number) {
    let added = 0;
    for (const item of ordered) {
      if (added >= count || shortlist.size >= budget) break;
      const artistCount = artistLimit.get(item.artist) ?? 0;
      if (shortlist.has(item) || artistCount >= cap) continue;
      shortlist.add(item);
      artistLimit.set(item.artist, artistCount + 1);
      added++;
    }
  }
  const shortlistCap = Math.round(3 + (1 - artistVariation) * 5);
  const perVibe = Math.floor(budget / (vibes.length + 2));
  // Songs that share an artist or genre with a staple song get room on the shortlist.
  if (staplesUsed.length) take([...candidates].filter(item => item.kinship > 0)
    .sort((a,b) => b.kinship - a.kinship || lexicalScore(b) - lexicalScore(a)), perVibe, shortlistCap);
  vibes.forEach((_, index) => take([...candidates].filter(item => item.affinities[index] > 0)
    .sort((a,b) => b.affinities[index] - a.affinities[index] || lexicalScore(b) - lexicalScore(a)), perVibe, shortlistCap));
  take([...candidates].sort((a,b) => lexicalScore(b) - lexicalScore(a)), Math.floor(budget / 2), shortlistCap);
  take([...candidates].sort((a,b) => b.sample - a.sample), budget, shortlistCap + 1);
  if (shortlist.size < Math.min(budget, 12)) take(candidates, 12, Infinity);

  const shortlistItems = [...shortlist];
  const texts = [...contextTexts, ...shortlistItems.map(item => describe(item.song))];
  // The energy descriptions are a separate request so they don't use the shortlist's room.
  const [vectors, energyVectors] = await Promise.all([embedTexts(texts, signal), embedTexts([...slowAnchors, ...fastAnchors], signal)]);
  const historyOffset = instructions.length + vibes.length;
  const noteOffset = historyOffset + recent.length;
  const starOffset = noteOffset + notes.length;
  const planOffset = starOffset + anchors.length;
  const stapleOffset = planOffset + planTexts.length;
  const slowVectors = energyVectors.slice(0, slowAnchors.length), fastVectors = energyVectors.slice(slowAnchors.length);
  const closeness = (vector: number[], group: number[][]) => group.reduce((sum, anchor) => sum + similarity(vector, anchor), 0) / group.length;
  const energies = energyRanks(shortlistItems.map((item, i) => {
    const vector = vectors[contextTexts.length + i];
    const known = memory?.energy?.[recordingKey(item.song)];
    return {text:closeness(vector, fastVectors) - closeness(vector, slowVectors), genres:item.song.attributes.genreNames ?? [],
      known:known === undefined ? undefined : known / 10};
  }));
  // The target is uniform across the full range at the midpoint and fixed at either end. The
  // further the setting is from the midpoint, the more energy counts against other evidence.
  const tempoRadius = Math.min(energy, 1 - energy);
  const tempoTarget = energy + (2 * Math.random() - 1) * tempoRadius;
  const tempoWeight = oneOff ? 0.4 : 0.6 + 3.6 * Math.abs(energy - 0.5);
  const strictTempo = !oneOff && (energy === 0 || energy === 1);
  const vibeOrder = vibes.map(vibe => history.findLastIndex(item => item.vibe === vibe.label));
  const ranked = shortlistItems.map((candidate, i) => {
    const {song, artist, affinities, exact} = candidate;
    const vector = vectors[contextTexts.length + i];
    const vibeScores = vibes.map((_, j) => similarity(vector, vectors[instructions.length + j]) + affinities[j] * 0.4);
    const vibeIndex = vibeScores.length ? vibeScores.indexOf(Math.max(...vibeScores)) : -1;
    const vibe = vibes[vibeIndex]?.label;
    let score = similarity(vector, vectors[0]) * (oneOff ? 3 : 1) + (vibeScores[vibeIndex] ?? 0) * 0.6 + Number(exact) * 8;
    if (avoid.length) score -= similarity(vector, vectors[1]) * 0.85;
    if (fits.length) score += Math.max(...fits.map((_, j) => similarity(vector, vectors[planOffset + j]))) * (oneOff ? 1.5 : 0.9);
    if (misfits.length) score -= Math.max(...misfits.map((_, j) => similarity(vector, vectors[planOffset + fits.length + j]))) * 0.6;
    score += candidate.guided;
    score -= varietyPenalty(candidate);
    let adjustment = 0;
    recent.forEach((item, j) => {
      if (vibe && item.vibe && vibe !== item.vibe) return;
      const sameArtist = normalize(item.song.attributes.artistName) === artist;
      adjustment += weight(item) * (similarity(vectors[historyOffset + j], vector) + Number(sameArtist) * 0.3)
        * 0.24 * Math.pow(0.87, recent.length - j - 1);
    });
    notes.forEach(({item, index}, j) => {
      if (vibe && item.vibe && vibe !== item.vibe) return;
      const ratingWeight = ((item.rating ?? 5.5) - 5.5) / 4.5;
      adjustment += similarity(vector, vectors[noteOffset + j]) * ratingWeight
        * 0.3 * Math.pow(0.87, recent.length - index - 1);
    });
    score += Math.max(-0.65, Math.min(0.65, adjustment));
    if (anchors.length) {
      score += 1.35 * Math.max(...anchors.map((_, index) => similarity(vector, vectors[starOffset + index])));
    }
    if (staplesUsed.length) {
      score += 1.6 * Math.max(...staplesUsed.map((_, index) => similarity(vector, vectors[stapleOffset + index])));
    }
    const tempoDistance = Math.abs(energies[i] - tempoTarget);
    score += tempoWeight * (1 - tempoDistance) ** 2;
    return {song, vibe, score, tempoBand:Math.floor(tempoDistance * 10), lastVibeIndex:vibeOrder[vibeIndex] ?? -1, relaxed};
  });
  const rotateVibes = !oneOff && (rules.genre || genreVariability >= 0.5);
  return ranked.sort((a,b) => (strictTempo ? a.tempoBand - b.tempoBand : 0)
    || (rotateVibes ? a.lastVibeIndex - b.lastVibeIndex : 0) || b.score - a.score).slice(0, limit);
}

export async function surprise(pool: Song[], seen: Set<string>, prompt: string, history: Feedback[], seeds: Song[], access: MusicAccess | null, signal: AbortSignal, settings: RecommendationSettings, starred: ReadonlySet<string>, oneOff = false, memory?: SmartMemory, staples: Song[] = []) {
  const favorites = history.filter(item => starred.has(recordingKey(item.song)) || weight(item) > 0).sort((a,b) => Number(starred.has(recordingKey(b.song))) - Number(starred.has(recordingKey(a.song))) || weight(b) - weight(a)).map(item => item.song);
  // Outside searches start from a staple song (a different one each time), then favorites.
  const stapleSeeds = oneOff ? [] : [...staples].sort(() => Math.random() - 0.5).slice(0, 2);
  const anchors = [...stapleSeeds, ...favorites, ...seeds];
  const queryText = oneOff ? searchPhrase(prompt) : prompt;
  const terms = new Set([queryText.slice(0,100), ...anchors.slice(0,3).map(song => song.attributes.artistName),
    ...anchors.slice(0,3).flatMap(song => song.attributes.genreNames ?? [])]);
  // Session rules add a few of their searches and favored artists, chosen at random so discovery varies.
  const rules = usingDownloads() ? undefined : memory?.rules;
  const shuffled = (values: string[]) => values.map(value => ({value, order:Math.random()}))
    .sort((a,b) => a.order - b.order).map(item => item.value);
  const planned = rules ? [...shuffled(rules.searches).slice(0,3),
    ...shuffled(rules.artists.filter(item => item.weight > 0).map(item => item.name)).slice(0,2)] : [];
  const results = await searchCatalogSongs([...planned, ...[...terms].filter(Boolean).slice(0, rules ? 3 : 7)], access, signal);
  const ids = new Set([...seen, ...pool.map(songKey)]);
  const recordings = new Set([...pool, ...history.map(item => item.song), ...seeds, ...staples].map(recordingKey));
  const outside = new Map<string, Song>();
  for (const song of results) {
    if (!ids.has(songKey(song)) && !recordings.has(recordingKey(song))) outside.set(songKey(song), song);
  }
  const [pick] = await picks([...outside.values()], seen, prompt, history, signal, settings, starred, pool, oneOff, memory, 3, staples);
  return pick;
}


/** For each automatic song in the history (not queued by the listener), whether it was a replay and whether it came from outside the pool. */
export function pickHistory(history: Feedback[], pool: Song[]) {
  const inside = new Set(pool.map(recordingKey));
  const heard = new Set<string>();
  return history.flatMap(item => {
    const key = recordingKey(item.song);
    const replay = heard.has(key);
    heard.add(key);
    return item.queued ? [] : [{replay, outside:!inside.has(key)}];
  });
}

/** Songs replayed this recently aren't replayed again, unless only a few starred songs are left at Replay 1. */
const replayGap = 8;

export function replayTrack(history: Feedback[], pool: Song[], settings: RecommendationSettings, starred: ReadonlySet<string>) {
  const inside = new Set(pool.map(recordingKey));
  const latest = new Map(history.map((item, index) => [recordingKey(item.song), {item, index}]));
  const eligible = [...latest].flatMap(([key, {item, index}]) => {
    const favorite = starred.has(key);
    if ((settings.outside === 0 && !inside.has(key)) || (settings.outside === 1 && inside.has(key))) return [];
    if (settings.replay === 1 ? !favorite : !favorite && (item.rating ?? 0) < 6) return [];
    const age = history.length - 1 - index;
    const rating = item.rating ?? 5;
    return [{item, age, weight:(favorite ? 12 : 1) * rating * Math.min(1, age / 10)}];
  });
  let candidates = eligible.filter(candidate => candidate.age >= replayGap);
  // At Replay 1 only starred songs play, so with few of them the longest-unheard ones repeat sooner.
  if (!candidates.length && settings.replay === 1) {
    const oldest = Math.max(0, ...eligible.map(candidate => candidate.age).filter(age => age > 0));
    candidates = eligible.filter(candidate => candidate.age === oldest && oldest > 0);
  }
  // Replays keep to the artist limit too. Below Replay 1, a replay that would break it waits.
  const limited = withinCap(candidates, candidate => normalize(candidate.item.song.attributes.artistName),
    history.slice(-(varietyWindow - 1)).map(item => normalize(item.song.attributes.artistName)), artistCap(settings.artistVariability));
  if (limited.relaxed && settings.replay < 1) return undefined;
  candidates = limited.items;
  let draw = Math.random() * candidates.reduce((total, candidate) => total + candidate.weight, 0);
  return candidates.find(candidate => (draw -= candidate.weight) < 0)?.item;
}

/** Picks the song for a next-song request from the session pool or, beyond it, Apple Music
 * (the downloaded library when offline). Session pool and replay settings don't apply. */
export async function requestPick(pool: Song[], seen: Set<string>, text: string, history: Feedback[], access: MusicAccess | null, signal: AbortSignal, settings: RecommendationSettings, starred: ReadonlySet<string>) {
  const {term, style} = parseRequest(text);
  // A specific song needs no Claude call. A style request gets its own plan (one call, cached per
  // style), whose rules steer this pick only; the session's own rules are left alone.
  const plan = style && !usingDownloads() ? await smartPlan(term, signal) : undefined;
  const memory = plan && {rules:plan.rules, ratings:{}};
  const [inside] = await picks(pool, seen, term, history, signal, settings, starred, pool, true, memory);
  let outside: typeof inside | undefined;
  try {
    const found = !style ? await searchCatalogSongs([searchPhrase(term)], access, signal) : plan
      ? (await Promise.all([searchStyleSongs(term, access, signal), searchCatalogSongs(plan.rules.searches.slice(0, 6), access, signal)])).flat()
      : await searchStyleSongs(term, access, signal);
    const ids = new Set([...seen, ...pool.map(songKey)]);
    const recordings = new Set([...pool, ...history.map(item => item.song)].map(recordingKey));
    const candidates = found.filter(song => !ids.has(songKey(song)) && !recordings.has(recordingKey(song)));
    [outside] = await picks(candidates, seen, term, history, signal, settings, starred, pool, true, memory);
  } catch (error) {
    if (signal.aborted) throw error;
  }
  if (!inside || !outside) return inside ?? outside;
  if (style) {
    // Keep a pool song only when its genre or artist names the requested style.
    const key = normalize(term);
    return normalize([...(inside.song.attributes.genreNames ?? []), inside.song.attributes.artistName].join(" ")).includes(key) ? inside : outside;
  }
  return inside.score >= outside.score ? inside : outside;
}

/**
 * Brings the session's Smart memory up to date before a pick. With allowCall, it makes at most
 * one Claude call, and only when needed:
 * - no rules yet for this direction: a plan;
 * - the listener gave feedback since Claude last looked, or fewer than 8 well-rated songs are left
 *   to play: an update, which rates up to 24 unrated candidates and revises the rules.
 * Otherwise, and whenever Smart mode can't answer, the existing rules and ratings carry on locally.
 * expand adds songs from the rules' search backlog to the pool (sessions without fixed sources).
 */
export async function smartStep({prompt, staples = [], pool, seen, history, starred, settings, memory, allowCall, expand, access, signal}: {
  prompt: string; staples?: Song[]; pool: Song[]; seen: Set<string>; history: Feedback[]; starred: ReadonlySet<string>;
  settings: RecommendationSettings; memory?: SmartMemory; allowCall: boolean; expand: boolean;
  access: MusicAccess | null; signal: AbortSignal;
}): Promise<{memory?: SmartMemory; pool: Song[]; called: boolean}> {
  const mark = tasteMark(history, starred);
  // Claude reads the staple songs with the direction; changing them starts new rules.
  const direction = stapleDirection(prompt, staples);
  let current = memory?.direction === direction ? memory : undefined;
  if (!current) {
    const cached = cachedPlan(direction);
    const plan = cached ?? (allowCall ? await smartPlan(direction, signal) : undefined);
    if (!plan) return {pool, called:false};
    current = {direction, rules:plan.rules, ratings:{}, mark, used:[]};
    if (!cached) return {memory:current, pool, called:true};
  }
  if (!allowCall || !smartReady() || usingDownloads()) return {memory:current, pool, called:false};
  const played = new Set(history.map(item => recordingKey(item.song)));
  const unplayed = (song: Song) => !seen.has(songKey(song)) && !played.has(recordingKey(song));
  const wellRated = pool.filter(song => unplayed(song) && (current.ratings[recordingKey(song)] ?? 0) >= 5).length;
  const changed = mark !== current.mark;
  if (!changed && wellRated >= 8) return {memory:current, pool, called:false};

  let used = current.used;
  if (expand && wellRated < 8) {
    // Run the next few searches from the rules' backlog to bring in songs not yet rated.
    const fresh = current.rules.searches.filter(term => !used.includes(normalize(term))).slice(0, 3);
    if (fresh.length) {
      used = [...used, ...fresh.map(normalize)];
      const found = await searchCatalogSongs(fresh, access, signal).catch(error => {
        if (signal.aborted) throw error;
        return [] as Song[];
      });
      pool = [...new Map([...pool, ...found].map(song => [songKey(song), song])).values()];
    }
  }
  // Claude rates the songs the local engine likes best among those it hasn't rated yet.
  const local = await picks(pool, seen, prompt, history, signal, settings, starred, pool, false, current, 60, staples);
  const unrated = local.map(item => item.song).filter(song => current.ratings[recordingKey(song)] === undefined).slice(0, 24);
  if (!unrated.length && !changed) return {memory:{...current, used}, pool, called:false};
  const result = await smartUpdate(direction, current.rules, historyLines(history, starred), unrated, signal);
  if (!result) return {memory:{...current, used}, pool, called:false};
  const ratings = {...current.ratings}, energy = {...current.energy};
  result.scores.forEach((score, i) => { if (score !== null) ratings[recordingKey(unrated[i])] = score; });
  result.energies.forEach((value, i) => { if (value !== null) energy[recordingKey(unrated[i])] = value; });
  return {memory:{direction, rules:result.rules, ratings, energy, mark, used}, pool, called:true};
}
