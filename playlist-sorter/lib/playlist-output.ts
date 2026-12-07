import type { MusicAccess } from "./music";
import type { Song } from "./music";
import { appendOutputTrack, outputTracks, recordingKey, songKey } from "./pool";

const membershipLifetime = 30_000;
const synchronizationWindow = 60_000;

export type PlaylistDestination = {id: string; name: string};

const catalogId = (song: Song) => song.type === "songs" ? song.id : song.attributes.playParams?.catalogId;
export const playlistTrackKey = (song: Song, playlistId: string) => JSON.stringify([playlistId, recordingKey(song)]);

function indexTracks(songs: Song[]) {
  const ids = new Set<string>();
  const recordings = new Set<string>();
  const unlinkedRecordings = new Set<string>();
  function add(song: Song) {
    const recording = recordingKey(song);
    ids.add(songKey(song));
    ids.add(song.type + "/" + song.id);
    recordings.add(recording);
    if (!catalogId(song)) unlinkedRecordings.add(recording);
  }
  songs.forEach(add);
  return {
    add,
    has(song: Song) {
      return ids.has(songKey(song)) || ids.has(song.type + "/" + song.id)
        || (catalogId(song) ? unlinkedRecordings : recordings).has(recordingKey(song));
    },
  };
}

type PlaylistIndex = ReturnType<typeof indexTracks>;
type Membership = {
  index?: PlaylistIndex;
  expires: number;
  loading?: Promise<PlaylistIndex>;
  writing?: Promise<boolean>;
  recent: {song: Song; expires: number}[];
};

export function createPlaylistOutput(access: MusicAccess | null, signal: AbortSignal) {
  const playlists = new Map<string, Membership>();

  function membership(id: string) {
    const entry = playlists.get(id) ?? {expires:0, recent:[]};
    playlists.set(id, entry);
    return entry;
  }

  function preload(playlistId: string) {
    const entry = membership(playlistId);
    if (entry.loading) return entry.loading;
    if (entry.index && entry.expires > Date.now()) return Promise.resolve(entry.index);

    entry.loading = outputTracks(playlistId, access, signal).then(tracks => {
      const index = indexTracks(tracks);
      // A successful append may take time to appear in Apple's playlist responses.
      entry.recent = entry.recent.filter(item => item.expires > Date.now() && !index.has(item.song));
      entry.recent.forEach(item => index.add(item.song));
      entry.index = index;
      entry.expires = Date.now() + membershipLifetime;
      return index;
    }).finally(() => { entry.loading = undefined; });
    return entry.loading;
  }

  function add(song: Song, playlistId: string) {
    const entry = membership(playlistId);
    const write = async () => {
      const index = await preload(playlistId);
      signal.throwIfAborted();
      if (index.has(song)) return false;
      try {
        await appendOutputTrack(song, playlistId, access, signal);
      } catch (error) {
        // A retry must read Apple's playlist again if the append result was ambiguous.
        entry.expires = 0;
        throw error;
      }
      entry.recent.push({song, expires:Date.now() + synchronizationWindow});
      entry.index?.add(song);
      return true;
    };
    const pending = entry.writing ? entry.writing.then(write, write) : write();
    entry.writing = pending;
    return pending.finally(() => {
      if (entry.writing === pending) entry.writing = undefined;
    });
  }

  return {
    preload,
    add,
    contains(song: Song, playlistId: string) {
      return playlists.get(playlistId)?.index?.has(song) ?? false;
    },
  };
}
