"use client";
import { preferences, sessions } from "../lib/storage";
import type { MusicAccess } from "../lib/music";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AppleError, type MusicPlayer, type Song } from "../lib/music";
import { onModelLoading } from "../lib/embeddings";
import { usingDownloads } from "../lib/downloads";
import { catalogPool, picks, replayTrack, requestPick, skipFeedback, surprise, type Feedback } from "../lib/curator";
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
import SavedSessions from "./saved-sessions";
import { FlowPage, MainMenu, SessionGuide } from "./session-flow";
import { type CatalogSetup, type SavedSession, type Session, type Snapshot } from "../lib/sessions";
import { searchSources, sessionPool, recordingKey, songKey, type SourceCategory, type Resource } from "../lib/pool";

import { defaultSettings } from "../lib/recommendation-settings";

const starsKey = "sleevenote:stars";
const defaultCatalogSetup: CatalogSetup = {enabled:false, direction:""};

export default function Curator({player, access, onAuthorizationError, onDisconnect, connectionNotice, connectionBusy, nativeConnection, connection}: {
  connection: ReactNode;
  connectionNotice: string;
  connectionBusy: boolean;
  nativeConnection: boolean;
  player: MusicPlayer | null;
  access: MusicAccess;
  onAuthorizationError: () => void;
  onDisconnect: () => void;
}) {
  const [screen, setScreen] = useState<"menu" | "new" | "saved" | "guide" | "connection" | "session">("menu");
  const [tab, setTab] = useState<"player" | "configuration" | "management">("player");
  const workspace = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState<"native" | "expanded">();
  const [sourcePicker, setSourcePicker] = useState(false);
  const [catalogSetup, setCatalogSetup] = useState(defaultCatalogSetup);
  const [settings, setSettings] = useState(defaultSettings);
  const [starred, setStarred] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    try {
      const stored: unknown = JSON.parse(preferences.getItem(starsKey) ?? "[]");
      if (Array.isArray(stored)) setStarred(new Set(stored.filter(key => typeof key === "string")));
    } catch { /* Keep favorites available in memory. */ }
  }, []);
  const [title, setTitle] = useState<string>();
  const [sessionDialog, setSessionDialog] = useState<{mode:"save" | "rename" | "exit"} | {mode:"delete"; item:SavedSession}>();
  const [sources, setSources] = useState<Resource[]>([]);
  const [scope, setScope] = useState("library");
  const [categories, setCategories] = useState<SourceCategory[]>(["playlists"]);
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<Resource[]>([]);
  const [prompt, setPrompt] = useState("");
  const [requestDraft, setRequestDraft] = useState("");
  const [requestOpen, setRequestOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [playing, setPlaying] = useState(false);
  const [editor, setEditor] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [saved, setSaved] = useState<SavedSession[]>();
  const savedId = useRef<string | undefined>(undefined);
  const lastSaved = useRef<Snapshot | undefined>(undefined);
  const resumePosition = useRef(0);
  const [session, setSession] = useState<Session>();
  const track = session?.current;
  const playlist = usePlaylistOutput(access, track, onAuthorizationError);
  const {output, picker:outputPicker} = playlist;
  const latest = useRef<Session | undefined>(undefined);
  const controller = useRef<AbortController | null>(null);
  const loaded = useRef("");
  const [finished, setFinished] = useState("");
  const selectedDirection = (catalogSetup.enabled ? catalogSetup.direction : prompt).trim();
  function commit(next?: Session) { latest.current = next; setSession(next); }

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

  useEffect(() => onModelLoading(() => setBusy(current => current ? "Loading the recommendation model…" : current)), []);

  useEffect(() => {
    if (!player) return;
    const unsubscribe = player.subscribe(state => {
      if (!loaded.current) return;
      if (state === "ended") setFinished(loaded.current);
      setPlaying(state === "playing");
    });
    return () => {
      unsubscribe();
      controller.current?.abort();
      if (loaded.current) void player.pause().catch(() => {});
    };
  }, [player]);

  async function play(song: Song, signal: AbortSignal) {
    if (!player) throw Error("Connect Apple Music to play a track.");
    const id = songKey(song);
    if (loaded.current !== id) {
      loaded.current = "";
      await player.setQueue({song: song.attributes.playParams?.catalogId ?? song.id, library:song.type === "library-songs" && !song.attributes.playParams?.catalogId,
        title:song.attributes.name, artist:song.attributes.artistName});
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

  async function switchTrack(next: Session | undefined, signal: AbortSignal, autoplay = true) {
    if (loaded.current) await player?.pause();
    signal.throwIfAborted();
    loaded.current = "";
    resumePosition.current = 0;
    setPlaying(false);
    setFinished("");
    commit(next);
    if (next?.current && autoplay) await play(next.current, signal);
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
    if (nextRequest) {
      // A request overrides the session's pool and replay settings. See requestPick.
      const pick = await requestPick(pool, seen, nextRequest, feedback, access, signal, settings, starred);
      signal.throwIfAborted();
      if (!pick) return {...base, current:undefined};
      const current = {...pick.song};
      return {...base, current, seen:new Set(seen).add(songKey(current)), feedback:[...feedback, {song:current, vibe:pick.vibe}]};
    }
    const instructions = base.prompt;
    const outside = fromPool ? 0 : settings.outside;
    const replay = fromPool ? 0 : settings.replay;
    const repeat = replay > 0 && Math.random() < replay ? replayTrack(feedback, pool, settings, starred) : undefined;
    const discover = () => surprise(pool, seen, instructions, feedback, base.queue, access, signal, settings, starred);
    const fresh = () => picks(pool, seen, instructions, feedback, signal, settings, starred, pool);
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
      queue:ranked.map(item => item.song)};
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
    if (!finished || busy || outputPicker || queueOpen || editor || requestOpen || sessionDialog) return;
    setFinished("");
    if (finished === loaded.current && latest.current?.current && finished === songKey(latest.current.current)) {
      void run("Choosing the next track…", signal => advance("completed", signal));
    }
  }, [finished, busy, outputPicker, queueOpen, editor, requestOpen, sessionDialog]);

  async function configuredPool(signal: AbortSignal) {
    if (!catalogSetup.enabled) return sessionPool(sources, access, signal);
    const pool = await catalogPool(selectedDirection, access, signal);
    if (!pool.length) throw Error(usingDownloads() ? "No downloaded songs were found on this device." :
      "No Apple Music songs matched your direction. Try a genre, artist, or song name.");
    return pool;
  }

  function start() {
    if (!access || (!catalogSetup.enabled && !sources.length) || !selectedDirection) {
      setMessage(!access ? "Connect music before creating a session." :
        !catalogSetup.enabled && !sources.length ? "Select a music source or choose No source." :
          "Enter a listening direction before creating a session.");
      return;
    }
    const status = usingDownloads() ? "Choosing from your downloaded music…" :
      catalogSetup.enabled ? "Searching Apple Music and choosing tracks…" : "Building your pool and choosing tracks…";
    void run(status, async signal => {
      const pool = await configuredPool(signal);
      if (!pool.length && settings.outside < 1) {
        throw Error(usingDownloads() ? "None of these sources' songs are downloaded. Choose another source or reconnect to the internet." :
          "These sources contain no songs. Choose another source.");
      }
      const next = await recommend({pool, prompt:selectedDirection, seen:new Set(), feedback:[], queue:[], manual:[]},
        signal, {fromPool:catalogSetup.enabled});
      await switchTrack(next, signal, false);
      savedId.current = undefined;
      lastSaved.current = undefined;
      setTitle(undefined);
      setRequestDraft("");
      setTab("player");
      setScreen("session");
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

  function save(name: string, exit = false) {
    if (!session) return;
    void run("Saving session…", async signal => {
      const id = savedId.current ?? crypto.randomUUID();
      const playhead = session.current && loaded.current === songKey(session.current)
        ? player?.currentPlaybackTime ?? 0 : resumePosition.current;
      const position = Number.isFinite(playhead) ? Math.max(0, playhead) : 0;
      const snapshot = {session, sources, categories, scope, term, prompt, position, settings, catalogSetup};
      const summary = await sessions.saveSession(id, snapshot, name);
      signal.throwIfAborted();
      lastSaved.current = snapshot;
      savedId.current = id;
      setTitle(summary.title);
      if (exit) {
        await leaveSession(signal);
        return;
      }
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

  async function leaveSession(signal: AbortSignal) {
    if (workspace.current && document.fullscreenElement === workspace.current) await document.exitFullscreen();
    await switchTrack(undefined, signal, false);
    setFullscreen(undefined);
    setTitle(undefined);
    setRequestDraft("");
    setSessionDialog(undefined);
    savedId.current = undefined;
    lastSaved.current = undefined;
    setScreen("menu");
  }

  function exitSession() {
    const saved = lastSaved.current;
    if (saved && saved.session === session && saved.sources === sources && saved.prompt === prompt
        && saved.settings === settings && saved.catalogSetup === catalogSetup) {
      void run("Exiting session…", leaveSession);
    } else {
      setMessage("");
      setSessionDialog({mode:"exit"});
    }
  }

  function rename(name: string) {
    const id = savedId.current;
    if (!id) {
      setTitle(name);
      setSessionDialog(undefined);
      return;
    }
    void run("Renaming session…", async () => {
      const summary = await sessions.renameSession(id, name);
      if (!summary) throw Error("This saved session could not be found.");
      setTitle(summary.title);
      setSessionDialog(undefined);
      setMessage("Session renamed.");
    });
  }

  function remove(id: string) {
    void run("Deleting session…", async () => {
      await sessions.deleteSession(id);
      setSaved(previous => previous?.filter(item => item.id !== id));
      setSessionDialog(undefined);
      setMessage("Saved session deleted.");
    });
  }

  function showSaved() {
    setSaved(undefined);
    setScreen("saved");
    void run("Loading saved sessions…", async () => setSaved(await sessions.listSessions()));
  }

  function restore(id: string) {
    void run("Restoring session…", async signal => {
      const stored = await sessions.loadSession(id);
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
      const restoredCatalog = catalog ? {enabled:catalog.enabled, direction:catalog.direction.trim() || catalog.selection?.query || ""} : defaultCatalogSetup;
      setCatalogSetup(restoredCatalog);
      setRequestDraft(snapshot.session.nextRequest ?? "");
      setTitle(title);
      const prior = snapshot.settings;
      const legacyVariability = prior?.variability ?? (snapshot.draftVariability ?? snapshot.session.variability ?? 50) / 100;
      const restoredSettings = {
        artistVariability:prior?.artistVariability ?? legacyVariability,
        genreVariability:prior?.genreVariability ?? legacyVariability,
        energy:prior?.energy ?? defaultSettings.energy,
        outside:prior?.outside ?? (snapshot.session.mystery ? 1 : defaultSettings.outside),
        replay:prior?.replay ?? defaultSettings.replay,
      };
      setSettings(restoredSettings);
      lastSaved.current = {...snapshot, settings:restoredSettings, catalogSetup:restoredCatalog};
      setSaved(undefined);
      setTab("player");
      setScreen("session");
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
    try { preferences.setItem(starsKey, JSON.stringify([...next])); }
    catch { /* Keep the selection in memory if browser storage is unavailable. */ }
  }

  function requestNextSong(text: string) {
    const current = latest.current;
    const instructions = text.trim();
    if (!current || controller.current || !instructions) return;
    commit({...current, nextRequest:instructions});
    setRequestDraft(instructions);
    setRequestOpen(false);
    setMessage("Request queued for the next song.");
    if (!current.current) void run("Finding a song for your request…", signal=>advance(undefined, signal));
  }

  function clearNextRequest() {
    const current = latest.current;
    if (!current || controller.current) return;
    commit({...current, nextRequest:undefined});
    setRequestDraft("");
    setRequestOpen(false);
    setMessage("Next-song request cleared.");
  }

  const disabled = !!busy || !!outputPicker || queueOpen;

  const feedback = session?.feedback.find(item => item.song === track);
  const rating = feedback?.rating;
  const hasPrevious = !!session && (track ? session.feedback.findIndex(item => item.song === track) > 0 : !!session.feedback.length);
  const ready = !!access && !disabled && (catalogSetup.enabled || !!sources.length) && !!selectedDirection;
  const destination = <button className="destination" aria-label="Change output" title={output?.name ?? "Choose a destination playlist"}
    disabled={!access || disabled || playlist.loadingPicker} onClick={()=>{setMessage(""); void playlist.chooseOutput();}}>
    <Icon name="playlist" size={17}/>
    <span className="destination-copy"><span className="micro">Destination playlist</span><span>{output?.name ?? "Choose playlist"}</span></span>
    <Icon name="chevron" size={13}/>
  </button>;
  const inSession = screen === "session";
  function backToMenu() {
    setMessage("");
    setScreen("menu");
  }
  const configuration = <ConfigurationPanel mode={inSession ? "session" : "new"} sources={sources} catalogSetup={catalogSetup}
    prompt={catalogSetup.enabled ? catalogSetup.direction : prompt} settings={settings}
    busy={disabled} ready={ready}
    onSources={()=>{setMessage(""); setSourcePicker(true);}}
    onSourceMode={enabled=>setCatalogSetup(previous=>({...previous, enabled}))}
    onPrompt={value=>{if (catalogSetup.enabled) setCatalogSetup(previous=>({...previous,direction:value})); else setPrompt(value);}}
    onSetting={(key,value)=>setSettings(previous=>({...previous,[key]:value}))}
    onApply={inSession ? refresh : start}/>;

  return <div ref={workspace} className={inSession ? "workspace" : "flow-shell"} data-tab={tab} data-player-fullscreen={inSession && !!fullscreen}
    onKeyDown={event=>{
      if (fullscreen === "expanded" && event.key === "Escape" && !event.currentTarget.querySelector("dialog[open]")) {
        setFullscreen(undefined);
      }
    }}>
    {screen === "menu" && <MainMenu status={connectionNotice} onNew={()=>{setMessage(""); setScreen("new");}}
      onLoad={showSaved} onGuide={()=>setScreen("guide")} onConnection={()=>setScreen("connection")}/>}
    {screen === "new" && <FlowPage title="New Session" onBack={backToMenu} busy={!!busy} status={busy || message || connectionNotice} wide>{configuration}</FlowPage>}
    {screen === "saved" && <FlowPage title="Load Session" onBack={backToMenu} busy={!!busy} status={busy || message} wide>
      <SavedSessions sessions={saved} busy={!!busy} onLoad={restore}
        onDelete={item=>{setMessage(""); setSessionDialog({mode:"delete", item});}}/>
    </FlowPage>}
    {screen === "guide" && <SessionGuide onBack={backToMenu}/>}
    {screen === "connection" && <FlowPage title="Connect your music" onBack={backToMenu} busy={connectionBusy} status={connectionNotice}>
      <div className="flow-connection">
        <button className="primary" onClick={onDisconnect} disabled={connectionBusy}>
          <Icon name="music"/>{connectionBusy ? "Disconnecting…" : "Disconnect music"}
        </button>
        {nativeConnection && <p>To switch Apple Music accounts, change the account on your iPhone before reconnecting.</p>}
      </div>
    </FlowPage>}
    {inSession && <Workspace title={title ?? "Untitled session"} connection={connection} destination={destination} canSave={!!session && !disabled}
      onSave={saveOrPrompt} onExit={exitSession}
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
        onRate={n=>revise({rating:n})} onNote={()=>{setMessage(""); setEditor(true);}} onQueue={()=>{setMessage(""); setQueueOpen(true);}}
        onRequest={()=>{setMessage(""); setRequestOpen(true);}}/>
      {configuration}
      <section className="panel management" aria-label="Session management">
        <div className="mobile-connection">{connection}{destination}</div>
        <form className="next-request" onSubmit={event=>{
          event.preventDefault();
          if (!disabled) requestNextSong(requestDraft);
        }}>
          <div className="request-header">
            <label className="micro" htmlFor="next-request"><Icon name="music" size={14}/>Next-song request</label>
            {session?.nextRequest && <button type="button" className="quiet" aria-label="Clear next-song request"
              title={session.nextRequest} disabled={disabled} onClick={clearNextRequest}>Clear request</button>}
          </div>
          <div className="request-fields">
            <input id="next-request" type="text" maxLength={300} placeholder="Try a mellow song with piano"
              value={requestDraft} onChange={event=>setRequestDraft(event.target.value)} disabled={!session || disabled}/>
            <button aria-label="Request next song" disabled={!session || disabled || !requestDraft.trim()}>Request</button>
          </div>
        </form>
      </section>
    </Workspace>}
    {sessionDialog && <SessionDialog mode={sessionDialog.mode}
      title={sessionDialog.mode === "delete" ? sessionDialog.item.title : title ?? session?.prompt ?? ""}
      busy={!!busy} message={busy || message} named={!!savedId.current}
      onClose={()=>{setSessionDialog(undefined); setMessage("");}}
      onDiscard={()=>void run("Exiting session…", leaveSession)}
      onSubmit={name=>{
        if (sessionDialog.mode === "delete") remove(sessionDialog.item.id);
        else if (sessionDialog.mode === "rename") rename(name);
        else save(name, sessionDialog.mode === "exit");
      }}/>}
    {sourcePicker && <SourcePicker sources={sources} scope={scope} categories={categories} term={term} results={results}
      busy={!!busy} connected={!!access} message={busy || message} onClose={()=>setSourcePicker(false)} onSources={setSources}
      onScope={value=>{setScope(value); setResults([]);}} onCategories={value=>{setCategories(value); setResults([]);}}
      onTerm={value=>{setTerm(value); setResults([]);}} onSearch={()=>{
        if (!access || !categories.length || !term.trim()) return;
        void run("Searching…", async signal=>{
          const matches = await searchSources(categories,term.trim(),scope==="catalog",access,signal);
          signal.throwIfAborted();
          setResults(matches);
          if (!matches.length) setMessage("No sources matched that search.");
        });
      }}/>}
    {session && requestOpen && <WritingDrawer title="Request next song" label="Next-song request"
      initial={requestDraft || session.nextRequest || ""} busy={!!busy} message={busy}
      submitLabel="Request" limit={300} onClose={()=>setRequestOpen(false)} onSubmit={requestNextSong}
      extraAction={session.nextRequest && <button type="button" className="quiet" disabled={!!busy} onClick={clearNextRequest}>Clear request</button>}/>}
    {editor && <WritingDrawer title="Rating note" label="Why did you give this rating?" initial={feedback?.note ?? ""}
      busy={!!busy} message={busy || message} submitLabel="Submit feedback" limit={500}
      onClose={()=>setEditor(false)} onSubmit={note=>revise({note})}/>}
    {outputPicker && <OutputDialog playlists={outputPicker.playlists} current={output?.id} addTrack={!!outputPicker.track}
      onSave={playlist.setDefault} onClose={playlist.closePicker} />}
    {session && queueOpen && <QueueDialog queue={session.manual} current={track} busy={!!busy} message={busy || message}
      onSearch={(query, catalog, update) => void run("Searching songs…", async signal => {
        const matches = await searchSources(["songs"], query, catalog, access, signal);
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
