import { appName } from "./branding";

export type Kit = {
  readonly currentPlaybackTime: number;
  readonly currentPlaybackDuration: number;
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
  interface Window { MusicKit?: { PlaybackStates: Record<string, number>; configure(options: object): Promise<Kit> } }
}
export type Song = {
  id: string;
  type: "library-songs" | "songs";
  attributes: { name: string; artistName: string; artwork?: { url: string }; genreNames?: string[]; albumName?: string; releaseDate?: string; composerName?: string; playParams?: { catalogId?: string } };
  relationships?: { artists?: { data: { id: string }[] } };
};
let credentials: { token: string; expiresAt: number } | undefined;
async function developerToken() {
  if (credentials && credentials.expiresAt * 1000 > Date.now() + 60000) return credentials.token;
  const response = await fetch("/api/developer-token", { method: "POST", cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  credentials = data;
  return data.token as string;
}

let configuration: Promise<Kit> | undefined;
export function prepare() {
  configuration ??= (async () => {
    if (!window.isSecureContext) throw Error("Open this app using private HTTPS on iPhone or localhost on your PC.");
    if (!window.MusicKit) throw Error("Apple MusicKit is unavailable. Check your connection and reload.");
    return window.MusicKit.configure({ developerToken: await developerToken(), app: { name: appName, build: "1" } });
  })().catch(error => { configuration = undefined; throw error });
  return configuration;
}

export class AppleError extends Error {
  constructor(public status: number, public operation?: string) { super("Apple Music request failed"); }
}

export async function authHeaders(userToken: string) {
  return { Authorization: "Bearer " + await developerToken(), "Music-User-Token": userToken };
}
