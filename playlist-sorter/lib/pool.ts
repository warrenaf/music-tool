import { AppleError, authHeaders, type Song } from "./music";

export type Resource = {
  id: string;
  type: string;
  attributes: { name: string; artistName?: string; canEdit?: boolean };
};
export type SourceCategory = "artists" | "playlists" | "albums" | "songs";

export async function request(path: string, token: string, signal?: AbortSignal) {
  const url = new URL(path, "https://api.music.apple.com");
  if (url.origin !== "https://api.music.apple.com" || !url.pathname.startsWith("/v1/")) throw Error("Unexpected Apple URL.");
  const response = await fetch(url, {
    headers: await authHeaders(token), cache: "no-store", redirect: "error",
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000)
  });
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

async function allPages<T>(path: string, token: string, signal?: AbortSignal): Promise<T[]> {
  const values: T[] = [];
  const visited = new Set<string>();
  let next: string | undefined = path;
  while (next) {
    signal?.throwIfAborted();
    if (visited.has(next)) throw Error("Apple returned a repeated page.");
    visited.add(next);
    const page = await request(next, token, signal);
    if (!Array.isArray(page.data)) throw Error("Unexpected Apple response.");
    values.push(...page.data);
    next = page.next;
  }
  return values;
}

export async function storefront(token: string, signal?: AbortSignal) {
  const result = await request("/v1/me/storefront", token, signal);
  const id = result.data?.[0]?.id;
  if (!id || !/^[a-z]{2}$/.test(id)) throw Error("Missing Apple Music storefront.");
  return id as string;
}

async function search(endpoint: string, types: string[], term: string, token: string, signal: AbortSignal) {
  const query = new URLSearchParams({ types:types.join(","), term, limit:"25" });
  const result = await request(endpoint + "?" + query, token, signal);
  return types.flatMap(type => (result.results?.[type]?.data ?? []) as Resource[]);
}

export async function searchSources(categories: SourceCategory[], term: string, catalog: boolean, token: string, signal: AbortSignal) {
  const types = categories.map(category => catalog ? category : "library-" + category);
  const path = catalog ? "/v1/catalog/" + await storefront(token, signal) + "/search" : "/v1/me/library/search";
  const [matches, libraryPlaylists] = await Promise.all([
    search(path, types, term, token, signal),
    catalog && categories.includes("playlists") ? search("/v1/me/library/search", ["library-playlists"], term, token, signal) : []
  ]);
  return [...libraryPlaylists, ...matches];
}

export async function searchCatalogSongs(terms: string[], token: string, signal: AbortSignal) {
  const store = await storefront(token, signal);
  const endpoint = "/v1/catalog/" + store + "/search";
  const results = await Promise.all(terms.map(term => search(endpoint, ["songs"], term, token, signal)));
  return uniqueSongs(onlySongs(results.flat() as Song[]).filter(song => song.type === "songs"));
}

export const songKey = (song: Song) => song.type === "songs" ? song.id : song.attributes.playParams?.catalogId || "library:" + song.id;
const uniqueSongs = (songs: Song[]) => [...new Map(songs.map(song => [songKey(song), song])).values()];
const onlySongs = (items: Song[]) => items.filter(item => ["songs", "library-songs"].includes(item.type) && item.attributes?.name && item.attributes?.artistName);
const librarySongs = async (token: string, signal: AbortSignal) =>
  onlySongs(await allPages<Song>("/v1/me/library/songs?limit=100", token, signal));

// Limit parallel Apple requests even when multiple artists share the same search.
function poolReader(token: string, signal: AbortSignal) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async function read<T>(path: string) {
    if (active < 4) active++;
    else await new Promise<void>(resolve => waiting.push(resolve));
    try {
      return await allPages<T>(path, token, signal);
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

export async function sessionPool(sources: Resource[], token: string, signal: AbortSignal) {
  const needsStore = sources.some(source => !source.type.startsWith("library-") && !source.type.endsWith("songs"));
  const store = needsStore ? await storefront(token, signal) : undefined;
  const read = poolReader(token, signal);
  const libraryArtists = sources.filter(source => source.type === "library-artists");
  const names = new Set(libraryArtists.map(source => source.attributes.name.toLowerCase()));
  const groups = await Promise.all([
    names.size ? librarySongs(token, signal).then(songs => songs.filter(song => names.has(song.attributes.artistName.toLowerCase()))) : [],
    ...sources.filter(source => source.type !== "library-artists").map(source =>
      source.type.endsWith("songs") ? [source as Song] : resourceTracks(source, store, read))
  ]);
  return uniqueSongs(onlySongs(groups.flat()));
}

export function recordingKey(song: Song) {
  return [song.attributes.artistName, song.attributes.name].map(value => value.normalize("NFKC").toLowerCase().trim()).join("\n");
}

export async function outputPlaylists(token: string, signal: AbortSignal) {
  const playlists = await allPages<Resource>("/v1/me/library/playlists?limit=100", token, signal);
  return playlists.filter(playlist => playlist.attributes.canEdit);
}

const outputTracksPath = (playlistId: string) =>
  "/v1/me/library/playlists/" + encodeURIComponent(playlistId) + "/tracks";

export async function outputTracks(playlistId: string, token: string, signal: AbortSignal) {
  return onlySongs(await allPages<Song>(outputTracksPath(playlistId) + "?limit=100", token, signal));
}

export async function appendOutputTrack(song: Song, playlistId: string, token: string, signal: AbortSignal) {
  const headers = await authHeaders(token);
  const response = await fetch("https://api.music.apple.com" + outputTracksPath(playlistId), {
    method: "POST", headers: {...headers, "Content-Type": "application/json"},
    redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
    body: JSON.stringify({data: [{id: song.id, type: song.type}]})
  }).catch(() => { throw Error("The add could not be confirmed. Check the playlist before retrying."); });
  if (response.status >= 500) throw Error("The add could not be confirmed. Check the playlist before retrying.");
  if (!response.ok) throw new AppleError(response.status, "adding this track");
}
