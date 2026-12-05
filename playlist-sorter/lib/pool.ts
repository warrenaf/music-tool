import { AppleError, authHeaders, type Song } from "./music";

export type Resource = {
  id: string;
  type: string;
  attributes: { name: string; artistName?: string; canEdit?: boolean };
};
export type Category = "artists" | "genres" | "playlists" | "albums";
export type Criteria = Record<Category, Resource[]>;
export const emptyCriteria = (): Criteria => ({ artists: [], genres: [], playlists: [], albums: [] });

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
    else if (resource === "charts") operation = "loading genre charts";
    else if (resource === "genres") operation = "loading catalog genres";
    else if (resource === "songs") operation = "loading saved songs";
    else if (resource === "playlists") operation = "loading your playlists";
    else operation = "loading music";
    throw new AppleError(response.status, operation);
  }
  return response.json();
}

export async function allPages<T>(path: string, token: string, signal?: AbortSignal): Promise<T[]> {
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

export async function searchResources(category: Category, term: string, catalog: boolean, token: string, signal: AbortSignal, readLibrary: () => Promise<Song[]>) {
  const store = catalog ? await storefront(token, signal) : undefined;
  if (category === "genres") {
    let resources: Resource[];
    if (catalog) resources = await allPages<Resource>("/v1/catalog/" + store + "/genres", token, signal);
    else {
      const songs = await readLibrary();
      resources = [...new Set(songs.flatMap(song => song.attributes.genreNames ?? []))]
        .sort().map(name => ({ id: name, type: "genres", attributes: { name } }));
    }
    return resources.filter(item => item.attributes.name.toLocaleLowerCase().includes(term.toLocaleLowerCase()));
  }
  const type = catalog ? category : "library-" + category;
  const path = catalog ? "/v1/catalog/" + store + "/search" : "/v1/me/library/search";
  const query = new URLSearchParams({ types: type, term, limit: "25" });
  const result = await request(path + "?" + query, token, signal);
  const resources = (result.results?.[type]?.data ?? []) as Resource[];
  if (catalog && category === "playlists") {
    const libraryQuery = new URLSearchParams({ types: "library-playlists", term, limit: "25" });
    const library = await request("/v1/me/library/search?" + libraryQuery, token, signal);
    return [...(library.results?.["library-playlists"]?.data ?? []), ...resources] as Resource[];
  }
  return resources;
}

export const songKey = (song: Song) => song.type === "songs" ? song.id : song.attributes.playParams?.catalogId || "library:" + song.id;
const uniqueSongs = (songs: Song[]) => [...new Map(songs.map(song => [songKey(song), song])).values()];
const onlySongs = (items: Song[]) => items.filter(item => ["songs", "library-songs"].includes(item.type) && item.attributes?.name && item.attributes?.artistName);
export const librarySongs = async (token: string, signal: AbortSignal) =>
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

export async function buildPool(criteria: Criteria, catalog: boolean, token: string, signal: AbortSignal, readLibrary: () => Promise<Song[]>) {
  const store = catalog ? await storefront(token, signal) : undefined;
  const read = poolReader(token, signal);
  const categories = (["artists", "playlists", "albums"] as const).filter(category =>
    criteria[category].length && (catalog || category !== "artists"));
  const [library, groups] = await Promise.all([
    catalog ? [] : readLibrary(),
    Promise.all(categories.map(async category =>
      uniqueSongs((await Promise.all(criteria[category].map(resource => resourceTracks(resource, store, read)))).flat())))
  ]);
  let pool: Song[];
  if (groups.length) {
    const otherGroups = groups.slice(1).map(group => new Set(group.map(songKey)));
    pool = groups[0].filter(song => otherGroups.every(group => group.has(songKey(song))));
  } else if (!catalog) {
    pool = library;
  } else {
    if (!criteria.genres.length) throw Error("Choose an artist, genre, playlist, or album to build a catalog pool.");
    const tracks: Song[] = [];
    for (const genre of criteria.genres) {
      const query = new URLSearchParams({ types: "songs", genre: genre.id, limit: "200" });
      let next: string | undefined = "/v1/catalog/" + store + "/charts?" + query;
      const visited = new Set<string>();
      while (next) {
        if (visited.has(next)) throw Error("Apple returned a repeated chart page.");
        visited.add(next);
        const charts = await request(next, token, signal);
        const chart = charts.results?.songs?.[0];
        if (!chart || !Array.isArray(chart.data)) throw Error("Unexpected Apple chart.");
        tracks.push(...onlySongs(chart.data));
        next = chart.next;
      }
    }
    pool = tracks;
  }
  if (!catalog) {
    if (groups.length) {
      const keys = new Set(pool.map(songKey));
      pool = library.filter(song => keys.has(songKey(song)));
    }
    if (criteria.artists.length) {
      const names = new Set(criteria.artists.map(artist => artist.attributes.name.toLocaleLowerCase()));
      pool = pool.filter(song => names.has(song.attributes.artistName.toLocaleLowerCase()));
    }
  }
  if (criteria.genres.length) {
    const genres = new Set(criteria.genres.map(item => item.attributes.name.toLocaleLowerCase()));
    pool = pool.filter(song => song.attributes.genreNames?.some(genre => genres.has(genre.toLocaleLowerCase())));
  }
  return uniqueSongs(pool);
}
