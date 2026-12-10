// Versions of one song: remixes, live and acoustic takes, TV sizes, remasters, sped-up edits,
// covers and so on. Liking a song makes its other versions look like perfect matches, since
// they share its title, artist and album, so without a limit they crowd the session.
type Named = {attributes: {name: string; artistName: string}};

const plain = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// Words that mark a title as another version rather than a different song.
const versionWords = /\b(?:re ?mix(?:es|ed)?|mix|edit|version|ver|live|acoustic|instrumental|inst|karaoke|off vocal|tv size|remaster(?:ed)?|demo|cover|sped up|slowed|reverb|nightcore|extended|radio|unplugged|orchestral|piano|strings|english|japanese|korean|re ?recorded|reprise|a cappella|acapella|mono|stereo|bootleg|vip|rework|flip|session|stripped)\b/;
// "feat." and "with" credits aren't listed: they name the same recording's artists, which the artist check compares.

/** The title without version details: "Unravel (Acoustic Version)" and "unravel - TV Size" both become "unravel". */
export function baseTitle(name: string) {
  const base = plain(name.replace(/\s*[([{【].*?[)\]}】]/g, " ").replace(/\s+[-–—~]\s+.*$/, ""));
  return base || plain(name);
}

/** Whether the title itself says it's another version, as in "(Remix)" or "- Live at Budokan". */
export function isVersion(name: string) {
  const details = [...name.matchAll(/[([{【](.*?)[)\]}】]/g)].map(match => match[1]);
  const dash = name.match(/\s+[-–—~]\s+(.*)$/)?.[1];
  return [...details, ...(dash ? [dash] : [])].some(part => versionWords.test(plain(part)));
}

const artists = (name: string) => new Set(name.split(/\s*(?:,|&|\band\b|\bx\b|×|\bfeat\.?|\bft\.?|\bwith\b|\bvs\.?)\s*/i).map(plain).filter(Boolean));

/**
 * Two recordings of the same song: the same base title, and either a shared artist or a title
 * that marks one of them as a version (a cover or remix often credits someone else).
 */
export function sameSong(a: Named, b: Named) {
  if (baseTitle(a.attributes.name) !== baseTitle(b.attributes.name)) return false;
  if (isVersion(a.attributes.name) || isVersion(b.attributes.name)) return true;
  const shared = artists(b.attributes.artistName);
  return [...artists(a.attributes.artistName)].some(artist => shared.has(artist));
}

/** How long, in songs, before another version of a song played in this session may play. */
export const versionGap = 30;
/** A session plays a song in at most this many versions. */
export const versionLimit = 2;
/** At most one version of an earlier song among this many picks. */
export const versionSpacing = 10;

/**
 * Which candidates are another version of a song already played, and may not play now: within
 * versionGap songs of the last time that song played, once it has played in versionLimit versions,
 * or when another such version played within the last versionSpacing picks. Different songs with
 * the same title by unrelated artists aren't affected.
 */
export function versionGate(history: Named[]) {
  const byTitle = new Map<string, {song: Named; index: number}[]>();
  let lastVersion = -Infinity;
  history.forEach((song, index) => {
    const key = baseTitle(song.attributes.name);
    const earlier = byTitle.get(key) ?? [];
    if (earlier.some(item => sameSong(item.song, song))) lastVersion = index;
    byTitle.set(key, [...earlier, {song, index}]);
  });
  const now = history.length;
  return (song: Named) => {
    const plays = (byTitle.get(baseTitle(song.attributes.name)) ?? []).filter(item => sameSong(item.song, song));
    if (!plays.length) return false;
    const last = Math.max(...plays.map(item => item.index));
    return now - last < versionGap || plays.length >= versionLimit || now - lastVersion < versionSpacing;
  };
}
