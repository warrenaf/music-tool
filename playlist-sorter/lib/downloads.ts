// Offline mode: on platforms with native MusicKit, Distillate reads music downloaded to the device
// when there is no network. Catalog search, library sync and playlist writes need a connection.
import type { Song } from "./music";
import type { Resource, SourceCategory } from "./pool";

export type DownloadedTrack = {id: string; title: string; artist: string};
export type DownloadedSong = DownloadedTrack & {album?: string; composer?: string; genres?: string[]; releaseDate?: string};
export type DownloadedLibrary = {songs: DownloadedSong[]; playlists: {id: string; name: string; tracks: DownloadedTrack[]}[]};
type Library = {songs: Song[]; playlists: {id: string; name: string; tracks: DownloadedTrack[]}[]};

let loader: (() => Promise<DownloadedLibrary>) | undefined;
let cached: Promise<Library> | undefined;

/** Registers the platform's downloaded-library reader. Pass undefined where none exists. */
export function setDownloadedLibrary(load?: () => Promise<DownloadedLibrary>) {
  loader = load;
  cached = undefined;
}
export const supportsDownloads = () => !!loader;
export const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;
/** True when recommendations should come from downloaded music instead of Apple Music's servers. */
export const usingDownloads = () => supportsDownloads() && isOffline();
/** Forget the snapshot so newly downloaded songs appear. */
export const refreshDownloads = () => { cached = undefined; };

const normalize = (value = "") => value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const trackKey = (artist: string, title: string) => normalize(artist) + "\n" + normalize(title);

function toSong(song: DownloadedSong): Song {
  return {id:song.id, type:"library-songs", attributes:{name:song.title, artistName:song.artist, albumName:song.album,
    genreNames:song.genres?.length ? song.genres : undefined, releaseDate:song.releaseDate, composerName:song.composer}};
}

async function library(signal?: AbortSignal): Promise<Library> {
  if (!loader) throw Error("Downloaded music is available in the iPhone app.");
  const load = loader;
  cached ??= load().then(({songs, playlists}) => ({
    songs:songs.filter(song => song.title && song.artist).map(toSong), playlists
  })).catch(error => { cached = undefined; throw error; });
  signal?.throwIfAborted();
  const result = await cached;
  signal?.throwIfAborted();
  return result;
}

export async function downloadedSongs(signal?: AbortSignal) {
  const {songs} = await library(signal);
  if (!songs.length) throw Error("No downloaded songs were found. Download music in Apple Music to use Distillate offline.");
  return songs;
}

/** Source search across downloaded playlists, artists, albums and songs. */
export async function searchDownloads(categories: SourceCategory[], term: string, signal?: AbortSignal): Promise<Resource[]> {
  const {songs, playlists} = await library(signal);
  const query = normalize(term);
  const matches = (value?: string) => normalize(value).includes(query);
  const results: Resource[] = [];
  if (categories.includes("playlists")) {
    results.push(...playlists.filter(playlist => matches(playlist.name)).slice(0, 25)
      .map(playlist => ({id:playlist.id, type:"library-playlists", attributes:{name:playlist.name}})));
  }
  if (categories.includes("artists")) {
    const artists = new Map(songs.filter(song => matches(song.attributes.artistName))
      .map(song => [normalize(song.attributes.artistName), song.attributes.artistName]));
    results.push(...[...artists.values()].slice(0, 25).map(name => ({id:"downloaded-artist:" + normalize(name), type:"library-artists", attributes:{name}})));
  }
  if (categories.includes("albums")) {
    const albums = new Map(songs.filter(song => song.attributes.albumName && (matches(song.attributes.albumName) || matches(song.attributes.artistName)))
      .map(song => [trackKey(song.attributes.artistName, song.attributes.albumName!), song]));
    results.push(...[...albums.values()].slice(0, 25).map(song => ({id:"downloaded-album:" + trackKey(song.attributes.artistName, song.attributes.albumName!),
      type:"library-albums", attributes:{name:song.attributes.albumName!, artistName:song.attributes.artistName}})));
  }
  if (categories.includes("songs")) {
    results.push(...songs.filter(song => matches(song.attributes.name) || matches(song.attributes.artistName)).slice(0, 25));
  }
  return results;
}

/**
 * Resolves selected sources against downloaded music. Sources chosen online (catalog or cloud library)
 * match by name, so saved sessions keep working offline with whatever has been downloaded.
 */
export async function downloadedPool(sources: Resource[], signal?: AbortSignal) {
  const {songs, playlists} = await library(signal);
  const byId = new Map(songs.map(song => [song.id, song]));
  const byTrack = new Map(songs.map(song => [trackKey(song.attributes.artistName, song.attributes.name), song]));
  const pool = new Map<string, Song>();
  const add = (song?: Song) => { if (song) pool.set(song.id, song); };
  for (const source of sources) {
    const name = normalize(source.attributes.name);
    const artist = normalize(source.attributes.artistName);
    if (source.type.endsWith("playlists")) {
      const playlist = playlists.find(item => item.id === source.id) ?? playlists.find(item => normalize(item.name) === name);
      playlist?.tracks.forEach(track => add(byId.get(track.id) ?? byTrack.get(trackKey(track.artist, track.title))));
    } else if (source.type.endsWith("artists")) {
      songs.filter(song => normalize(song.attributes.artistName) === name).forEach(add);
    } else if (source.type.endsWith("albums")) {
      songs.filter(song => normalize(song.attributes.albumName) === name && (!artist || normalize(song.attributes.artistName) === artist)).forEach(add);
    } else if (source.type.endsWith("songs")) {
      add(byId.get(source.id) ?? byTrack.get(trackKey(source.attributes.artistName ?? "", source.attributes.name)));
    }
  }
  return [...pool.values()];
}
