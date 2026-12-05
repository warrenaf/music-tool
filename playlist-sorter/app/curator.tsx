"use client";

import { useEffect, useRef, useState } from "react";
import { AppleError, type Kit, type Song } from "../lib/music";
import { picks, skipFeedback, surprise, type Feedback } from "../lib/curator";
import OutputDialog from "./output-dialog";
import WritingDrawer from "./writing-drawer";
import SeekBar from "./seek-bar";
import QueueDialog from "./queue-dialog";
import { listSessions, loadSession, saveSession, type SavedSession, type Session } from "../lib/sessions";
import { addToOutput, outputContains, outputPlaylists, searchSources, sessionPool, songKey, type SourceCategory, type Resource } from "../lib/pool";

const sourceLabels = {playlists: "Playlists", artists: "Artists", albums: "Albums", songs: "Songs"};
const sourceTypes = Object.keys(sourceLabels) as SourceCategory[];
const key = (source: Resource) => source.type + "/" + source.id;

const outputKey = "sleevenote:output";
type Output = {id: string; name: string};
const outputTrackKey = (track: Song, playlistId: string) => JSON.stringify([playlistId, songKey(track)]);

function readOutput(): Output | undefined {
  try {
    const output = JSON.parse(localStorage.getItem(outputKey) ?? "null");
    if (typeof output?.id === "string" && typeof output.name === "string") return output;
  } catch { /* Browser storage may be unavailable. */ }
}

