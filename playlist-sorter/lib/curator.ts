import { embedTexts } from "./embeddings";
import type { MusicAccess } from "./music";
import { defaultSettings, type RecommendationSettings } from "./recommendation-settings";
import type { Song } from "./music";
import { mixVibes, normalize, repeatRules, songGenres } from "./variety";
import { recordingKey, searchCatalogSongs, searchStyleSongs, songKey } from "./pool";

export type Feedback = { song: Song; rating?: number; note?: string; queued?: boolean; vibe?: string; listen?: "completed" | "skipped" };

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

export function catalogPool(direction: string, access: MusicAccess | null, signal: AbortSignal) {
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
  const terms = [...unique.values()].slice(0, 6);
  return searchCatalogSongs(terms.length ? terms : ["music"], access, signal);
}

export async function picks(songs: Song[], seen: Set<string>, prompt: string, history: Feedback[], signal: AbortSignal, settings = defaultSettings, starred: ReadonlySet<string> = new Set(), referencePool = songs, oneOff = false) {
  const {energy, artistVariability, genreVariability} = settings;
  const recent = history.slice(-16);
  const anchors = [...new Map([...referencePool, ...history.map(item => item.song)].map(song =>
    [recordingKey(song), song])).entries()].filter(([key]) => starred.has(key)).slice(-8).map(([, song]) => song);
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
    return {song, artist, genre, affinities, lexical, exact, sample:Math.random(),
      artistRepeat:repeatPressure(artistHistory.get(artist)),
      genreRepeat:genre ? repeatPressure(genreHistory.get(genre)) : 0};
  });
  if (!candidates.length) return [];
  const requestedArtist = rules.onlyArtist && referencePool.some(song => normalize(song.attributes.artistName) === rules.onlyArtist);
  const allowArtistRepeat = rules.artist || requestedArtist || oneOff;
  if (requestedArtist) candidates = candidates.filter(item => item.artist === rules.onlyArtist);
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
  const tempoAnchors = [
    "slow tempo, downtempo, slow ballad, ambient, adagio, relaxed slow beat",
    "fast tempo, uptempo dance, fast punk, drum and bass, presto, rapid driving beat",
  ];
  const directionTexts = [...instructions, ...vibes.map(vibe => vibe.text)];
  const contextTexts = [...directionTexts, ...recent.map(item => describe(item.song)), ...notes.map(note => note.text),
    ...anchors.map(describe), ...tempoAnchors];
  const budget = 80 - contextTexts.length;
  const shortlist = new Set<typeof candidates[number]>();
  const artistLimit = new Map<string, number>();
  const lexicalScore = (item: typeof candidates[number]) =>
    Number(item.exact) * 5 + item.lexical * 0.18 + item.sample * 0.35 - varietyPenalty(item);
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
  const artistCap = Math.round(3 + (1 - artistVariation) * 5);
  const perVibe = Math.floor(budget / (vibes.length + 2));
  vibes.forEach((_, index) => take([...candidates].filter(item => item.affinities[index] > 0)
    .sort((a,b) => b.affinities[index] - a.affinities[index] || lexicalScore(b) - lexicalScore(a)), perVibe, artistCap));
  take([...candidates].sort((a,b) => lexicalScore(b) - lexicalScore(a)), Math.floor(budget / 2), artistCap);
  take([...candidates].sort((a,b) => b.sample - a.sample), budget, artistCap + 1);
  if (shortlist.size < Math.min(budget, 12)) take(candidates, 12, Infinity);

  const shortlistItems = [...shortlist];
  const texts = [...contextTexts, ...shortlistItems.map(item => describe(item.song))];
  const vectors = await embedTexts(texts, signal);
  const historyOffset = instructions.length + vibes.length;
  const noteOffset = historyOffset + recent.length;
  const starOffset = noteOffset + notes.length;
  const [slow, fast] = vectors.slice(contextTexts.length - tempoAnchors.length, contextTexts.length);
  // The target is uniform across the full tempo range at the midpoint and fixed at either end.
  const tempoRadius = Math.min(energy, 1 - energy);
  const tempoTarget = energy + (2 * Math.random() - 1) * tempoRadius;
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
    const tempo = Math.max(0, Math.min(1, 0.5 + 1.75 * (similarity(vector, fast) - similarity(vector, slow))));
    const tempoDistance = Math.abs(tempo - tempoTarget);
    score += (oneOff ? 0.4 : 2.4) * (1 - tempoDistance) ** 2;
    return {song, vibe, score, tempoBand:Math.floor(tempoDistance * 10), lastVibeIndex:vibeOrder[vibeIndex] ?? -1};
  });
  const rotateVibes = !oneOff && (rules.genre || genreVariability >= 0.5);
  return ranked.sort((a,b) => (strictTempo ? a.tempoBand - b.tempoBand : 0)
    || (rotateVibes ? a.lastVibeIndex - b.lastVibeIndex : 0) || b.score - a.score).slice(0,3);
}

