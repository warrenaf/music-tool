// Server only. Smart mode asks Claude for three things:
// - plan: rules for a new direction or style request (searches, playlists, artists, genres, eras, words, descriptions);
// - update: ratings for songs not yet rated, and revised rules after the listener's feedback;
// - search: the songs that best fit a description, for Smart search in the queue.
// The client calls at most once per song. The free local engine stays the fallback, so every
// failure here is reported to the client and never blocks recommendations.
import Anthropic from "@anthropic-ai/sdk";
import { cleanRules, cleanStrings, rulesSchema, type SessionRules, type SmartPlan } from "./smart-rules";

export type RankSong = {name: string; artist: string; album?: string; genres?: string[]; year?: string};
export type UpdateRequest = {direction: string; rules: SessionRules; history: string[]; songs: RankSong[]};
/** A song Claude suggests for a Smart search, found afterwards in the Apple Music catalog. */
export type Suggestion = {title: string; artist: string; why: string};

const model = () => process.env.DISTILLATE_SMART_MODEL || "claude-haiku-5-5";
let client: Anthropic | undefined;
export const smartConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY);
const anthropic = () => client ??= new Anthropic({maxRetries: 1, timeout: 20_000});

// ---- Daily allowance -------------------------------------------------------------------------
// In-memory, per server process, reset at UTC midnight. Each plan or update call uses one unit.
// The global cap protects the API budget if many addresses share one server.
const used = new Map<string, number>();
let day = "";
let total = 0;
const positive = (value: string | undefined, fallback: number) => {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
};
export const dailyLimit = () => positive(process.env.DISTILLATE_SMART_DAILY_LIMIT, 100);
const globalLimit = () => positive(process.env.DISTILLATE_SMART_GLOBAL_DAILY_LIMIT, 20000);

function rollDay(now: number) {
  const today = new Date(now).toISOString().slice(0, 10);
  if (today !== day) { day = today; used.clear(); total = 0; }
}
/** Seconds until the allowance resets at UTC midnight. */
export function resetSeconds(now = Date.now()) {
  const next = new Date(now);
  next.setUTCHours(24, 0, 0, 0);
  return Math.ceil((next.getTime() - now) / 1000);
}
/** Takes one unit for this address. Returns the units left, or -1 when the allowance is used up. */
export function takeAllowance(address: string, now = Date.now()) {
  rollDay(now);
  const count = used.get(address) ?? 0;
  if (count >= dailyLimit() || total >= globalLimit()) return -1;
  used.set(address, count + 1);
  total++;
  return dailyLimit() - count - 1;
}
/** Returns a unit after a failed call, so errors don't use up the allowance. */
export function refundAllowance(address: string) {
  const count = used.get(address);
  if (count) { used.set(address, count - 1); total = Math.max(0, total - 1); }
}
export function remainingAllowance(address: string, now = Date.now()) {
  rollDay(now);
  return total >= globalLimit() ? 0 : Math.max(0, dailyLimit() - (used.get(address) ?? 0));
}

// ---- Prompts ---------------------------------------------------------------------------------
const engine = `Distillate plays songs from the Apple Music catalog for a listener's direction. Between your answers, a small on-device engine picks songs by itself, and it can only follow rules written in this exact form. It knows only each song's title, artist, album, Apple Music genres and release year. It cannot hear the music, read lyrics or know a song's mood, so every rule must be expressed through those fields:

- artists: Apple Music artist names with a weight from -3 (avoid) to 3 (strongly favor). Spell names exactly as Apple Music lists them. This is the strongest rule, so list every artist you are confident about, including less obvious ones that fit.
- genres: Apple Music genre names (such as "Anime", "J-Pop", "Singer/Songwriter", "Alternative", "Soundtrack") with weights -3 to 3.
- eras: release-year ranges with weights -3 to 3, only when the era matters to the direction.
- words: words or short phrases that appear in song titles or album names, with weights -3 to 3. Examples: "OST", "Original Soundtrack", "Acoustic", "Piano" (+), or "Remix", "Instrumental", "TV Size", "Karaoke", "Live" (-) when those versions don't fit.
- fits: up to 4 descriptions of songs that fit, written like the engine's song lines, which look like "Hikaru Nara. Goose house. Hikaru Nara - Single. Anime. J-Pop. 2014, 2010s." Use genre, album-type and era words that appear in real metadata, not only mood words.
- misfits: up to 3 descriptions in the same style of songs that don't fit.
- searches: up to 12 Apple Music searches, each an artist name or "song title artist", for real released recordings that fit and haven't been suggested yet. Apple Music search matches only titles, artists and albums.
- focus: what the listener's own words say about variety. The listener also sets variety sliders that limit how often one artist or genre can play, and focus is the only way to lift those limits, so fill it only from what the direction or the listener's notes explicitly say, never from your own guesses:
  - onlyArtists: the artists the listener limited the session to, as in "only Radiohead" or "just Taylor Swift and Paramore". Leave it empty for "songs like Radiohead" or when artists are only examples.
  - artistRepeats: true only when the listener asks for many songs by the same artists, as in "a deep dive into Björk" or "a Beatles marathon".
  - genres: Apple Music genres the direction is about, as in "J-Pop" for "J-pop ballads" or "Anime" for songs from anime. Leave it empty when the direction is about a mood or scene rather than a genre.
  - onlyGenres: every Apple Music genre that fitting songs carry, when the listener limits the session to a genre, scene or language, as in "only anime or Japanese songs" (Anime, J-Pop, J-Rock) or "nothing but K-pop" (K-Pop). Songs outside these genres won't play unless you rate them as fitting or give their artist a positive weight. Leave it empty when the genre is only a preference, as in "mostly J-pop" or "anime-style songs".

Weights add up, so use 3 only for a defining artist or genre and keep most weights at 1 or 2. Use negative weights for things the listener rejected. Weights rank songs but can't make an artist play more often than the listener's variety limit allows, so spread positive weights across every artist that fits rather than relying on one.`;