export default function Curator({player, token, onAuthorizationError}: {player: Kit; token: string; onAuthorizationError: () => void}) {
  const [output, setOutput] = useState(readOutput);
  const [outputPicker, setOutputPicker] = useState<{playlists: Resource[]; track?: Song}>();
  const [added, setAdded] = useState(() => new Set<string>());
  const [existingTrack, setExistingTrack] = useState<string>();
  const [sources, setSources] = useState<Resource[]>([]);
  const [scope, setScope] = useState("library");
  const [categories, setCategories] = useState<SourceCategory[]>(["playlists"]);
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<Resource[]>([]);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [playing, setPlaying] = useState(false);
  const [editor, setEditor] = useState<"note" | "direction">();
  const [queueOpen, setQueueOpen] = useState(false);
  const [saved, setSaved] = useState<SavedSession[]>();
  const savedId = useRef<string | undefined>(undefined);
  const resumePosition = useRef(0);
  const [session, setSession] = useState<Session>();
  const latest = useRef<Session | undefined>(undefined);
  const controller = useRef<AbortController | null>(null);
  const loaded = useRef("");
  const [finished, setFinished] = useState("");
  function commit(next: Session) { latest.current = next; setSession(next); }

  async function run(status: string, work: (signal: AbortSignal) => Promise<void>) {
    if (controller.current) return;
    const control = new AbortController();
    controller.current = control;
    setBusy(status); setMessage("");
    try { await work(control.signal); }
    catch (err) {
      if (!control.signal.aborted && err instanceof AppleError && [401,403].includes(err.status)) onAuthorizationError();
      else if (!control.signal.aborted) setMessage(err instanceof Error ? err.message : "Could not complete this action.");
    } finally {
      controller.current = null;
      if (!control.signal.aborted) setBusy("");
    }
  }

  useEffect(() => {
    const states = window.MusicKit?.PlaybackStates;
    const changed = ({state}: {state: number}) => {
      if (!loaded.current || !states) return;
      if (state === states.completed || state === states.ended) {
        setFinished(loaded.current);
        setPlaying(false);
      } else if (state === states.playing) setPlaying(true);
      else setPlaying(false);
    };
    player.addEventListener("playbackStateDidChange", changed);
    return () => {
      player.removeEventListener("playbackStateDidChange", changed);
      controller.current?.abort();
      if (loaded.current) void player.pause().catch(() => {});
    };
  }, [player]);

  async function play(song: Song, signal: AbortSignal) {
    const id = songKey(song);
    if (loaded.current !== id) {
      loaded.current = "";
      await player.setQueue({song: song.attributes.playParams?.catalogId ?? song.id});
      signal.throwIfAborted();
      loaded.current = id;
    }
    try {
      await player.play();
      signal.throwIfAborted();
      if (resumePosition.current > 0) {
        const duration = player.currentPlaybackDuration;
        const position = Number.isFinite(duration) && duration > 0
          ? Math.min(resumePosition.current, duration) : resumePosition.current;
        try { await player.seekToTime(position); }
        catch { setMessage("Playback resumed, but the saved position could not be restored."); }
        resumePosition.current = 0;
      }
      signal.throwIfAborted();
      setPlaying(true);
    } catch {
      throw Error("Playback couldn’t start. Press Play to retry this track.");
    }
  }

  async function switchTrack(next: Session, signal: AbortSignal, autoplay = true) {
    if (loaded.current) await player.pause();
    signal.throwIfAborted();
    loaded.current = "";
    resumePosition.current = 0;
    setPlaying(false);
    setFinished("");
    commit(next);
    if (next.current && autoplay) await play(next.current, signal);
  }

  async function advance(outcome: Feedback["listen"], signal: AbortSignal) {
    const old = latest.current;
    if (!old) return;
    const index = old.feedback.findIndex(item => item.song === old.current);
    const following = index >= 0 ? old.feedback[index + 1]?.song : undefined;
    if (following && !old.manual.length) {
      await switchTrack({...old, current:following}, signal);
      return;
    }

    const feedback = old.feedback.map((item, position) =>
      position === index && !following ? {...item, listen: outcome} : item);
    const [manual, ...remaining] = old.manual;
    if (manual) {
      const current = {...manual};
      const seen = new Set(old.seen).add(songKey(current));
      feedback.push({song:current, queued:true});
      await switchTrack({...old, current, feedback, seen, manual:remaining}, signal);
      return;
    }
    const ranked = await picks(old.pool, old.seen, old.prompt, feedback, signal);
    const mystery = old.mystery && await surprise(old.pool, old.seen, old.prompt, feedback,
      [...ranked.map(pick => pick.song), ...old.queue, ...(old.current ? [old.current] : [])], token, signal);
    const pick = mystery || ranked.shift();
    const current = pick?.song;
    const seen = new Set(old.seen);
    if (current && !seen.has(songKey(current))) {
      seen.add(songKey(current));
      feedback.push({song:current, vibe:pick?.vibe});
    }
    await switchTrack({...old, current, seen, feedback, queue:ranked.map(pick => pick.song)}, signal);
    if (old.mystery && !mystery) setMessage("No matching mystery track was found outside your pool.");
    else if (!current) setMessage("You’ve heard every song in this pool. Choose a mystery track or start a new session.");
  }

  function previous() {
    if (!session) return;
    const index = session.current ? session.feedback.findIndex(item => item.song === session.current) : session.feedback.length;
    const track = session.feedback[index - 1]?.song;
    if (track) void run("Returning to previous track…", signal => switchTrack({...session, current:track}, signal, playing));
  }

  useEffect(() => {
    if (!finished || busy || outputPicker || queueOpen || editor) return;
    setFinished("");
    if (finished === loaded.current && latest.current?.current && finished === songKey(latest.current.current)) {
      void run("Choosing the next track…", signal => advance("completed", signal));
    }
  }, [finished, busy, outputPicker, queueOpen, editor]);

  function start() {
    void run("Building your pool and choosing tracks…", async signal => {
      const pool = await sessionPool(sources, token, signal);
      const [first, ...queue] = await picks(pool, new Set(), prompt.trim(), [], signal);
      if (!first) throw Error("These sources contain no songs. Choose another source.");
      signal.throwIfAborted();
      if (loaded.current) await player.pause();
      loaded.current = ""; setPlaying(false);
      const current = first.song;
      commit({pool, prompt:prompt.trim(), seen:new Set([songKey(current)]), feedback:[{song:current, vibe:first.vibe}], current, queue:queue.map(pick => pick.song), manual:[]});
      await play(current, signal);
    });
  }

  function newSession() {
    void run("Ending session…", async signal => {
      if (loaded.current) await player.pause();
      signal.throwIfAborted();
      loaded.current = "";
      latest.current = undefined;
      savedId.current = undefined;
      resumePosition.current = 0;
      setPlaying(false);
      setFinished("");
      setSession(undefined);
    });
  }

  function save() {
    if (!session) return;
    void run("Saving session…", async () => {
      const id = savedId.current ?? crypto.randomUUID();
      const playhead = session.current && loaded.current === songKey(session.current)
        ? player.currentPlaybackTime : resumePosition.current;
      const position = Number.isFinite(playhead) ? Math.max(0, playhead) : 0;
      const summary = await saveSession(id, {session, sources, categories, scope, term, prompt, position});
      savedId.current = id;
      setSaved(previous => [summary, ...(previous ?? []).filter(item => item.id !== id)]);
      setMessage("Session saved.");
    });
  }

  function showSaved() {
    void run("Loading saved sessions…", async () => setSaved(await listSessions()));
  }

  function restore(id: string) {
    void run("Restoring session…", async signal => {
      const snapshot = await loadSession(id);
      if (!snapshot) throw Error("This saved session could not be found.");
      await switchTrack(snapshot.session, signal, false);
      resumePosition.current = snapshot.position;
      savedId.current = id;
      setSources(snapshot.sources);
      setCategories(snapshot.categories);
      setScope(snapshot.scope);
      setTerm(snapshot.term);
      setResults([]);
      setPrompt(snapshot.prompt);
    });
  }

  function revise(instructions: string, change?: Pick<Feedback, "rating" | "note">) {
    if (!session) return;
    void run("Updating your queue…", async signal => {
      const feedback = session.feedback.map(item => change && item.song === session.current ? {...item, ...change} : item);
      const queue = await picks(session.pool, session.seen, instructions, feedback, signal);
      signal.throwIfAborted();
      commit({...session, feedback, prompt:instructions, queue:queue.map(pick => pick.song)});
      if (!change) setPrompt(instructions);
      setEditor(undefined);
      if (change?.note) setMessage("Feedback submitted.");
    });
  }

  function toggleMystery() {
    if (!session || controller.current) return;
    commit({...session, mystery:!session.mystery});
    if (!session.current && !session.mystery) {
      void run("Finding a mystery track…", signal => advance(undefined, signal));
    }
  }

  function chooseOutput(track?: Song) {
    void run("Loading output playlists…", async signal => {
      const playlists = await outputPlaylists(token, signal);
      signal.throwIfAborted();
      setOutputPicker({playlists, track});
    });
  }

  function addTrack(track: Song, destination: Output) {
    void run("Adding track…", async signal => {
      const trackId = outputTrackKey(track, destination.id);
      if (added.has(trackId)) return;
      const didAdd = await addToOutput(track, destination.id, token, signal);
      setAdded(previous => new Set(previous).add(trackId));
      setMessage(didAdd ? "Added to " + destination.name + "." : "Already in " + destination.name + ".");
    });
  }

  function setDefault(playlist: Resource) {
    const destination = {id:playlist.id, name:playlist.attributes.name};
    const track = outputPicker?.track;
    try { localStorage.setItem(outputKey, JSON.stringify(destination)); }
    catch { /* Keep the selection in memory if browser storage is unavailable. */ }
    setOutput(destination);
    setOutputPicker(undefined);
    if (track) addTrack(track, destination);
  }

  const heading = useRef<HTMLHeadingElement>(null);
  const inSession = !!session;
  useEffect(() => { heading.current?.focus(); }, [inSession]);

  const disabled = !!busy || !!outputPicker || queueOpen;
  const track = session?.current;
  const playlistId = output?.id;
  const trackId = track && playlistId ? outputTrackKey(track, playlistId) : undefined;
  const savedThisSession = !!trackId && added.has(trackId);
  const alreadyAdded = !!trackId && (savedThisSession || existingTrack === trackId);
  useEffect(() => {
    if (!track || !playlistId || !trackId || savedThisSession) return;
    const check = new AbortController();
    void outputContains(track, playlistId, token, check.signal).then(exists => {
      if (!check.signal.aborted) setExistingTrack(exists ? trackId : undefined);
    }).catch(() => {
      // Adding a track rechecks membership and reports any error.
    });
    return () => check.abort();
  }, [track, playlistId, trackId, token, savedThisSession]);

  const feedback = session?.feedback.find(item => item.song === track);
  const rating = feedback?.rating;
  const artwork = track?.attributes.artwork?.url?.replace("{w}", "480").replace("{h}", "480");
  const hasPrevious = !!session && (track ? session.feedback.findIndex(item => item.song === track) > 0 : !!session.feedback.length);
  return <div className="curator" data-playing={playing}>
    <button className="secondary icon-button output-settings" aria-label={output ? "Change output" : "Output"}
      title={output ? "Change output: " + output.name : "Output"} disabled={disabled} onClick={() => chooseOutput()}>
      <span aria-hidden="true">⚙︎</span>
    </button>
    {!session ? <section className="panel pool-panel">
      <h1 ref={heading} tabIndex={-1}>Song pool</h1>
      <div className="pool-sources">
      <label className="field">Search in<select disabled={disabled} value={scope} onChange={e => {setScope(e.target.value); setResults([]);}}>
        <option value="library">My library</option><option value="catalog">Apple Music catalog</option></select></label>
      <fieldset className="source-types">
        <legend>Source types</legend>
        <div className="source-fields">{sourceTypes.map(type => <label className="scope" key={type}>
          <input type="checkbox" checked={categories.includes(type)} disabled={disabled} onChange={e => {
            const checked = e.target.checked;
            setCategories(previous => checked ? [...previous, type] : previous.filter(item => item !== type));
            setResults([]);
          }} />{sourceLabels[type]}
        </label>)}</div>
      </fieldset>
      <form className="criteria-search" onSubmit={e => {
        e.preventDefault();
        if (!categories.length || !term.trim()) return;
        void run("Searching…", async signal => {
          const matches = await searchSources(categories, term.trim(), scope === "catalog", token, signal);
          signal.throwIfAborted();
          setResults(matches); if (!matches.length) setMessage("No sources matched that search.");
        });
      }}>
        <label className="field">Source name<input type="search" value={term} disabled={disabled} onChange={e => {setTerm(e.target.value); setResults([]);}} /></label>
        <button className="secondary" disabled={disabled || !categories.length || !term.trim()}>Search</button>
      </form>
      <ul className="scroll-list" aria-label="Source search results">{results.map(item => <li key={key(item)}><label>
        <input type="checkbox" checked={sources.some(source => key(source) === key(item))} disabled={disabled} onChange={e => {
          const checked = e.target.checked;
          setSources(previous => checked ? [...previous, item] : previous.filter(source => key(source) !== key(item)));
        }} />
        <span>{item.attributes.name}<small>{[sourceLabels[item.type.replace(/^library-/, "") as SourceCategory],
          item.attributes.artistName, item.type.startsWith("library-") ? "My library" : "Catalog"].filter(Boolean).join(" · ")}</small></span>
      </label></li>)}</ul>
      {!!sources.length && <><h3>Selected sources</h3><div className="chips">{sources.map(item =>
        <button className="secondary" key={key(item)} disabled={disabled} aria-label={"Remove " + item.attributes.name} onClick={() => setSources(sources.filter(source => key(source) !== key(item)))}>{item.attributes.name} ×</button>)}</div></>}
      </div>
      <label className="field pool-direction">What do you want to hear?<textarea value={prompt} maxLength={1000} rows={3} placeholder="Warm acoustic songs for a quiet evening, without heavy drums" onChange={e => setPrompt(e.target.value)} /></label>
      <div className="song-navigation"><button disabled={disabled || !sources.length || !prompt.trim()} onClick={start}>Start listening</button>
        <button className="secondary" disabled={disabled} onClick={showSaved}>Saved sessions</button></div>
      {saved && <ul className="scroll-list" aria-label="Saved sessions">
        {saved.map(item => <li key={item.id}><button className="secondary queue-result" disabled={disabled} onClick={() => restore(item.id)}>
          {item.title}<small>{new Date(item.savedAt).toLocaleString()}</small>
        </button></li>)}
        {!saved.length && <li>No saved sessions yet.</li>}
      </ul>}
    </section> : <section className="panel found-song" aria-label="Playback">
      <p className="eyebrow">{session.pool.length} songs in pool</p>
      <div className="track-title">
        <h1 ref={heading} tabIndex={-1}>{session.current?.attributes.name ?? "Pool complete"}</h1>
        {session.current && <p>{session.current.attributes.artistName}</p>}
      </div>
      {artwork?.startsWith("https://") && <img key={artwork} className="track-art" src={artwork} width={240} height={240}
        alt="" onError={event => { event.currentTarget.hidden = true; }} />}
      {track && <SeekBar key={"seek:" + songKey(track)} player={player} active={loaded.current === songKey(track)} initialPosition={resumePosition.current} disabled={disabled}
        onSeek={seconds => void run("Seeking…", async () => { await player.seekToTime(seconds); })} />}
      <div className="playback-controls">
        <button className="secondary icon-button" aria-label="Previous track" title="Previous track"
          disabled={disabled || !hasPrevious} onClick={previous}><span aria-hidden="true">⏮︎</span></button>
        <button className="icon-button" aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause" : "Play"}
          disabled={disabled || !track} onClick={() => {
            if (!track) return;
            void run("Updating playback…", async signal => {
              if (playing) { await player.pause(); setPlaying(false); }
              else await play(track, signal);
            });
          }}><span aria-hidden="true">{playing ? "❚❚" : "▶"}</span></button>
        <button className="secondary icon-button" aria-label="Skip" title="Skip" disabled={disabled || !track} onClick={() => {
          if (!track) return;
          const listen = loaded.current === songKey(track)
            ? skipFeedback(player.currentPlaybackTime, player.currentPlaybackDuration) : "skipped";
          void run("Choosing the next track…", signal => advance(listen, signal));
        }}><span aria-hidden="true">⏭︎</span></button>
      </div>
      <div className="playback-controls track-actions">
        <button className="secondary icon-button" aria-label="Mystery tracks" title="Mystery tracks"
          aria-pressed={!!session.mystery} disabled={disabled} onClick={toggleMystery}><span aria-hidden="true">?</span></button>
        <button className="secondary icon-button" aria-label="Queue songs" title="Queue songs" disabled={disabled}
          onClick={() => { setMessage(""); setQueueOpen(true); }}><span aria-hidden="true">≡</span></button>
        <button className="secondary icon-button" aria-label={alreadyAdded ? "Already in playlist" : "Add to playlist"}
          title={alreadyAdded ? "Already in " + output?.name : output ? "Add to " + output.name : "Add to playlist"}
          disabled={disabled || !track || alreadyAdded} onClick={() => {
            if (!track) return;
            if (output) addTrack(track, output);
            else chooseOutput(track);
          }}><span aria-hidden="true">{alreadyAdded ? "✓" : "+"}</span></button>
      </div>
      {track && <div className="rating" role="group" aria-label="Song rating">{Array.from({length:10}, (_,i) => i + 1).map(n =>
        <button className="secondary" key={n} disabled={disabled} aria-label={"Rate " + n + " out of 10"} aria-pressed={rating === n} onClick={() => revise(session.prompt, {rating:n})}>{n}</button>)}</div>}
      <div className="drawer-keys">
        {track && rating !== undefined && <button className="secondary" disabled={disabled} onClick={() => {
          setMessage(""); setEditor("note");
        }}>Rating note</button>}
        <button className="secondary" disabled={disabled} onClick={() => { setMessage(""); setEditor("direction"); }}>Listening direction</button>
      </div>
      {editor && <WritingDrawer title={editor === "note" ? "Rating note" : "Listening direction"} label={editor === "note" ? "Why did you give this rating?" : "What do you want to hear?"}
        initial={editor === "note" ? feedback?.note ?? "" : session.prompt} busy={!!busy} message={busy || message}
        submitLabel={editor === "note" ? "Submit feedback" : "Update direction"} limit={editor === "note" ? 500 : 1000}
        onClose={() => setEditor(undefined)} onSubmit={text => editor === "note" ? revise(session.prompt, {note:text}) : revise(text)} />}
    </section>}
    <div role="status" className="notice">{busy || message}</div>
    {outputPicker && <OutputDialog playlists={outputPicker.playlists} current={output?.id} addTrack={!!outputPicker.track}
      onSave={setDefault} onClose={() => setOutputPicker(undefined)} />}
    {session && queueOpen && <QueueDialog queue={session.manual} current={track} busy={!!busy} message={busy || message}
      onSearch={(query, catalog, update) => void run("Searching songs…", async signal => {
        const matches = await searchSources(["songs"], query, catalog, token, signal);
        update(matches);
        if (!matches.length) setMessage("No songs matched that search.");
      })}
      onAdd={item => {
        const song = item as Song;
        const current = latest.current;
        if (!current || [current.current, ...current.manual].some(entry => entry && songKey(entry) === songKey(song))) return;
        commit({...current, manual:[...current.manual, song]});
      }}
      onRemove={song => commit({...session, manual:session.manual.filter(item => songKey(item) !== songKey(song))})}
      onClose={() => {
        setQueueOpen(false);
        if (!session.current && session.manual.length) void run("Playing queued track…", signal => advance(undefined, signal));
      }} />}
    {session && <div className="session-actions">
      <button className="secondary" disabled={disabled} onClick={newSession}>Start a new session</button>
      <button className="secondary" disabled={disabled} onClick={save}>Save session</button>
    </div>}
  </div>;
}
