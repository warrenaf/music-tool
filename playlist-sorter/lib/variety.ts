import type { Song } from "./music";

const moods: Record<string, string> = {
  poppy: "catchy upbeat pop, synthpop, dance pop, bright hooks",
  hype: "high energy, intense, driving anthems, energetic rock and rap",
  smooth: "laid-back, mellow, soulful, relaxed groove, smooth hip hop and R&B"
};

export function normalize(value: string) {
  return value.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function songGenres(song: Song) {
  return (song.attributes.genreNames ?? []).map(normalize).filter(genre => genre && genre !== "music");
}

export function mixVibes(prompt: string, songs: Song[]) {
  const examples = [...prompt.matchAll(/(?:^|[,:;.!?\n]|\b(?:and|or|be|between)\b)\s*([\p{L}][\p{L}\s-]{0,32})\s*\(([^()]+)\)/giu)];
  const mix = prompt.match(/\b(?:between|a mix of|a blend of)\s+([^.!?\n]+)/i)?.[1];
  const listed = mix?.split(/[,/;]|\b(?:and|or)\b/i).map(normalize).filter(label => label.length > 2 && label.length <= 32) ?? [];
  const labels = examples.length >= 2
    ? examples.map(([, label, tracks]) => ({label: normalize(label).replace(/^.*\b(?:be|between)\s+/, "").replace(/\s+(?:songs|listens|tracks)$/, ""), tracks}))
    : (listed.length >= 2 ? listed : Object.keys(moods).filter(label => new RegExp("\\b" + label + "\\b", "i").test(prompt)))
      .map(label => ({label, tracks:""}));
  if (labels.length < 2) return [];

  const titles = new Map<string, Song[]>();
  for (const song of songs) {
    const title = normalize(song.attributes.name);
    const items = titles.get(title);
    if (items) items.push(song);
    else titles.set(title, [song]);
  }

  return [...new Map(labels.slice(0, 6).map(({label, tracks}) => {
    const anchors = tracks.split(/[,;\n]/).flatMap(example => {
      const [title, artist] = example.trim().split(/\s+by\s+/i);
      const matches = titles.get(normalize(title)) ?? [];
      const exact = matches.find(song => normalize(song.attributes.artistName) === normalize(artist ?? ""));
      // Allow misspelled artist names when the title identifies a single recording in the pool.
      return exact ? [exact] : matches.length === 1 ? matches : [];
    });
    const genres = new Set(anchors.flatMap(songGenres));
    const artists = new Set(anchors.map(song => normalize(song.attributes.artistName)));
    const text = [label, moods[label], ...genres, tracks].filter(Boolean).join(". ").slice(0, 800);
    return [label, {label, genres, artists, text}] as const;
  })).values()];
}

export function repeatRules(prompt: string) {
  const text = normalize(prompt);
  const artistRepeat = /\b(?:same artist(?: or genre)? (?:twice in a row|in a row|back to back)|consecutive songs by the same artist)\b/.test(text);
  const prohibitRepeats = /\b(?:not|avoid|no|never|dont|don t|without)\b/.test(text);
  const artist = artistRepeat && /\b(?:allow|repeat|play)\b/.test(text) && !prohibitRepeats;
  const avoidArtist = artistRepeat && prohibitRepeats;
  const direction = normalize(prompt.replace(/\([^()]*\)/g, " "));
  const onlyArtist = direction.match(/\b(?:only|just) (?:play |want |hear )?(?:songs|tracks|music) (?:by|from) (.+)$/)?.[1]
    ?? direction.match(/\b(?:songs|tracks|music) by ([\p{L}\p{N} ]+)$/u)?.[1]
    ?? direction.match(/\b(?:only|just) (?:play |want |hear )?(.+) (?:songs|tracks|music)$/)?.[1];
  const genre = /\b(?:genre twice in a row|different genres|rotate genres|alternate genres|switch genres|back to back genres|same genre back to back)\b/.test(text);
  return {artist, avoidArtist, onlyArtist, genre};
}

// ---- Variety limits ------------------------------------------------------------------------------
// The variety sliders are limits, not score adjustments: picks are ranked only among songs inside
// them, so Claude's rules and ratings can never outweigh a setting. The direction's own statements
// ("only Radiohead", "a J-Pop night") come first and lift the limits they contradict.

/** Limits count the last 12 songs, the one being chosen included. */
export const varietyWindow = 12;

/** Most songs by one artist in any 12 in a row: no limit at 0, 6 at 0.25, 3 at 0.5, 2 at 0.75, 1 at 1. */
export function artistCap(variability: number) {
  if (variability <= 0) return Infinity;
  return Math.max(1, Math.round(varietyWindow * 0.25 ** (2 * variability)));
}

/** Genres are looser, since most directions keep to a few: no limit at 0, 6 at 0.5, 4 at 0.75, 3 at 1. */
export function genreCap(variability: number) {
  if (variability <= 0) return Infinity;
  return Math.max(3, Math.round(varietyWindow * 0.5 ** (2 * variability)));
}

/** What the direction itself says about variety, from Claude's reading of it and from local phrase matching. */
export type VarietyFocus = {
  /** Normalized artist names the session is limited to. */
  onlyArtists: Set<string>;
  /** The direction asks for the same artists again and again. */
  artistRepeats: boolean;
  /** Normalized genres the direction is about. The genre limit doesn't apply to them. */
  genres: Set<string>;
  /** Normalized genres the session is limited to. Empty when it isn't. */
  onlyGenres: Set<string>;
};

// Languages and scenes a listener may limit a session to, and the Apple Music genres that carry them.
const genreAliases: Record<string, string[]> = {
  japanese: ["j pop", "j rock", "anime", "enka", "kayokyoku", "japanese pop", "j rap"],
  japan: ["j pop", "j rock", "anime", "enka", "kayokyoku", "japanese pop", "j rap"],
  jpop: ["j pop"], jrock: ["j rock"], kpop: ["k pop"],
  korean: ["k pop", "korean indie", "korean hip hop"],
  latin: ["latin", "latin pop", "urbano latino", "reggaeton"],
  spanish: ["latin", "latin pop", "urbano latino", "reggaeton", "pop en espanol"],
};

/**
 * Pool genres the direction limits the session to, from phrases such as "only anime or Japanese
 * songs" or "nothing but K-pop". Each named word counts when a pool genre contains it or it names
 * a language or scene above.
 */
function onlyGenreWords(prompt: string, poolGenres: Set<string>) {
  const found = new Set<string>();
  for (const [, phrase] of prompt.matchAll(/\b(?:only|just|nothing but|exclusively)\s+(?:play\s+|want\s+|hear\s+)?([^.!?\n]+?)(?:\s+(?:songs?|tracks?|music|ones)\b|(?=[.!?\n]|$))/gi)) {
    for (const word of normalize(phrase).split(/\s+(?:or|and)\s+|\s*,\s*/)) {
      const name = word.replace(/\b(?:type|style|related|themed)\b/g, "").trim();
      if (name.length < 2) continue;
      const aliases = genreAliases[name.replace(/\s+/g, "")] ?? [];
      for (const genre of poolGenres) {
        if (aliases.includes(genre) || (" " + genre + " ").includes(" " + name + " ")) found.add(genre);
      }
    }
  }
  return found;
}

export function varietyFocus(prompt: string, pool: Song[], focus?: {onlyArtists: string[]; artistRepeats: boolean; genres: string[]; onlyGenres?: string[]}): VarietyFocus {
  const local = repeatRules(prompt);
  const poolArtists = new Set(pool.map(song => normalize(song.attributes.artistName)));
  const onlyArtists = new Set((focus?.onlyArtists ?? []).map(normalize).filter(Boolean));
  if (local.onlyArtist && poolArtists.has(local.onlyArtist)) onlyArtists.add(local.onlyArtist);
  const genres = new Set((focus?.genres ?? []).map(normalize).filter(Boolean));
  // Offline, a genre counts as the direction's when the direction names it.
  const text = " " + normalize(prompt) + " ";
  const poolGenres = new Set(pool.flatMap(songGenres));
  for (const genre of poolGenres) if (genre.length > 2 && text.includes(" " + genre + " ")) genres.add(genre);
  const onlyGenres = new Set([...(focus?.onlyGenres ?? []).map(normalize).filter(Boolean), ...onlyGenreWords(prompt, poolGenres)]);
  // Genres the session is limited to are the direction's genres too, so the genre limit doesn't apply.
  for (const genre of onlyGenres) genres.add(genre);
  return {onlyArtists, artistRepeats:local.artist || !!focus?.artistRepeats, genres, onlyGenres};
}

/**
 * Keeps the items whose key appears fewer than `cap` times among the recent keys. When none do,
 * the pool can't meet the limit, so the items heard least recently are kept and `relaxed` is set.
 */
export function withinCap<T>(items: T[], key: (item: T) => string | undefined, recent: string[], cap: number) {
  if (!Number.isFinite(cap)) return {items, relaxed:false};
  const counts = new Map<string, number>();
  for (const value of recent) counts.set(value, (counts.get(value) ?? 0) + 1);
  const count = (item: T) => { const value = key(item); return value === undefined ? 0 : counts.get(value) ?? 0; };
  const allowed = items.filter(item => count(item) < cap);
  if (allowed.length || !items.length) return {items:allowed, relaxed:false};
  const fewest = Math.min(...items.map(count));
  return {items:items.filter(item => count(item) === fewest), relaxed:true};
}

/** Explains which sliders the direction is overriding, for the Settings panel. */
export function varietyOverrides(focus: VarietyFocus, genreNames: (genre: string) => string) {
  const notes: string[] = [];
  if (focus.onlyArtists.size) notes.push(`Artist Variability is paused: your direction asks for ${focus.onlyArtists.size === 1 ? "one artist" : "specific artists"}.`);
  else if (focus.artistRepeats) notes.push("Artist Variability is paused: your direction asks for repeated artists.");
  if (focus.onlyGenres.size) notes.push(`Only ${[...focus.onlyGenres].slice(0, 4).map(genreNames).join(", ")} songs play: your direction asks for them.`);
  else if (focus.genres.size) notes.push(`Genre Variability doesn’t limit ${[...focus.genres].slice(0, 3).map(genreNames).join(", ")}: your direction asks for ${focus.genres.size === 1 ? "it" : "them"}.`);
  return notes;
}

/**
 * Says whether this automatic pick should be one of a share of picks (outside the pool, or a
 * replay). Instead of a coin flip, which comes in streaks, it keeps the share of the last 10
 * automatic picks as close to the setting as it can: at 0.5 every other pick, at 0.3 three in 10.
 */
export function dueShare(target: number, recent: boolean[]) {
  if (target <= 0) return false;
  if (target >= 1) return true;
  const window = recent.slice(-10);
  return window.filter(Boolean).length + 0.5 < target * (window.length + 1);
}