const planSystem = `${engine}

A listener has given a new direction. Return the first set of rules for it, plus up to 3 short phrases (2 to 4 words) that would find fitting Apple Music editorial playlists, such as "sad anime" or "city pop essentials". If the listener names artists or songs, include them. If they ask for only one artist, keep every search to that artist, weight other artists negatively and set focus.onlyArtists. If they limit the session to a genre or language, set focus.onlyGenres, keep every search and every positively weighted artist inside it, and weight genres outside it negatively. Write names the way Apple Music lists them (for example, Japanese artists usually in Latin letters or their official spelling).`;

const updateSystem = `${engine}

You are updating a session in progress. You receive the direction, the current rules, the session so far, and songs the engine is considering that you haven't rated.

1. Rate each song from 0 (clearly wrong) to 10 (a perfect fit) for this direction and this listener, and estimate its energy from 0 (slow, quiet and calm) to 10 (fast, loud and intense), regardless of fit. The listener's Energy setting uses these estimates, since the engine can't hear tempo. Use what you know about the recording: its sound, mood, lyrics, and where it is known from (an anime, film or game). If you don't know a song, judge from the artist, album and genre, and keep the score between 3 and 6 unless those clearly fit or clearly don't. Another version of a song already played in the session (a remix, live or acoustic take, TV size, remaster, sped-up edit or cover) adds little, so score it no higher than 5 unless the listener asked for versions.
2. Return revised rules that replace the current ones. Keep what still works, and change the rules to reflect the listener's ratings, notes, skips and stars: raise artists, genres, eras and words the listener liked, lower or add negative weights for those they rated low or skipped, and rewrite fits and misfits if the feedback shows what they want more precisely. Only treat a skip as a dislike when it repeats a pattern. Drop searches that have been used and add new ones. Keep focus as it is unless the listener's notes change what they asked for.`;

const searchSystem = `A listener of Distillate, a music player built on the Apple Music catalog, describes a song they want to add to their queue. The description may identify one song, as in "the intro to Tokyo Ghoul season 2", "the song from the Stranger Things pool scene" or "that 2010s song that goes 'I'm on the next level'", or it may describe a kind of song, as in "a sad piano ballad from a Ghibli film".

Return up to 8 real, released recordings that best fit, best fit first, so the listener can choose. When the description identifies a specific song, put that song first, then other strong candidates if you aren't sure (for example the other opening of that season, or the ending), then closely related songs such as other songs by the same artist from the same work. Don't pad the list with weak matches: fewer songs are better than wrong ones.

For each song, give the title and the artist exactly as Apple Music most likely lists them (for Japanese songs, the official title as released, which may be in Japanese or in Latin letters, and the artist's official spelling), and in "why", under 12 words, what makes it fit, such as "Opening of Tokyo Ghoul √A (season 2)".`;

// ---- Claude calls ----------------------------------------------------------------------------
const planSchema = {
  type: "object",
  properties: {rules: rulesSchema, playlists: {type: "array", items: {type: "string"}}},
  required: ["rules", "playlists"], additionalProperties: false,
};
const updateSchema = {
  type: "object",
  properties: {
    scores: {type: "array", items: {type: "object", properties: {index: {type: "integer"}, score: {type: "integer"}, energy: {type: "integer"}},
      required: ["index", "score", "energy"], additionalProperties: false}},
    rules: rulesSchema,
  },
  required: ["scores", "rules"], additionalProperties: false,
};

