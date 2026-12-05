"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AppleError, type Kit, type Song } from "../lib/music";
import { catalogPool, picks, replayTrack, skipFeedback, surprise, type Feedback } from "../lib/curator";
import OutputDialog from "./output-dialog";
import { usePlaylistOutput } from "./use-playlist-output";
import WritingDrawer from "./writing-drawer";
import PlayerPanel from "./player-panel";
import ConfigurationPanel from "./configuration-panel";
import SourcePicker from "./source-picker";
import { Icon } from "./instruments";
import { Workspace } from "./console";
import SessionDialog from "./session-dialog";
import QueueDialog from "./queue-dialog";
import { deleteSession, listSessions, loadSession, renameSession, saveSession, type CatalogSetup, type SavedSession, type Session } from "../lib/sessions";
import { searchSources, sessionPool, recordingKey, songKey, type SourceCategory, type Resource } from "../lib/pool";

import { defaultSettings } from "../lib/recommendation-settings";

const starsKey = "sleevenote:stars";
const defaultCatalogSetup: CatalogSetup = {enabled:false, direction:""};

export default function Curator({player, token, onAuthorizationError, connectionNotice, connection}: {connection: ReactNode; connectionNotice: string; player: Kit | null; token: string; onAuthorizationError: () => void}) {
  const [tab, setTab] = useState<"player" | "configuration" | "management">("player");
  const workspace = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState<"native" | "expanded">();
  const [sourcePicker, setSourcePicker] = useState(false);
  const [catalogSetup, setCatalogSetup] = useState(defaultCatalogSetup);
  const [settings, setSettings] = useState(defaultSettings);
  const [starred, setStarred] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(starsKey) ?? "[]");
      if (Array.isArray(stored)) setStarred(new Set(stored.filter(key => typeof key === "string")));
    } catch { /* Keep favorites available in memory. */ }
  }, []);
  const [title, setTitle] = useState<string>();
  const [sessionDialog, setSessionDialog] = useState<{mode:"save" | "rename"} | {mode:"delete"; item:SavedSession}>();
  const [sources, setSources] = useState<Resource[]>([]);
  const [scope, setScope] = useState("library");
  const [categories, setCategories] = useState<SourceCategory[]>(["playlists"]);
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<Resource[]>([]);
  const [prompt, setPrompt] = useState("");
  const [requestDraft, setRequestDraft] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [playing, setPlaying] = useState(false);
  const [editor, setEditor] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [saved, setSaved] = useState<SavedSession[]>();
  const savedId = useRef<string | undefined>(undefined);
  const resumePosition = useRef(0);
  const [session, setSession] = useState<Session>();
  const track = session?.current;
  const playlist = usePlaylistOutput(token, track, onAuthorizationError);
  const {output, picker:outputPicker} = playlist;
  const latest = useRef<Session | undefined>(undefined);
  const controller = useRef<AbortController | null>(null);
  const loaded = useRef("");
  const [finished, setFinished] = useState("");
  const selectedDirection = (catalogSetup.enabled ? catalogSetup.direction : prompt).trim();
  function commit(next: Session) { latest.current = next; setSession(next); }

  useEffect(() => {
    function syncFullscreen() {
      setFullscreen(previous => document.fullscreenElement === workspace.current ? "native" :
        previous === "native" ? undefined : previous);
    }
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);

  async function toggleFullscreen() {
    const target = workspace.current;
    if (!target) return;
    if (document.fullscreenElement === target) {
      await document.exitFullscreen();
    } else if (fullscreen) {
      setFullscreen(undefined);
    } else {
      if (document.fullscreenEnabled && target.requestFullscreen) {
        try {
          await target.requestFullscreen();
          return;
        } catch { /* Use the viewport when browser fullscreen is unavailable. */ }
      }
      setFullscreen("expanded");
    }
  }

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
    if (!player) return;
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
    if (!player) throw Error("Connect Apple Music to play a track.");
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
    if (loaded.current) await player?.pause();
    signal.throwIfAborted();
    loaded.current = "";
    resumePosition.current = 0;
    setPlaying(false);
    setFinished("");
    commit(next);
    if (next.current && autoplay) await play(next.current, signal);
  }

  async function advance(outcome: Feedback["listen"], signal: AbortSignal) {
    let old = latest.current;
    if (!old) return;
    const currentTrack = old.current;
    const index = old.feedback.findIndex(item => item.song === currentTrack);
    const following = index >= 0 ? old.feedback[index + 1]?.song : undefined;
    const feedback = old.feedback.map((item, position) =>
      position === index && !following ? {...item, listen: outcome} : item);
    const nextRequest = old.nextRequest;
    if (nextRequest) {
      const requested = await recommend({...old, feedback, nextRequest:undefined}, signal, {nextRequest});
      if (requested.current) {
        setRequestDraft(previous => previous.trim() === nextRequest ? "" : previous);
        await switchTrack(requested, signal);
        return;
      }
      old = {...old, nextRequest:undefined};
      setMessage("No eligible track was found for that request.");
    }
    if (following && !old.manual.length) {
      await switchTrack({...old, current:following}, signal);
      return;
    }
    const [manual, ...remaining] = old.manual;
    if (manual) {
      const current = {...manual};
      const seen = new Set(old.seen).add(songKey(current));
      feedback.push({song:current, queued:true});
      await switchTrack({...old, current, feedback, seen, manual:remaining}, signal);
      return;
    }
    const next = await recommend({...old, feedback}, signal);
    await switchTrack(next, signal);
    if (!next.current) showRecommendationStatus();
  }

  async function recommend(base: Session, signal: AbortSignal, {nextRequest, fromPool = false}: {
    nextRequest?: string; fromPool?: boolean;
  } = {}): Promise<Session> {
    const {pool, seen, feedback} = base;
    const instructions = nextRequest ?? base.prompt;
    const outside = fromPool ? 0 : settings.outside;
    const replay = nextRequest || fromPool ? 0 : settings.replay;
    const repeat = replay > 0 && Math.random() < replay ? replayTrack(feedback, pool, settings, starred) : undefined;
    const discover = () => surprise(pool, seen, instructions, feedback, nextRequest ? [] : base.queue, token, signal, settings, starred, !!nextRequest);
    const fresh = () => picks(pool, seen, instructions, feedback, signal, settings, starred, pool, !!nextRequest);
    const playOutside = !repeat && replay < 1 && outside > 0 && Math.random() < outside;
    let ranked: Awaited<ReturnType<typeof picks>> = [];
    let pick = repeat;
    if (!pick && replay < 1) {
      if (playOutside) pick = await discover();
      if (!pick && outside < 1) {
        ranked = await fresh();
        pick = ranked.shift();
      }
      if (!pick && !playOutside && outside > 0) pick = await discover();
    }
    signal.throwIfAborted();
    if (!pick) return {...base, current:undefined, queue:[]};
    const current = {...pick.song};
    const entry = {song:current, vibe:pick.vibe, rating:repeat?.rating, note:repeat?.note};
    return {...base, current, seen:new Set(seen).add(songKey(current)), feedback:[...feedback, entry],
      queue:nextRequest ? base.queue : ranked.map(item => item.song)};
  }

  function showRecommendationStatus() {
    if (settings.replay === 1) setMessage("No starred tracks are eligible to replay. Adjust your session settings.");
    else if (settings.outside === 1) setMessage("No new tracks were found outside the pool.");
    else setMessage("No new tracks are available. Adjust your session settings or refresh your source pool.");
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

  async function configuredPool(signal: AbortSignal) {
    if (!catalogSetup.enabled) return sessionPool(sources, token, signal);
    const pool = await catalogPool(selectedDirection, token, signal);
    if (!pool.length) throw Error("No Apple Music songs matched your direction. Try a genre, artist, or song name.");
    return pool;
  }

  function start() {
    void run(catalogSetup.enabled ? "Searching Apple Music and choosing tracks…" : "Building your pool and choosing tracks…", async signal => {
      const pool = await configuredPool(signal);
      if (!pool.length && settings.outside < 1) {
        throw Error("These sources contain no songs. Choose another source.");
      }
      const next = await recommend({pool, prompt:selectedDirection, seen:new Set(), feedback:[], queue:[], manual:[]},
        signal, {fromPool:catalogSetup.enabled});
      await switchTrack(next, signal, false);
      savedId.current = undefined;
      setTitle(undefined);
      setRequestDraft("");
      setTab("player");
      if (next.current) await play(next.current, signal);
      else showRecommendationStatus();
    });
  }

  function refresh() {
    if (!session) return;
    void run("Refreshing session…", async signal => {
      const pool = await configuredPool(signal);
      if (!pool.length) throw Error("These sources contain no songs. Choose another source.");
      signal.throwIfAborted();
      commit({...session, pool, prompt:selectedDirection, queue:[]});
      if (!session.current) await advance(undefined, signal);
      else setMessage("Session refreshed.");
    });
  }

  function save(name: string) {
    if (!session) return;
    void run("Saving session…", async () => {
      const id = savedId.current ?? crypto.randomUUID();
      const playhead = session.current && loaded.current === songKey(session.current)
        ? player?.currentPlaybackTime ?? 0 : resumePosition.current;
      const position = Number.isFinite(playhead) ? Math.max(0, playhead) : 0;
      const summary = await saveSession(id, {session, sources, categories, scope, term, prompt, position, settings, catalogSetup}, name);
      savedId.current = id;
      setTitle(summary.title);
      setSaved(previous => previous && [summary, ...previous.filter(item => item.id !== id)]);
      setSessionDialog(undefined);
      setMessage("Session saved.");
    });
  }

  function saveOrPrompt() {
    if (savedId.current && title !== undefined) {
      save(title);
      return;
    }
    setMessage("");
    setSessionDialog({mode:"save"});
  }

  function rename(name: string) {
    const id = savedId.current;
    if (!id) {
      setTitle(name);
      setSessionDialog(undefined);
      return;
    }
    void run("Renaming session…", async () => {
      const summary = await renameSession(id, name);
      if (!summary) throw Error("This saved session could not be found.");
      setTitle(summary.title);
      setSaved(previous => previous?.map(item => item.id === id ? summary : item));
      setSessionDialog(undefined);
      setMessage("Session renamed.");
    });
  }

  function remove(id: string) {
    void run("Deleting session…", async () => {
      await deleteSession(id);
      if (savedId.current === id) savedId.current = undefined;
      setSaved(previous => previous?.filter(item => item.id !== id));
      setSessionDialog(undefined);
      setMessage("Saved session deleted.");
    });
  }

  function showSaved() {
    void run("Loading saved sessions…", async () => setSaved(await listSessions()));
  }

  function restore(id: string) {
    void run("Restoring session…", async signal => {
      const stored = await loadSession(id);
      if (!stored) throw Error("This saved session could not be found.");
      const {snapshot, title} = stored;
      await switchTrack(snapshot.session, signal, false);
      resumePosition.current = snapshot.position;
      savedId.current = id;
      setSources(snapshot.sources);
      setCategories(snapshot.categories);
      setScope(snapshot.scope);
      setTerm(snapshot.term);
      setResults([]);
      setPrompt(snapshot.prompt);
      const catalog = snapshot.catalogSetup;
      setCatalogSetup(catalog ? {enabled:catalog.enabled, direction:catalog.direction.trim() || catalog.selection?.query || ""} : defaultCatalogSetup);
      setRequestDraft(snapshot.session.nextRequest ?? "");
      setTitle(title);
      setSettings(snapshot.settings ?? {
        ...defaultSettings,
        variability:(snapshot.draftVariability ?? snapshot.session.variability ?? 50) / 100,
        outside:snapshot.session.mystery ? 1 : 0,
      });
      setSaved(undefined);
      setTab("player");
    });
  }

  function revise(change: Pick<Feedback, "rating" | "note">) {
    if (!session) return;
    void run("Updating your queue…", async signal => {
      const currentKey = session.current && recordingKey(session.current);
      const feedback = session.feedback.map(item => recordingKey(item.song) === currentKey ? {...item, ...change} : item);
      const queue = await picks(session.pool, session.seen, session.prompt, feedback, signal, settings, starred);
      signal.throwIfAborted();
      commit({...session, feedback, queue:queue.map(pick => pick.song)});
      setEditor(false);
      if (change?.note) setMessage("Feedback submitted.");
    });
  }

  function toggleStar(track: Song) {
    const key = recordingKey(track);
    const next = new Set(starred);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setStarred(next);
    try { localStorage.setItem(starsKey, JSON.stringify([...next])); }
    catch { /* Keep the selection in memory if browser storage is unavailable. */ }
  }

  const disabled = !!busy || !!outputPicker || queueOpen;

  const feedback = session?.feedback.find(item => item.song === track);
  const rating = feedback?.rating;
  const hasPrevious = !!session && (track ? session.feedback.findIndex(item => item.song === track) > 0 : !!session.feedback.length);
  const ready = !!token && !disabled && (catalogSetup.enabled || !!sources.length) && !!selectedDirection;
  const destination = <button className="destination" aria-label="Change output" title={output?.name ?? "Choose a destination playlist"}
    disabled={!token || disabled || playlist.loadingPicker} onClick={()=>{setMessage(""); void playlist.chooseOutput();}}>
    <Icon name="playlist" size={17}/>
    <span className="destination-copy"><span className="micro">Destination playlist</span><span>{output?.name ?? "Choose playlist"}</span></span>
    <Icon name="chevron" size={13}/>
  </button>;
  return <div ref={workspace} className="workspace" data-tab={tab} data-player-fullscreen={!!fullscreen}
    onKeyDown={event=>{
      if (fullscreen === "expanded" && event.key === "Escape" && !event.currentTarget.querySelector("dialog[open]")) {
        setFullscreen(undefined);
      }
    }}>
    <Workspace title={title ?? "Untitled session"} connection={connection} destination={destination} canSave={!!session && !disabled}
      onSave={saveOrPrompt}
      onRename={session ? ()=>{setMessage(""); setSessionDialog({mode:"rename"});} : undefined}
      playing={playing} status={busy || message || playlist.notice || connectionNotice}
      tabs={<nav className="tabs" aria-label="Dashboard panels">
        {(["player","configuration","management"] as const).map((key,i)=><button key={key} aria-pressed={tab === key} onClick={()=>setTab(key)}>
          <Icon name={key === "player" ? "player" : key === "configuration" ? "sliders" : "folder"} size={15}/>
          {["Player","Configuration","Management"][i]}</button>)}</nav>}>
      <PlayerPanel player={player} track={track} playing={playing} session={!!session} busy={disabled}
        fullscreen={!!fullscreen} onToggleFullscreen={()=>void toggleFullscreen()}
        active={!!track && loaded.current === songKey(track)} poolSize={session?.pool.length ?? 0} queueSize={session?.manual.length ?? 0}
        initialPosition={resumePosition.current} hasPrevious={hasPrevious} added={playlist.alreadyAdded} adding={playlist.adding || playlist.loadingPicker} rating={rating}
        starred={!!track && starred.has(recordingKey(track))} onStar={()=>{if (track) toggleStar(track);}}
        onPrevious={previous} onSeek={seconds=>void run("Seeking…",async()=>{await player?.seekToTime(seconds);})}
        onPlay={()=>{
          if (!track || !player) return;
          void run("Updating playback…", async signal=>{
            if (playing) { await player.pause(); setPlaying(false); }
            else await play(track, signal);
          });
        }}
        onNext={()=>{
          if (!player) return;
          const listen = track && loaded.current === songKey(track) ? skipFeedback(player.currentPlaybackTime,player.currentPlaybackDuration) : "skipped";
          void run("Choosing the next track…",signal=>advance(listen,signal));
        }}
        onAdd={()=>{setMessage(""); playlist.addCurrent();}}
        onRate={n=>revise({rating:n})} onNote={()=>{setMessage(""); setEditor(true);}} onQueue={()=>{setMessage(""); setQueueOpen(true);}}/>
      <ConfigurationPanel sources={sources} catalogSetup={catalogSetup} saved={saved}
        prompt={catalogSetup.enabled ? catalogSetup.direction : prompt} settings={settings}
        busy={disabled} ready={ready} active={!!session} connected={!!token}
        onSources={()=>{setMessage(""); setSourcePicker(true);}}
        onSourceMode={enabled=>setCatalogSetup(previous=>({...previous, enabled}))}
        onPrompt={value=>{if (catalogSetup.enabled) setCatalogSetup(previous=>({...previous,direction:value})); else setPrompt(value);}}
        onSetting={(key,value)=>setSettings(previous=>({...previous,[key]:value}))}
        onBack={()=>setSaved(undefined)} onRestore={restore} onDelete={item=>{setMessage(""); setSessionDialog({mode:"delete", item});}}
        onNew={start} onRefresh={refresh} onLoad={showSaved}/>
      <section className="panel management" aria-label="Session management">
        <div className="mobile-connection">{connection}{destination}</div>
        <form className="next-request" onSubmit={event=>{
          event.preventDefault();
          const current = latest.current;
          const instructions = requestDraft.trim();
          if (!current || disabled || !instructions) return;
          commit({...current, nextRequest:instructions});
          setMessage("Request queued for the next song.");
          if (!current.current) void run("Finding a song for your request…", signal=>advance(undefined, signal));
        }}>
          <div className="request-header">
            <label className="micro" htmlFor="next-request"><Icon name="music" size={14}/>Next-song request</label>
            {session?.nextRequest && <button type="button" className="quiet" aria-label="Clear next-song request"
              title={session.nextRequest} disabled={disabled} onClick={()=>{
                commit({...session, nextRequest:undefined});
                setRequestDraft("");
                setMessage("Next-song request cleared.");
              }}>Clear request</button>}
          </div>
          <div className="request-fields">
            <input id="next-request" type="text" maxLength={300} placeholder="Try a mellow song with piano"
              value={requestDraft} onChange={event=>setRequestDraft(event.target.value)} disabled={!session || disabled}/>
            <button aria-label="Request next song" disabled={!session || disabled || !requestDraft.trim()}>Request</button>
          </div>
        </form>
      </section>
    </Workspace>
    {sessionDialog && <SessionDialog mode={sessionDialog.mode}
      title={sessionDialog.mode === "delete" ? sessionDialog.item.title : title ?? session?.prompt ?? ""}
      busy={!!busy} message={busy || message} onClose={()=>{setSessionDialog(undefined); setMessage("");}}
      onSubmit={name=>{
        if (sessionDialog.mode === "delete") remove(sessionDialog.item.id);
        else if (sessionDialog.mode === "rename") rename(name);
        else save(name);
      }}/>}
    {sourcePicker && <SourcePicker sources={sources} scope={scope} categories={categories} term={term} results={results}
      busy={!!busy} connected={!!token} message={busy || message} onClose={()=>setSourcePicker(false)} onSources={setSources}
      onScope={value=>{setScope(value); setResults([]);}} onCategories={value=>{setCategories(value); setResults([]);}}
      onTerm={value=>{setTerm(value); setResults([]);}} onSearch={()=>{
        if (!token || !categories.length || !term.trim()) return;
        void run("Searching…", async signal=>{
          const matches = await searchSources(categories,term.trim(),scope==="catalog",token,signal);
          signal.throwIfAborted();
          setResults(matches);
          if (!matches.length) setMessage("No sources matched that search.");
        });
      }}/>}
    {editor && <WritingDrawer title="Rating note" label="Why did you give this rating?" initial={feedback?.note ?? ""}
      busy={!!busy} message={busy || message} submitLabel="Submit feedback" limit={500}
      onClose={()=>setEditor(false)} onSubmit={note=>revise({note})}/>}
    {outputPicker && <OutputDialog playlists={outputPicker.playlists} current={output?.id} addTrack={!!outputPicker.track}
      onSave={playlist.setDefault} onClose={playlist.closePicker} />}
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
  </div>;
}
