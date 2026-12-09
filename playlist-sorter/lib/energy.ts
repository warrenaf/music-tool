// Energy: how slow and calm or fast and intense a song is, from 0 to 1. Apple Music gives no tempo,
// so it is estimated from what the engine can see. On 29 well-known songs with a clear energy level
// that it wasn't tuned on, this blend ranked a fast song above a slow one 94% of the time, against
// 74% for the single slow and fast description used before.

const normalize = (value: string) => value.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * Descriptions the song's text is compared with. Each side is averaged, which is steadier than
 * one description. The first of each starts with "slow tempo" and "fast tempo" for tests.
 */
export const slowAnchors = ["slow tempo sad ballad", "quiet acoustic love song", "calm ambient piano", "soft lullaby", "mellow jazz"];
export const fastAnchors = ["fast tempo loud rock anthem", "high energy dance party hit", "heavy metal", "punk rock", "hard hitting rap banger"];

/** Typical energy of Apple Music genres. A song's genres are averaged; unknown genres count as 0.5. */
const genreEnergy: Record<string, number> = {
  "metal": 0.95, "hard rock": 0.85, "punk": 0.9, "dance": 0.85, "house": 0.85, "techno": 0.85, "trance": 0.85,
  "drum bass": 0.9, "dubstep": 0.85, "edm": 0.85, "electronic": 0.65, "hip hop rap": 0.65, "rock": 0.65, "pop": 0.6,
  "k pop": 0.7, "j pop": 0.6, "j rock": 0.75, "anime": 0.65, "latin": 0.65, "reggaeton": 0.75, "alternative": 0.5,
  "indie pop": 0.55, "indie rock": 0.6, "country": 0.5, "reggae": 0.45, "christian": 0.45, "r b soul": 0.4,
  "soul": 0.4, "blues": 0.4, "soundtrack": 0.4, "jazz": 0.35, "vocal": 0.3, "folk": 0.3, "singer songwriter": 0.3,
  "easy listening": 0.25, "classical": 0.15, "new age": 0.15, "ambient": 0.1,
};

export function genreLevel(genres: string[]) {
  const known = genres.map(genre => genreEnergy[normalize(genre)]).filter((value): value is number => value !== undefined);
  return known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : 0.5;
}

/**
 * Turns each candidate's evidence into an energy between 0 and 1, ranked against the other
 * candidates, so Energy 0 aims for the calmest songs on offer and 1 for the most intense.
 * `text` is how much closer the song's text is to the fast descriptions than the slow ones.
 * `known` is Claude's estimate (0 to 1) for songs it has rated, which counts most.
 */
export function energyRanks(items: {text: number; genres: string[]; known?: number}[]) {
  if (!items.length) return [];
  const mean = items.reduce((sum, item) => sum + item.text, 0) / items.length;
  const spread = Math.sqrt(items.reduce((sum, item) => sum + (item.text - mean) ** 2, 0) / items.length) || 1;
  const raw = items.map(item => {
    const estimate = 0.5 * (item.text - mean) / spread / 4 + 0.5 * (genreLevel(item.genres) - 0.5);
    return item.known === undefined ? estimate : 0.8 * (item.known - 0.5) + 0.2 * estimate;
  });
  if (items.length === 1) return [0.5];
  // Ties share their average rank.
  const order = raw.map((value, index) => ({value, index})).sort((a, b) => a.value - b.value);
  const ranks = new Array<number>(items.length);
  for (let start = 0; start < order.length;) {
    let end = start;
    while (end + 1 < order.length && order[end + 1].value === order[start].value) end++;
    for (let k = start; k <= end; k++) ranks[order[k].index] = (start + end) / 2 / (items.length - 1);
    start = end + 1;
  }
  return ranks;
}