const searchSchema = {
  type: "object",
  properties: {songs: {type: "array", items: {type: "object",
    properties: {title: {type: "string"}, artist: {type: "string"}, why: {type: "string"}},
    required: ["title", "artist", "why"], additionalProperties: false}}},
  required: ["songs"], additionalProperties: false,
};

function json(message: Anthropic.Message) {
  if (message.stop_reason === "refusal") throw Error("refused");
  if (message.stop_reason === "max_tokens") throw Error("response cut off");
  const block = message.content.find(item => item.type === "text");
  if (!block || block.type !== "text") throw Error("empty response");
  return JSON.parse(block.text);
}

export async function planDirection(direction: string, signal?: AbortSignal): Promise<SmartPlan> {
  const message = await anthropic().messages.create({
    model: model(), max_tokens: 8000,
    output_config: {effort: "low", format: {type: "json_schema", schema: planSchema}},
    system: planSystem,
    messages: [{role: "user", content: "Listening direction:\n" + direction}],
  }, {signal});
  const result = json(message);
  return {rules: cleanRules(result.rules), playlists: cleanStrings(result.playlists, 3, 60)};
}

export async function searchSongs(query: string, signal?: AbortSignal): Promise<Suggestion[]> {
  const message = await anthropic().messages.create({
    model: model(), max_tokens: 2000,
    output_config: {effort: "low", format: {type: "json_schema", schema: searchSchema}},
    system: searchSystem,
    messages: [{role: "user", content: "The listener's description:\n" + query}],
  }, {signal});
  return cleanSuggestions(json(message).songs);
}

/** Keeps well-formed suggestions only: at most 8, without repeats. */
export function cleanSuggestions(value: unknown): Suggestion[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap(item => {
    const title = text(item?.title, 200), artist = text(item?.artist, 200), why = text(item?.why, 120);
    const key = (title + "|" + artist).toLowerCase();
    if (!title || !artist || seen.has(key)) return [];
    seen.add(key);
    return [{title, artist, why}];
  }).slice(0, 8);
}

const songLine = (song: RankSong, index: number) => index + ". " + [song.name, song.artist, song.album,
  song.genres?.join(", "), song.year].filter(Boolean).join(" | ");

export async function updateSession({direction, rules, history, songs}: UpdateRequest, signal?: AbortSignal) {
  const sections = [
    "Listening direction:\n" + direction,
    "Current rules:\n" + JSON.stringify(rules),
    "Session so far, oldest first (title – artist | listener feedback):\n" + (history.length ? history.join("\n") : "Nothing played yet."),
    songs.length ? "Songs to rate (index. title | artist | album | genres | year):\n" + songs.map(songLine).join("\n") : "No songs to rate this time.",
  ];
  const message = await anthropic().messages.create({
    model: model(), max_tokens: 10000,
    output_config: {effort: "low", format: {type: "json_schema", schema: updateSchema}},
    system: updateSystem,
    messages: [{role: "user", content: sections.join("\n\n")}],
  }, {signal});
  const result = json(message);
  const scores = new Array<number | null>(songs.length).fill(null);
  const energies = new Array<number | null>(songs.length).fill(null);
  for (const item of Array.isArray(result.scores) ? result.scores : []) {
    if (Number.isInteger(item?.index) && item.index >= 0 && item.index < songs.length && Number.isFinite(item.score)) {
      scores[item.index] = Math.max(0, Math.min(10, item.score));
      if (Number.isFinite(item.energy)) energies[item.index] = Math.max(0, Math.min(10, item.energy));
    }
  }
  return {scores, energies, rules: cleanRules(result.rules)};
}

// ---- Request validation ----------------------------------------------------------------------
const text = (value: unknown, length: number) => typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, length) : "";
export const parseDirection = (body: Record<string, unknown>) => text(body.direction, 1000);
export const parseQuery = (body: Record<string, unknown>) => text(body.query, 300);

export function parseUpdateRequest(body: Record<string, unknown>): UpdateRequest | null {
  const direction = text(body.direction, 1000);
  if (!direction || !Array.isArray(body.songs) || body.songs.length > 24) return null;
  const songs = body.songs.map((value): RankSong | null => {
    if (!value || typeof value !== "object") return null;
    const song = value as Record<string, unknown>;
    const name = text(song.name, 200), artist = text(song.artist, 200);
    if (!name || !artist) return null;
    return {name, artist, album: text(song.album, 200) || undefined, year: text(song.year, 4) || undefined,
      genres: cleanStrings(song.genres, 4, 60)};
  });
  if (songs.some(song => !song)) return null;
  return {direction, rules: cleanRules(body.rules), history: cleanStrings(body.history, 20, 400), songs: songs as RankSong[]};
}
