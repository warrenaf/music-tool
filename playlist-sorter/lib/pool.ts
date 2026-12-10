import type { MusicAccess } from "./music";
import { AppleError, type Song } from "./music";
import { downloadedPool, downloadedSongs, isOffline, searchDownloads, usingDownloads } from "./downloads";

const needsConnection = () => Error("Apple Music playlists need an internet connection.");

export type Resource = {
  id: string;
  type: string;
  attributes: { name: string; artistName?: string; canEdit?: boolean };
};
export type SourceCategory = "artists" | "playlists" | "albums" | "songs";

export async function request(path: string, access: MusicAccess | null, signal?: AbortSignal) {
  const url = new URL(path, "https://api.music.apple.com");
  if (url.origin !== "https://api.music.apple.com" || !url.pathname.startsWith("/v1/")) throw Error("Unexpected Apple URL.");
  if (!access) throw Error("Connect music first.");
  const response = await access(url, {signal});
  if (!response.ok) {
    const segments = url.pathname.split("/");
    const resource = segments[4];
    const relationship = segments[6];
    let operation: string;
    if (resource === "search") operation = "searching " + (segments[2] === "me" ? "your library" : "the catalog");
    else if (relationship === "tracks") operation = "loading " + (resource === "playlists" ? "playlist" : "album") + " tracks";
    else if (relationship === "albums") operation = "loading an artist’s albums";
    else if (segments[3] === "storefront") operation = "looking up your Apple Music region";
    else if (resource === "songs") operation = "loading saved songs";
    else if (resource === "playlists") operation = "loading your playlists";
    else operation = "loading music";
    throw new AppleError(response.status, operation);
  }
  return response.json();
}

async function allPages<T>(path: string, access: MusicAccess | null, signal?: AbortSignal): Promise<T[]> {
  const values: T[] = [];
  const visited = new Set<string>();
  let next: string | undefined = path;
  while (next) {
    signal?.throwIfAborted();
    if (visited.has(next)) throw Error("Apple returned a repeated page.");
    visited.add(next);
    const page = await request(next, access, signal);
    if (!Array.isArray(page.data)) throw Error("Unexpected Apple response.");
    values.push(...page.data);
    next = page.next;
  }
  return values;
}

export async function storefront(access: MusicAccess | null, signal?: AbortSignal) {
  const result = await request("/v1/me/storefront", access, signal);
  const id = result.data?.[0]?.id;
  if (!id || !/^[a-z]{2}$/.test(id)) throw Error("Missing Apple Music storefront.");
  return id as string;
}

async function search(endpoint: string, types: string[], term: string, access: MusicAccess | null, signal: AbortSignal) {
  const query = new URLSearchParams({ types:types.join(","), term, limit:"25" });
  const result = await request(endpoint + "?" + query, access, signal);
  return types.flatMap(type => (result.results?.[type]?.data ?? []) as Resource[]);
}

export async function searchSources(categories: SourceCategory[], term: string, catalog: boolean, access: MusicAccess | null, signal: AbortSignal) {
  if (usingDownloads()) return searchDownloads(categories, term, signal);
  const types = categories.map(category => catalog ? category : "library-" + category);
  const path = catalog ? "/v1/catalog/" + await storefront(access, signal) + "/search" : "/v1/me/library/search";
  const [matches, libraryPlaylists] = await Promise.all([
    search(path, types, term, access, signal),
    catalog && categories.includes("playlists") ? search("/v1/me/library/search", ["library-playlists"], term, access, signal) : []
  ]);
  return [...libraryPlaylists, ...matches];
}

export async function searchCatalogSongs(terms: string[], access: MusicAccess | null, signal: AbortSignal) {
  // Offline, every downloaded song is a candidate. Recommendation scoring ranks them against the request.
  if (usingDownloads()) return downloadedSongs(signal);
  const store = await storefront(access, signal);
  const endpoint = "/v1/catalog/" + store + "/search";
  const results = await Promise.all(terms.map(term => search(endpoint, ["songs"], term, access, signal)));
  return uniqueSongs(onlySongs(results.flat() as Song[]).filter(song => song.type === "songs"));
}

// Songs for a style request such as "something hyperpop": tracks from Apple's top playlists for
// that style, so the search matches the music rather than song titles. Offline, every downloaded
// song is a candidate and recommendation scoring ranks them.
export async function searchStyleSongs(term: string, access: MusicAccess | null, signal: AbortSignal) {
  if (usingDownloads()) return downloadedSongs(signal);
  const store = await storefront(access, signal);
  const playlists = (await search("/v1/catalog/" + store + "/search", ["playlists"], term, access, signal)).slice(0, 2);
  const read = poolReader(access, signal);
  const tracks = await Promise.all(playlists.map(playlist => resourceTracks(playlist, store, read).catch(error => {
    if (signal.aborted) throw error;
    return [];
  })));
  return uniqueSongs(tracks.flat().filter(song => song.type === "songs"));
}

