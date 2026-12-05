import type { Song } from "./music";
import { mixVibes, normalize, repeatRules, songGenres } from "./variety";
import { recordingKey, request, songKey, storefront } from "./pool";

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

export async function picks(songs: Song[], seen: Set<string>, prompt: string, history: Feedback[], signal: AbortSignal, referencePool = songs) {
  const recent = history.slice(-16);
  const [positive, ...avoid] = prompt.split(/\b(?:but avoid|avoid|without|exclude|no)\s+/i);
  const vibes = mixVibes(positive, referencePool);
  const rules = repeatRules(prompt);
  const last = recent.at(-1)?.song;
  const lastArtist = last ? normalize(last.attributes.artistName) : "";
  const lastGenre = last && songGenres(last)[0];
  const artistCounts = new Map<string, number>();
  for (const item of recent.slice(-8)) {
    const artist = normalize(item.song.attributes.artistName);
    artistCounts.set(artist, (artistCounts.get(artist) ?? 0) + 1);
  }

  const words = normalize(positive).split(" ").filter(word => word.length > 3);
  let candidates = songs.filter(song => !seen.has(songKey(song))).map(song => {
    const artist = normalize(song.attributes.artistName);
    const genres = songGenres(song);
    const text = normalize(describe(song));
    const lexical = words.reduce((n, word) => n + Number(text.includes(word)), 0);
    const affinities = vibes.map(vibe => (vibe.artists.has(artist) ? 2 : 0)
      + (genres.some(genre => vibe.genres.has(genre)) ? 1 : 0));
    return {song, artist, genres, affinities, lexical, sample:Math.random()};
  });
  if (!candidates.length) return [];
  const requestedArtist = rules.onlyArtist && referencePool.some(song => normalize(song.attributes.artistName) === rules.onlyArtist);
  const allowArtistRepeat = rules.artist || requestedArtist;
  if (requestedArtist) candidates = candidates.filter(item => item.artist === rules.onlyArtist);
  if (!candidates.length) return [];
  const newArtists = candidates.filter(item => item.artist !== lastArtist);
  if (!allowArtistRepeat && newArtists.length) candidates = newArtists;
  if (vibes.length > 1 || rules.genre) {
    const newGenres = candidates.filter(item => item.genres[0] && item.genres[0] !== lastGenre);
    if (lastGenre && newGenres.length) candidates = newGenres;
  }

  const instructions = [positive.trim() || "music", ...(avoid.length ? [avoid.join(" ").trim() || "music"] : [])];
  const notes = recent.flatMap((item, index) => item.note ? [{text:item.note, item, index}] : []).slice(-6);
  const budget = 80 - instructions.length - vibes.length - recent.length - notes.length;
  const shortlist = new Set<typeof candidates[number]>();
  const artistLimit = new Map<string, number>();
  const lexicalScore = (item: typeof candidates[number]) =>
    item.lexical * 0.18 + item.sample - (allowArtistRepeat ? 0 : (artistCounts.get(item.artist) ?? 0) * 0.35);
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
  const perVibe = Math.floor(budget / (vibes.length + 2));
  vibes.forEach((_, index) => take([...candidates].filter(item => item.affinities[index] > 0)
    .sort((a,b) => b.affinities[index] - a.affinities[index] || lexicalScore(b) - lexicalScore(a)), perVibe, 3));
  take([...candidates].sort((a,b) => lexicalScore(b) - lexicalScore(a)), Math.floor(budget / 2), 3);
  take([...candidates].sort((a,b) => b.sample - a.sample), budget, 4);
  if (shortlist.size < Math.min(budget, 12)) take(candidates, 12, Infinity);

  const shortlistItems = [...shortlist];
  const texts = [...instructions, ...vibes.map(vibe => vibe.text), ...recent.map(item => describe(item.song)),
    ...notes.map(note => note.text), ...shortlistItems.map(item => describe(item.song))];
  const response = await fetch("/api/curate", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({texts}), signal});
  if (!response.ok) throw Error("The local AI model is unavailable. Check the server connection and retry.");
  const {vectors} = await response.json() as {vectors: number[][]};
  const historyOffset = instructions.length + vibes.length;
  const noteOffset = historyOffset + recent.length;
  const vibeOrder = vibes.map(vibe => history.findLastIndex(item => item.vibe === vibe.label));
  const ranked = shortlistItems.map(({song, artist, affinities}, i) => {
    const vector = vectors[noteOffset + notes.length + i];
    const vibeScores = vibes.map((_, j) => similarity(vector, vectors[instructions.length + j]) + affinities[j] * 0.4);
    const vibeIndex = vibeScores.length ? vibeScores.indexOf(Math.max(...vibeScores)) : -1;
    const vibe = vibes[vibeIndex]?.label;
    let score = similarity(vector, vectors[0]) + (vibeScores[vibeIndex] ?? 0) * 0.6;
    if (avoid.length) score -= similarity(vector, vectors[1]) * 0.85;
    if (!allowArtistRepeat) score -= (artistCounts.get(artist) ?? 0) * 0.28;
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
    return {song, vibe, score, lastVibeIndex:vibeOrder[vibeIndex] ?? -1};
  });
  return ranked.sort((a,b) => a.lastVibeIndex - b.lastVibeIndex || b.score - a.score).slice(0,3);
}

export async function surprise(pool: Song[], seen: Set<string>, prompt: string, history: Feedback[], seeds: Song[], token: string, signal: AbortSignal) {
  const store = await storefront(token, signal);
  const favorites = history.filter(item => weight(item) > 0).sort((a,b) => weight(b) - weight(a)).map(item => item.song);
  const anchors = [...favorites, ...seeds];
  const terms = new Set([prompt.slice(0,100), ...anchors.slice(0,3).map(song => song.attributes.artistName),
    ...anchors.slice(0,3).flatMap(song => song.attributes.genreNames ?? [])]);
  const results = await Promise.all([...terms].slice(0,7).map(async term => {
    const query = new URLSearchParams({types:"songs", term, limit:"25"});
    const result = await request("/v1/catalog/" + store + "/search?" + query, token, signal);
    return (result.results?.songs?.data ?? []) as Song[];
  }));
  const ids = new Set([...seen, ...pool.map(songKey)]);
  const recordings = new Set([...pool, ...history.map(item => item.song), ...seeds].map(recordingKey));
  const outside = new Map<string, Song>();
  for (const song of results.flat()) {
    if (!ids.has(songKey(song)) && !recordings.has(recordingKey(song))) outside.set(songKey(song), song);
  }
  const [pick] = await picks([...outside.values()], seen, prompt, history, signal, pool);
  return pick;
}
