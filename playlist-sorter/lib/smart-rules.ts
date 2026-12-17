// Session rules: what Claude teaches the on-device engine about a direction. Every field maps to
// something the local engine can check on a song (artist, genre, year, words in the title or
// album, and similarity to a description), so the free fallback can follow them without Claude.
// Shared by the server (validation) and the client (scoring). No platform dependencies.

export type Weighted = {name: string; weight: number};
export type SessionRules = {
  /** Artist names as Apple Music lists them. Weight -3 (avoid) to 3 (strongly favor). */
  artists: Weighted[];
  /** Apple Music genre names. */
  genres: Weighted[];
  /** Release-year ranges. */
  eras: {from: number; to: number; weight: number}[];
  /** Words or short phrases matched in song titles and album names, such as "OST" or "Acoustic". */
  words: Weighted[];
  /** Descriptions written like the engine's song lines, of songs that fit. */
  fits: string[];
  /** Descriptions of songs that don't fit. */
  misfits: string[];
  /** Apple Music searches still worth running, newest ideas first. */
  searches: string[];
  /**
   * What the direction itself says about variety. These come from the listener's own words and
   * override the variety sliders; artist and genre weights never do.
   */
  focus: Focus;
};
export type Focus = {
  /** Artists the listener explicitly limited the session to ("only Radiohead"). Empty otherwise. */
  onlyArtists: string[];
  /** The listener explicitly asked for the same artists repeatedly, such as a deep dive into one artist. */
  artistRepeats: boolean;
  /** Apple Music genres the direction is about. The genre variety limit doesn't apply to them. */
  genres: string[];
  /**
   * Apple Music genres the listener explicitly limited the session to ("only anime or Japanese
   * songs" gives Anime, J-Pop, J-Rock). Empty otherwise. Songs outside them don't play.
   */
  onlyGenres: string[];
};
export type SmartPlan = {rules: SessionRules; playlists: string[]};

export const emptyFocus = (): Focus => ({onlyArtists: [], artistRepeats: false, genres: [], onlyGenres: []});
export const emptyRules = (): SessionRules => ({artists: [], genres: [], eras: [], words: [], fits: [], misfits: [], searches: [], focus: emptyFocus()});

const limits = {artists: 30, genres: 8, eras: 4, words: 10, fits: 4, misfits: 3, searches: 12};
const text = (value: unknown, length = 120) => typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, length) : "";
const weight = (value: unknown) => Math.max(-3, Math.min(3, Math.round(Number(value) || 0)));
export const cleanStrings = (values: unknown, limit: number, length = 120) => (Array.isArray(values) ? values : [])
  .map(value => text(value, length)).filter(Boolean).slice(0, limit);
function weighted(values: unknown, limit: number) {
  const seen = new Set<string>();
  return (Array.isArray(values) ? values : []).flatMap(item => {
    const name = text(item?.name, 80);
    const key = name.toLowerCase();
    const value = weight(item?.weight);
    if (!name || !value || seen.has(key)) return [];
    seen.add(key);
    return [{name, weight: value}];
  }).slice(0, limit);
}

/** Validates rules from Claude or from a client, dropping anything malformed and clamping weights. */
export function cleanRules(value: unknown): SessionRules {
  const rules = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const year = (input: unknown) => Math.max(1900, Math.min(2100, Math.round(Number(input) || 0)));
  return {
    artists: weighted(rules.artists, limits.artists),
    genres: weighted(rules.genres, limits.genres),
    eras: (Array.isArray(rules.eras) ? rules.eras : []).flatMap(era => {
      const from = year(era?.from), to = year(era?.to), value = weight(era?.weight);
      return value && from <= to ? [{from, to, weight: value}] : [];
    }).slice(0, limits.eras),
    words: weighted(rules.words, limits.words),
    fits: cleanStrings(rules.fits, limits.fits, 200),
    misfits: cleanStrings(rules.misfits, limits.misfits, 200),
    searches: cleanStrings(rules.searches, limits.searches, 100),
    focus: cleanFocus(rules.focus),
  };
}

function cleanFocus(value: unknown): Focus {
  const focus = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return {
    onlyArtists: [...new Set(cleanStrings(focus.onlyArtists, 10, 80))],
    artistRepeats: focus.artistRepeats === true,
    genres: [...new Set(cleanStrings(focus.genres, 4, 60))],
    onlyGenres: [...new Set(cleanStrings(focus.onlyGenres, 8, 60))],
  };
}

/** JSON schema for structured output. Limits are enforced by cleanRules, not the schema. */
const weightedSchema = {type: "array", items: {type: "object", properties: {name: {type: "string"}, weight: {type: "integer"}},
  required: ["name", "weight"], additionalProperties: false}};
const stringsSchema = {type: "array", items: {type: "string"}};
export const rulesSchema = {
  type: "object",
  properties: {
    artists: weightedSchema, genres: weightedSchema,
    eras: {type: "array", items: {type: "object", properties: {from: {type: "integer"}, to: {type: "integer"}, weight: {type: "integer"}},
      required: ["from", "to", "weight"], additionalProperties: false}},
    words: weightedSchema, fits: stringsSchema, misfits: stringsSchema, searches: stringsSchema,
    focus: {type: "object", properties: {onlyArtists: stringsSchema, artistRepeats: {type: "boolean"}, genres: stringsSchema, onlyGenres: stringsSchema},
      required: ["onlyArtists", "artistRepeats", "genres", "onlyGenres"], additionalProperties: false},
  },
  required: ["artists", "genres", "eras", "words", "fits", "misfits", "searches", "focus"],
  additionalProperties: false,
};

// ---- Local scoring ---------------------------------------------------------------------------
const fold = (value = "") => value.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export type RuleIndex = {artists: Map<string, number>; genres: Map<string, number>; eras: SessionRules["eras"]; words: [string, number][]};
export function indexRules(rules?: SessionRules): RuleIndex | undefined {
  if (!rules) return undefined;
  return {
    artists: new Map(rules.artists.map(item => [fold(item.name), item.weight])),
    genres: new Map(rules.genres.map(item => [fold(item.name), item.weight])),
    eras: rules.eras,
    words: rules.words.map(item => [fold(item.name), item.weight] as [string, number]).filter(([word]) => word),
  };
}

/**
 * The rules' structured score for a song, from -2 to 2. Artist weight counts most; genre, era and
 * title or album words add smaller amounts. Descriptions (fits, misfits) are scored separately
 * with the embedding model.
 */
export function ruleScore(index: RuleIndex | undefined, song: {artist: string; genres: string[]; year?: number; title: string; album?: string}) {
  if (!index) return 0;
  let score = (index.artists.get(fold(song.artist)) ?? 0) * 0.4;
  const genre = song.genres.reduce((sum, name) => sum + (index.genres.get(fold(name)) ?? 0), 0);
  score += Math.max(-3, Math.min(3, genre)) * 0.2;
  if (song.year) for (const era of index.eras) if (song.year >= era.from && song.year <= era.to) { score += era.weight * 0.15; break; }
  const words = " " + fold(song.title + " " + (song.album ?? "")) + " ";
  const matched = index.words.reduce((sum, [word, value]) => sum + (words.includes(" " + word + " ") ? value : 0), 0);
  score += Math.max(-3, Math.min(3, matched)) * 0.2;
  return Math.max(-2, Math.min(2, score));
}