export async function surprise(pool: Song[], seen: Set<string>, prompt: string, history: Feedback[], seeds: Song[], access: MusicAccess | null, signal: AbortSignal, settings: RecommendationSettings, starred: ReadonlySet<string>, oneOff = false) {
  const favorites = history.filter(item => starred.has(recordingKey(item.song)) || weight(item) > 0).sort((a,b) => Number(starred.has(recordingKey(b.song))) - Number(starred.has(recordingKey(a.song))) || weight(b) - weight(a)).map(item => item.song);
  const anchors = [...favorites, ...seeds];
  const queryText = oneOff ? searchPhrase(prompt) : prompt;
  const terms = new Set([queryText.slice(0,100), ...anchors.slice(0,3).map(song => song.attributes.artistName),
    ...anchors.slice(0,3).flatMap(song => song.attributes.genreNames ?? [])]);
  const results = await searchCatalogSongs([...terms].filter(Boolean).slice(0,7), access, signal);
  const ids = new Set([...seen, ...pool.map(songKey)]);
  const recordings = new Set([...pool, ...history.map(item => item.song), ...seeds].map(recordingKey));
  const outside = new Map<string, Song>();
  for (const song of results) {
    if (!ids.has(songKey(song)) && !recordings.has(recordingKey(song))) outside.set(songKey(song), song);
  }
  const [pick] = await picks([...outside.values()], seen, prompt, history, signal, settings, starred, pool, oneOff);
  return pick;
}

export function replayTrack(history: Feedback[], pool: Song[], settings: RecommendationSettings, starred: ReadonlySet<string>) {
  const inside = new Set(pool.map(recordingKey));
  const latest = new Map(history.map((item, index) => [recordingKey(item.song), {item, index}]));
  const eligible = [...latest].flatMap(([key, {item, index}]) => {
    const favorite = starred.has(key);
    if ((settings.outside === 0 && !inside.has(key)) || (settings.outside === 1 && inside.has(key))) return [];
    if (settings.replay === 1 ? !favorite : !favorite && (item.rating ?? 0) < 6) return [];
    const age = history.length - 1 - index;
    const rating = item.rating ?? 5;
    return [{item, age, weight:(favorite ? 12 : 1) * rating * Math.min(1, (age + 1) / 5)}];
  });
  const older = eligible.filter(candidate => candidate.age > 0);
  const candidates = older.length || settings.replay < 1 ? older : eligible;
  let draw = Math.random() * candidates.reduce((total, candidate) => total + candidate.weight, 0);
  return candidates.find(candidate => (draw -= candidate.weight) < 0)?.item;
}

/** Picks the song for a next-song request from the session pool or, beyond it, Apple Music
 * (the downloaded library when offline). Session pool and replay settings don't apply. */
export async function requestPick(pool: Song[], seen: Set<string>, text: string, history: Feedback[], access: MusicAccess | null, signal: AbortSignal, settings: RecommendationSettings, starred: ReadonlySet<string>) {
  const {term, style} = parseRequest(text);
  const [inside] = await picks(pool, seen, term, history, signal, settings, starred, pool, true);
  let outside: typeof inside | undefined;
  try {
    const found = style ? await searchStyleSongs(term, access, signal) : await searchCatalogSongs([searchPhrase(term)], access, signal);
    const ids = new Set([...seen, ...pool.map(songKey)]);
    const recordings = new Set([...pool, ...history.map(item => item.song)].map(recordingKey));
    const candidates = found.filter(song => !ids.has(songKey(song)) && !recordings.has(recordingKey(song)));
    [outside] = await picks(candidates, seen, term, history, signal, settings, starred, pool, true);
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
