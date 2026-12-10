import { backendFetch } from "./backend";
import { appName } from "./branding";
import type { DownloadedLibrary } from "./downloads";

type WebKitPlayer = {
  readonly currentPlaybackTime: number;
  readonly currentPlaybackDuration: number;
  readonly isAuthorized: boolean;
  readonly musicUserToken?: string;
  authorize(): Promise<string>;
  unauthorize(): Promise<void>;
  setQueue(options: { song: string }): Promise<unknown>;
  seekToTime(seconds: number): Promise<unknown>;
  play(): Promise<unknown>;
  pause(): Promise<unknown>;
  addEventListener(name: string, handler: (event: {state: number}) => void): void;
  removeEventListener(name: string, handler: (event: {state: number}) => void): void;
};
declare global {
  interface Window { MusicKit?: { PlaybackStates: Record<string, number>; configure(options: object): Promise<WebKitPlayer> } }
}
export type Song = {
  id: string;
  type: "library-songs" | "songs";
  attributes: { name: string; artistName: string; artwork?: { url: string }; genreNames?: string[]; albumName?: string; releaseDate?: string; composerName?: string; playParams?: { catalogId?: string } };
  relationships?: { artists?: { data: { id: string }[] } };
};
export type MusicAccess = (url: URL, init: RequestInit) => Promise<Response>;
export type PlaybackState = "playing" | "paused" | "ended";
export type QueueItem = {song: string; library?: boolean; title?: string; artist?: string; key?: string};
export interface MusicPlayer {
  readonly currentPlaybackTime: number;
  readonly currentPlaybackDuration: number;
  authorize(): Promise<MusicAccess>;
  /**
   * Reconnects without asking when the listener is still signed in to Apple Music from an earlier
   * visit; otherwise resolves to undefined and the listener connects as usual.
   */
  restore?(): Promise<MusicAccess | undefined>;
  unauthorize(): Promise<void>;
  /** title and artist let native players fall back to a downloaded copy when offline. key identifies the song in snapshots. */
  setQueue(options: QueueItem): Promise<unknown>;
  play(): Promise<unknown>;
  pause(): Promise<unknown>;
  seekToTime(seconds: number): Promise<unknown>;
  /** current: on native players, the key of the song playing, which changes when the player moves on by itself. */
  subscribe(handler: (state: PlaybackState, current?: string) => void): () => void;
  /**
   * Native players only: songs to play after the current one, replacing any queued before. The
   * player continues through them by itself while the app is suspended (phone locked or app closed).
   */
  setUpcoming?(songs: QueueItem[]): Promise<unknown>;
  /** Native players only: songs and playlists downloaded to this device. */
  downloadedLibrary?(): Promise<DownloadedLibrary>;
}
let credentials: { token: string; expiresAt: number } | undefined;
async function developerToken() {
  if (credentials && credentials.expiresAt * 1000 > Date.now() + 60000) return credentials.token;
  const response = await backendFetch("/api/developer-token", { method: "POST", cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  credentials = data;
  return data.token as string;
}

function access(user: string): MusicAccess {
  return async (url, init) => {
    if (url.origin !== "https://api.music.apple.com") throw Error("Unexpected Apple URL.");
    const headers = new Headers(init.headers);
    headers.set("Authorization", "Bearer " + await developerToken());
    headers.set("Music-User-Token", user);
    const timeout = AbortSignal.timeout(30000);
    return fetch(url, {...init, headers, redirect:"error", cache:"no-store",
      signal:init.signal ? AbortSignal.any([init.signal, timeout]) : timeout});
  };
}

let configuration: Promise<MusicPlayer> | undefined;
export function prepare() {
  configuration ??= (async () => {
    if (!window.isSecureContext) throw Error("Open this app using private HTTPS on iPhone or localhost on your PC.");
    if (!window.MusicKit) throw Error("Apple MusicKit is unavailable. Check your connection and reload.");
    const sdk = window.MusicKit;
    const kit = await sdk.configure({ developerToken: await developerToken(), app: { name: appName, build: "1" } });
    return {
      get currentPlaybackTime() { return kit.currentPlaybackTime; },
      get currentPlaybackDuration() { return kit.currentPlaybackDuration; },
      setQueue: ({song}) => kit.setQueue({song}),
      play: () => kit.play(),
      pause: () => kit.pause(),
      seekToTime: seconds => kit.seekToTime(seconds),
      unauthorize: () => kit.unauthorize(),
      async authorize() {
        const user = await kit.authorize();
        if (!user) throw Error("Apple Music authorization was cancelled.");
        return access(user);
      },
      // MusicKit keeps the listener's sign-in between visits, so no sign-in window is needed.
      restore: async () => kit.isAuthorized && kit.musicUserToken ? access(kit.musicUserToken) : undefined,
      subscribe(handler) {
        const states = sdk.PlaybackStates;
        const changed = ({state}: {state:number}) => handler(
          state === states.playing ? "playing" : state === states.completed || state === states.ended ? "ended" : "paused"
        );
        kit.addEventListener("playbackStateDidChange", changed);
        return () => kit.removeEventListener("playbackStateDidChange", changed);
      }
    } satisfies MusicPlayer;
  })().catch(error => { configuration = undefined; throw error });
  return configuration;
}

export class AppleError extends Error {
  constructor(public status: number, public operation?: string) { super("Apple Music request failed"); }
}
