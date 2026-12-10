import { invoke } from "@tauri-apps/api/core";
import type { MusicAccess, MusicPlayer, PlaybackState } from "../lib/music";
import type { DownloadedLibrary } from "../lib/downloads";

async function call<T>(name: string, args?: Record<string, unknown>) {
  try { return await invoke<T>("plugin:apple-music|" + name, args); }
  catch (error) {
    if (error instanceof Error) throw error;
    if (typeof error === "string") throw new Error(error);
    if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
      throw new Error(error.message);
    }
    throw new Error("Apple Music could not complete the request.");
  }
}

function access(): MusicAccess {
  return async (url, init) => {
    init.signal?.throwIfAborted();
    const result = await call<{status:number; body:string}>("request", {url:url.href, method:init.method ?? "GET", body:init.body ?? null});
    init.signal?.throwIfAborted();
    return new Response(result.body || null, {status:result.status});
  };
}

// Set while the listener is connected, so the app reconnects by itself the next time it opens.
const connectedKey = "distillate:apple-music-connected";

export function iosPlayer(): MusicPlayer {
  let time = 0;
  let duration = 0;
  let revision = 0;
  return {
    get currentPlaybackTime() { return time; },
    get currentPlaybackDuration() { return duration; },
    async authorize() {
      await call("authorize");
      localStorage.setItem(connectedKey, "1");
      return access();
    },
    // Once Apple Music access is granted, asking again returns at once without showing anything.
    async restore() {
      if (!localStorage.getItem(connectedKey)) return undefined;
      try { return await this.authorize(); }
      catch { return undefined; }
    },
    unauthorize: async () => {
      localStorage.removeItem(connectedKey);
      await call<void>("disconnect");
    },
    downloadedLibrary: () => call<DownloadedLibrary>("downloads"),
    async setQueue({song, library = false, title, artist, key}) {
      revision++;
      const result = await call<{duration:number}>("load", {song, library, title:title ?? null, artist:artist ?? null, key:key ?? null});
      duration = result.duration;
      time = 0;
      revision++;
    },
    setUpcoming: songs => call("upcoming", {items:songs.map(({song, library = false, title, artist, key}) =>
      ({song, library, title:title ?? null, artist:artist ?? null, key:key ?? null}))}),
    play: () => call("play"),
    pause: () => call("pause"),
    seekToTime: seconds => call("seek", {seconds}),
    subscribe(listener) {
      let live = true;
      let fetching = false;
      let last = "";
      async function sample() {
        if (!live || fetching) return;
        fetching = true;
        const version = revision;
        try {
          const frame = await call<{time:number; duration:number; state:PlaybackState; current?: string}>("snapshot");
          if (!live || version !== revision) return;
          time = frame.time;
          duration = frame.duration;
          const key = version + ":" + frame.state + ":" + (frame.current ?? "");
          if (key !== last) { last = key; listener(frame.state, frame.current || undefined); }
        } catch { /* The webview may be suspended. Resample on foreground. */ }
        finally { fetching = false; }
      }
      const timer = window.setInterval(sample, 350);
      document.addEventListener("visibilitychange", sample);
      return () => { live = false; clearInterval(timer); document.removeEventListener("visibilitychange", sample); };
    }
  };
}