// Finds Smart search suggestions in the Apple Music catalog: for each, the first search result
// whose title and artist match, or failing that whose title matches (artist names are often
// spelled differently, as with Japanese artists). Suggestions with no match are left out.
const plain = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const overlaps = (a: string, b: string) => !!a && !!b && (a.includes(b) || b.includes(a));
export async function findSuggestions<T extends {title: string; artist: string}>(suggestions: T[], access: MusicAccess | null, signal: AbortSignal) {
  const store = await storefront(access, signal);
  const endpoint = "/v1/catalog/" + store + "/search";
  const found = await Promise.all(suggestions.map(async suggestion => {
    const results = onlySongs(await search(endpoint, ["songs"], suggestion.title + " " + suggestion.artist, access, signal).catch(error => {
      if (signal.aborted) throw error;
      return [];
    }) as Song[]);
    const title = plain(suggestion.title), artist = plain(suggestion.artist);
    const score = (song: Song) => overlaps(plain(song.attributes.name), title) ? overlaps(plain(song.attributes.artistName), artist) ? 2 : 1 : 0;
    const best = results.reduce<Song | undefined>((chosen, song) => score(song) > (chosen ? score(chosen) : 0) ? song : chosen, undefined);
    return best && {song:best, suggestion};
  }));
  const seen = new Set<string>();
  return found.filter((item): item is {song: Song; suggestion: T} => {
    if (!item || seen.has(songKey(item.song))) return false;
    seen.add(songKey(item.song));
    return true;
  });
}

export const songKey = (song: Song) => song.type === "songs" ? song.id : song.attributes.playParams?.catalogId || "library:" + song.id;
const uniqueSongs = (songs: Song[]) => [...new Map(songs.map(song => [songKey(song), song])).values()];
const onlySongs = (items: Song[]) => items.filter(item => ["songs", "library-songs"].includes(item.type) && item.attributes?.name && item.attributes?.artistName);
const librarySongs = async (access: MusicAccess | null, signal: AbortSignal) =>
  onlySongs(await allPages<Song>("/v1/me/library/songs?limit=100", access, signal));

// Limit parallel Apple requests even when multiple artists share the same search.
function poolReader(access: MusicAccess | null, signal: AbortSignal) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async function read<T>(path: string) {
    if (active < 4) active++;
    else await new Promise<void>(resolve => waiting.push(resolve));
    try {
      return await allPages<T>(path, access, signal);
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

async function resourceTracks(resource: Resource, store: string | undefined, read: ReturnType<typeof poolReader>): Promise<Song[]> {
  const library = resource.type.startsWith("library-");
  const base = library ? "/v1/me/library" : "/v1/catalog/" + store;
  const path = base + "/" + resource.type.replace("library-", "") + "/" + encodeURIComponent(resource.id);
  if (resource.type.endsWith("artists")) {
    const albums = await read<Resource>(path + "/albums");
    const tracks = await Promise.all(albums.map(async album => {
      try {
        return await resourceTracks(album, store, read);
      } catch (error) {
        // Apple can still list an album in an artist's releases after its tracks become unavailable.
        if (!(error instanceof AppleError && error.status === 404)) throw error;
        return [];
      }
    }));
    return tracks.flat().filter(track => track.relationships?.artists?.data.some(artist => artist.id === resource.id));
  }
  return onlySongs(await read<Song>(path + "/tracks" + (library ? "" : "?include=artists")));
}

export async function sessionPool(sources: Resource[], access: MusicAccess | null, signal: AbortSignal) {
  if (usingDownloads()) return downloadedPool(sources, signal);
  const needsStore = sources.some(source => !source.type.startsWith("library-") && !source.type.endsWith("songs"));
  const store = needsStore ? await storefront(access, signal) : undefined;
  const read = poolReader(access, signal);
  const libraryArtists = sources.filter(source => source.type === "library-artists");
  const names = new Set(libraryArtists.map(source => source.attributes.name.toLowerCase()));
  const groups = await Promise.all([
    names.size ? librarySongs(access, signal).then(songs => songs.filter(song => names.has(song.attributes.artistName.toLowerCase()))) : [],
    ...sources.filter(source => source.type !== "library-artists").map(source =>
      source.type.endsWith("songs") ? [source as Song] : resourceTracks(source, store, read))
  ]);
  return uniqueSongs(onlySongs(groups.flat()));
}

export function recordingKey(song: Song) {
  return [song.attributes.artistName, song.attributes.name].map(value => value.normalize("NFKC").toLowerCase().trim()).join("\n");
}

export async function outputPlaylists(access: MusicAccess | null, signal: AbortSignal) {
  if (isOffline()) throw needsConnection();
  const playlists = await allPages<Resource>("/v1/me/library/playlists?limit=100", access, signal);
  return playlists.filter(playlist => playlist.attributes.canEdit);
}

const outputTracksPath = (playlistId: string) =>
  "/v1/me/library/playlists/" + encodeURIComponent(playlistId) + "/tracks";

export async function outputTracks(playlistId: string, access: MusicAccess | null, signal: AbortSignal) {
  if (isOffline()) throw needsConnection();
  return onlySongs(await allPages<Song>(outputTracksPath(playlistId) + "?limit=100", access, signal));
}

export async function appendOutputTrack(song: Song, playlistId: string, access: MusicAccess | null, signal: AbortSignal) {
  if (!access) throw Error("Connect music first.");
  if (isOffline()) throw needsConnection();
  const response = await access(new URL(outputTracksPath(playlistId), "https://api.music.apple.com"), {
    method: "POST", headers: {"Content-Type": "application/json"},
    redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
    body: JSON.stringify({data: [{id: song.id, type: song.type}]})
  }).catch(() => { throw Error("The add could not be confirmed. Check the playlist before retrying."); });
  if (response.status >= 500) throw Error("The add could not be confirmed. Check the playlist before retrying.");
  if (!response.ok) throw new AppleError(response.status, "adding this track");
}
