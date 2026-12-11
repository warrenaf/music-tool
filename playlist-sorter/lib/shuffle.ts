// Shuffle starred: plays only the listener's starred songs, in random order, with no Claude calls.
// Every starred song plays once before any plays again, and a song never follows itself.

/**
 * The next starred song to play. history is what has played (and is queued ahead) in the session;
 * key identifies a recording, so another copy of the same song counts as played.
 */
export function shufflePick<T>(songs: T[], history: {song: T}[], key: (song: T) => string, random = Math.random) {
  const unique = [...new Map(songs.map(song => [key(song), song])).values()];
  if (!unique.length) return undefined;
  const plays = new Map(unique.map(song => [key(song), 0]));
  for (const {song} of history) {
    const id = key(song);
    const count = plays.get(id);
    if (count !== undefined) plays.set(id, count + 1);
  }
  const last = history.length ? key(history[history.length - 1].song) : undefined;
  const fewest = Math.min(...plays.values());
  const options = [
    unique.filter(song => plays.get(key(song)) === fewest && key(song) !== last),
    unique.filter(song => key(song) !== last),
    unique,
  ].find(list => list.length) ?? unique;
  return options[Math.floor(random() * options.length)];
}
