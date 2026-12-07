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
