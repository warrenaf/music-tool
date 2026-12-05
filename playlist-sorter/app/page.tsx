"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { AppleError, prepare, savePlaylist, UnknownSave, type Song } from "../lib/music";
import PoolControls from "./pool-controls";
import { allPages, songKey, type Resource } from "../lib/pool";

const saveStatus = {
  existing: "Already in playlist",
  added: "Added and verified in Apple Music",
  pending: "Apple accepted the add. The song isn’t visible in the playlist yet.",
  unknown: "Add could not be confirmed. Check the playlist before trying again."
};
type SaveStatus = keyof typeof saveStatus;

export default function Sorter() {
  const kit = useRef<Awaited<ReturnType<typeof prepare>> | null>(null);
  const user = useRef("");
  const lock = useRef(false);
  const [ready, setReady] = useState(false);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [song, setSong] = useState<Song>();
  const [targets, setTargets] = useState<string[]>([]);
  const [outcomes, setOutcomes] = useState<Record<string, string>>({});
  const completed = useRef(new Map<string, SaveStatus>());
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(1);
  const queued = useRef(false);
  const [setupError, setSetupError] = useState(false);
  const [outputs, setOutputs] = useState<Resource[]>([]);
  const [history, setHistory] = useState<Song[]>([]);
  const [position, setPosition] = useState(-1);

  useEffect(() => {
    let active = true;
    async function setup() {
      try {
        const instance = await prepare();
        if (active) {
          kit.current = instance;
          if (Number.isFinite(instance.volume)) setVolume(instance.volume);
          setReady(true); setSetupError(false); setNotice("");
        }
      } catch (error) {
        if (active) {
          setSetupError(true);
          setNotice(error instanceof Error && /^(Check the three|Open this app|Use localhost)/.test(error.message)
            ? error.message : "Could not prepare Apple Music. Check your connection and MusicKit settings, then reload.");
        }
      }
    }
    document.addEventListener("musickitloaded", setup);
    if (window.MusicKit) void setup();
    return () => { active = false; document.removeEventListener("musickitloaded", setup); };
  }, []);

  async function run(stage: string, action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(stage);
    setNotice("");
    try { await action(); }
    catch (error) {
      if (error instanceof AppleError && [401, 403].includes(error.status)) {
        user.current = "";
        setConnected(false);
        setSong(undefined); setTargets([]); setOutcomes({}); setOutputs([]); setPlaying(false);
        setHistory([]); setPosition(-1);
        queued.current = false;
        try { await kit.current?.unauthorize(); } catch { /* Reconnect on the next user gesture. */ }
        setNotice("Apple Music authorization expired or access was denied. Connect again with your subscriber account. If this persists, reload and check your MusicKit settings.");
      } else if (error instanceof Error && error.name === "AbortError") setNotice("Song search cancelled.");
      else if (error instanceof AppleError) {
        const context = error.operation ? " while " + error.operation : "";
        setNotice(error.status === 404
          ? "Apple Music could not find the requested content" + context + " (404). Try refreshing your playlists or selecting the filter again."
          : "Apple Music returned " + error.status + context + ". Try again.");
      }
      else if (stage === "connect") setNotice("Sign-in did not finish. If you closed or cancelled it, tap Connect again. Allow the Apple sign-in window to open.");
      else if (stage === "playback") setNotice("Apple Music could not play this song in your browser. Try again or find another song.");
      else setNotice("Could not reach Apple Music or prepare credentials. Check your connection and server settings, then try again.");
    } finally { lock.current = false; setBusy(""); }
  }

  function connect() {
    void run("connect", async () => {
      if (!kit.current) return;
      // Keep authorize directly in the tap handler's call stack for Safari.
      const token = await kit.current.authorize();
      if (!token) throw Error();
      user.current = token;
      setConnected(true);
    });
  }

  async function showSong(next: Song | undefined) {
    if (queued.current) await kit.current?.pause();
    queued.current = false;
    setPlaying(false);
    setSong(next);
    setTargets([]);
    setOutcomes({});
    if (!next) setNotice("No songs match your criteria. Try changing the filters.");
  }

  async function found(next: Song | undefined) {
    await showSong(next);
    if (next) {
      setHistory([...history.slice(0, position + 1), next]);
      setPosition(position + 1);
    }
  }

  function move(index: number) {
    if (!history[index]) return;
    void run("playback", async () => {
      await showSong(history[index]);
      setPosition(index);
    });
  }

  function playback() {
    if (!song || !kit.current) return;
    const player = kit.current;
    void run("playback", async () => {
      if (playing) {
        await player.pause();
        setPlaying(false);
        return;
      }
      if (!queued.current) {
        await player.setQueue({ song: song.attributes.playParams?.catalogId ?? song.id });
        queued.current = true;
      }
      await player.play();
      setPlaying(true);
    });
  }

  const outcomeKey = (track: Song, playlistId: string) => JSON.stringify([songKey(track), playlistId]);

  async function playlistHasSong(track: Song, playlistId: string) {
    const tracks = await allPages<Song>("/v1/me/library/playlists/" + encodeURIComponent(playlistId) + "/tracks", user.current);
    return tracks.some(item => item.type === track.type && item.id === track.id ||
      (item.type === "songs" || item.type === "library-songs") && songKey(item) === songKey(track));
  }

  async function verifyAdd(track: Song, playlistId: string) {
    if (!await playlistHasSong(track, playlistId)) return false;
    completed.current.set(outcomeKey(track, playlistId), "added");
    return true;
  }

  function checkPlaylist(track: Song, output: Resource) {
    void run("verify", async () => {
      if (!await verifyAdd(track, output.id)) {
        setNotice("The song is still missing from “" + output.attributes.name + "”. Check again after Apple Music has had time to sync.");
      }
    });
  }

  function save() {
    if (!song || !connected) return;
    const destinations = outputs.filter(item => targets.includes(item.id) && !completed.current.has(outcomeKey(song, item.id)));
    if (!destinations.length) return;
    void run("save", async () => {
      const accepted: Resource[] = [];
      for (const output of destinations) {
        const key = outcomeKey(song, output.id);
        try {
          if (await playlistHasSong(song, output.id)) {
            completed.current.set(key, "existing");
          } else {
            await savePlaylist("", [song], user.current, output.id);
            completed.current.set(key, "pending");
            accepted.push(output);
          }
        } catch (error) {
          if (error instanceof UnknownSave) {
            completed.current.set(key, "unknown");
          } else {
            const status = error instanceof AppleError && [401, 403].includes(error.status)
              ? "Apple denied access. Reconnect if authorization has expired."
              : error instanceof AppleError && error.status === 404
                ? "Apple Music could not find the playlist or song. Refresh your output playlists or find another song."
                : "Could not add. Select this playlist to try again.";
            setOutcomes(previous => ({ ...previous, [output.id]: status }));
          }
        }
      }
      setTargets([]);
      if (accepted.length) {
        setBusy("verify");
        // A read can lag behind the accepted write. Never resend the POST here.
        await new Promise(resolve => setTimeout(resolve, 1000));
        await Promise.allSettled(accepted.map(output => verifyAdd(song, output.id)));
      }
    });
  }

  return <main>
    <Script src="https://js-cdn.music.apple.com/musickit/v3/musickit.js" strategy="afterInteractive"
      onError={() => { setSetupError(true); setNotice("MusicKit could not load. Check your internet connection, then reload."); }} />
    <header><strong className="brand"><i aria-hidden="true">≋</i> Sleevenote</strong><span className="connection"><b className={connected ? "online" : ""} />{connected ? "Connected" : "Disconnected"}</span></header>
    <section className="hero"><div className="hero-copy"><p className="eyebrow">Apple Music workspace</p>
      <h1>Playlist <span>sorter</span></h1><p className="intro">Find a song, listen, and add it to your playlists.</p>
      {!connected && (setupError ? <button onClick={() => location.reload()}>Reload connection</button> :
        <button onClick={connect} disabled={!ready || !!busy}>{busy === "connect" ? "Connecting…" : !ready ? "Preparing Apple Music…" : "Connect Apple Music"}</button>)}</div>
      <div className="nightscape" aria-hidden="true"><div className="disc" /><div className="skyline far" /><div className="skyline near" /></div></section>
    <p className="notice" role="status">{notice}</p>
    {connected && <PoolControls token={() => user.current} busy={!!busy} run={run}
      outputs={outputs} onOutputs={items => { setOutputs(items); setTargets(previous => previous.filter(id => items.some(item => item.id === id))); }}
      onFind={found}>
    {(find, canFind) => (song || position >= 0) && <section className="panel found-song">
      {song && <div className="track-title" aria-live="polite"><h2>{song.attributes.name}</h2><p>{song.attributes.artistName}</p></div>}
      <div className="song-navigation">
        <button className="secondary" onClick={() => move(song ? position - 1 : position)} disabled={!!busy || position < (song ? 1 : 0)}>Previous song</button>
        {song && <button onClick={playback} disabled={!!busy}>{playing ? "Pause" : "Play song"}</button>}
        <button className="secondary" onClick={() => history[position + 1] ? move(position + 1) : find()}
          disabled={!!busy || (!history[position + 1] && !canFind)}>Next song</button>
      </div>
      {song && <>
      <label className="volume-control">Volume <output>{Math.round(volume * 100)}%</output>
        <input type="range" aria-label="Volume" min="0" max="1" step="0.01" value={volume} onChange={e => {
          const level = e.target.valueAsNumber;
          if (kit.current) kit.current.volume = level;
          setVolume(level);
        }} />
      </label>
      <small>On iPhone, use the device volume buttons if the slider has no effect.</small>
      <fieldset>
        <legend>Add to playlists</legend>
        {!outputs.length && <p>Include at least one playlist in the Output playlists settings.</p>}
        <ul>{outputs.map(output => {
          const status = completed.current.get(outcomeKey(song, output.id));
          return <li key={output.id}><label>
            <input type="checkbox" disabled={!!busy || !!status} checked={targets.includes(output.id)}
              onChange={e => setTargets(previous => e.target.checked ? [...previous, output.id] : previous.filter(id => id !== output.id))} />
            <span>{output.attributes.name}<small role="status">{status ? saveStatus[status] : outcomes[output.id]}</small></span>
          </label>
          {(status === "pending" || status === "unknown") && <button className="secondary" disabled={!!busy}
            aria-label={"Check playlist again: " + output.attributes.name} onClick={() => checkPlaylist(song, output)}>Check again</button>}
          </li>;
        })}</ul>
      </fieldset>
      <button onClick={save} disabled={!!busy || !targets.some(id => !completed.current.has(outcomeKey(song, id)))}>
        {busy === "save" ? "Adding…" : busy === "verify" ? "Checking playlists…" : "Add"}
      </button>
      </>}
    </section>}
    </PoolControls>}
  </main>;
}
