type Kit = {
  authorize(): Promise<string>;
  unauthorize(): Promise<void>;
  setQueue(options: { song: string }): Promise<unknown>;
  play(): Promise<unknown>;
  pause(): Promise<unknown>;
  volume: number;
};
declare global {
  interface Window { MusicKit?: { configure(options: object): Promise<Kit> } }
}
export type Song = {
  id: string;
  type: "library-songs" | "songs";
  attributes: { name: string; artistName: string; genreNames?: string[]; playParams?: { catalogId?: string } };
  relationships?: { artists?: { data: { id: string }[] } };
};
const apple = "https://api.music.apple.com";
const songsPath = "/v1/me/library/songs";
export const firstPage = songsPath + "?limit=10";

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
    return window.MusicKit.configure({ developerToken: await developerToken(), app: { name: "Sleevenote", build: "1" } });
  })().catch(error => { configuration = undefined; throw error });
  return configuration;
}

export class AppleError extends Error {
  constructor(public status: number, public operation?: string) { super("Apple Music request failed"); }
}

export async function authHeaders(userToken: string) {
  return { Authorization: "Bearer " + await developerToken(), "Music-User-Token": userToken };
}

function pageURL(page: string) {
  const url = new URL(page, apple);
  if (url.origin !== apple || url.pathname !== songsPath) throw Error("Unexpected library page.");
  url.searchParams.set("limit", "10");
  return url;
}

export async function readSongs(page: string, token: string): Promise<{ data: Song[]; next?: string }> {
  const response = await fetch(pageURL(page), { headers: await authHeaders(token), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(25000) });
  if (!response.ok) throw new AppleError(response.status);
  const body = await response.json();
  if (!Array.isArray(body.data) || body.data.some((s: Song) => s?.type !== "library-songs" || !s.id || !s.attributes)) throw Error("Unexpected songs response.");
  if (body.next) pageURL(body.next);
  return body;
}

export class UnknownSave extends Error {}
export async function savePlaylist(name: string, songs: Song[], token: string, destination?: string) {
  const headers = await authHeaders(token);
  try {
    const tracks = { data: songs.map(({ id, type }) => ({ id, type })) };
    const response = await fetch(apple + "/v1/me/library/playlists" + (destination ? "/" + encodeURIComponent(destination) + "/tracks" : ""), {
      method: "POST", headers: { ...headers, "Content-Type": "application/json" },
      redirect: "error", signal: AbortSignal.timeout(30000),
      body: JSON.stringify(destination ? tracks : { attributes: { name, isPublic: false }, relationships: { tracks } })
    });
    if (response.status === (destination ? 204 : 201)) return;
    if (response.status >= 400 && response.status < 500 && response.status !== 408) throw new AppleError(response.status);
    throw new UnknownSave();
  } catch (error) {
    if (error instanceof AppleError) throw error;
    throw new UnknownSave();
  }
}
