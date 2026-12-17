"use client";
import { preferences, sessions } from "../lib/storage";
import type { MusicAccess } from "../lib/music";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AppleError, type MusicPlayer, type QueueItem, type Song } from "../lib/music";
import { onModelLoading } from "../lib/embeddings";
import { usingDownloads } from "../lib/downloads";
import { catalogPool, pickHistory, picks, replayTrack, requestPick, skipFeedback, smartStep, stapleDirection, stapleLimit, surprise, tasteMark, type Feedback } from "../lib/curator";
import OutputDialog from "./output-dialog";
import { usePlaylistOutput } from "./use-playlist-output";
import WritingDrawer from "./writing-drawer";
import PlayerPanel from "./player-panel";
import ConfigurationPanel from "./configuration-panel";
import SourcePicker from "./source-picker";
import { Icon } from "./instruments";
import { Workspace } from "./console";
import SessionDialog from "./session-dialog";
import QueueDialog, { type QueueEntry } from "./queue-dialog";
import { addToTop, arrange, headOf, moveSong, removeSong, upNextIndex } from "../lib/queue";
import { dueShare, normalize, varietyFocus, varietyOverrides } from "../lib/variety";
import SavedSessions from "./saved-sessions";
import { FlowPage, MainMenu, SessionGuide } from "./session-flow";
import { type CatalogSetup, type SavedSession, type Session, type Snapshot } from "../lib/sessions";
import { findSuggestions, searchSources, sessionPool, recordingKey, songKey, type SourceCategory, type Resource } from "../lib/pool";

import { defaultSettings } from "../lib/recommendation-settings";
import { cachedPlan, onSmartStatus, smartPlan, smartSearch } from "../lib/smart";
import type { SmartPlan } from "../lib/smart-rules";
import { shufflePick } from "../lib/shuffle";
import { oneRatingEach } from "../lib/ratings";

const starsKey = "sleevenote:stars";
// The starred songs themselves, by recording, so Shuffle starred can play them. Stars saved before
// this existed are looked up in Apple Music the first time they're needed.
const starSongsKey = "sleevenote:star-songs";
// Songs handed to the native player after the current one (Up next, queued songs, then local
// picks), so playback continues for about an hour while iOS has the app suspended.
const nativeAhead = 15;
const queueItem = (song: Song): QueueItem => ({song:song.attributes.playParams?.catalogId ?? song.id,
  library:song.type === "library-songs" && !song.attributes.playParams?.catalogId,
  title:song.attributes.name, artist:song.attributes.artistName, key:songKey(song)});
/** A song Apple Music can't load: unavailable in this country, withdrawn, or not downloaded while offline. */
class Unplayable extends Error {}
const unresolved = /could not be resolved|unavailable|not available/i;
// Songs in a row skipped as unplayable before giving up.
const maxSkips = 3;
/** Staple songs join the session's pool, so they can play too. */
function withStaples(pool: Song[], staples: Song[]) {
  return [...new Map([...pool, ...staples].map(song => [songKey(song), song])).values()];
}
const defaultCatalogSetup: CatalogSetup = {enabled:false, direction:""};
// A session without a name is named after its direction.
function defaultTitle(direction: string) {
  const text = direction.replace(/\s+/g, " ").trim();
  return !text ? "Untitled session" : text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text;
}
// A shuffle of starred songs with no direction is named for what it plays.
const autoTitle = (direction: string, shuffle?: boolean) => shuffle && !direction.trim() ? "Shuffle starred" : defaultTitle(direction);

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
      const songs: unknown = JSON.parse(preferences.getItem(starSongsKey) ?? "{}");
      if (songs && typeof songs === "object") setStarSongs(songs as Record<string, Song>);
    } catch { /* Keep favorites available in memory. */ }
  }, []);
  const [starSongs, setStarSongs] = useState<Record<string, Song>>({});
  function keepStarSongs(next: Record<string, Song>) {
    setStarSongs(next);
    live.current.starSongs = next;
    try { preferences.setItem(starSongsKey, JSON.stringify(next)); }
    catch { /* Keep them in memory if browser storage is unavailable. */ }
  }
  // Shuffle starred before a session starts; during one it's part of the session.
  const [shuffleDraft, setShuffleDraft] = useState(false);
  // Songs Apple Music couldn't play in this session, so shuffling doesn't return to them.
  const unplayable = useRef(new Set<string>());
  // What the listener typed in Session name; an empty name falls back to the direction.
  const [name, setName] = useState("");
  const [staples, setStaples] = useState<Song[]>([]);
  const [sessionDialog, setSessionDialog] = useState<{mode:"delete"; item:SavedSession}>();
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
  // Tell the listener once when today's smart picks run out; recommendations carry on locally.
  useEffect(() => {
    let last = "";
    return onSmartStatus(({enabled, state}) => {
      if (enabled && state === "used-up" && last !== state) {
        setMessage("Today’s smart picks are used up. Recommendations run on your device until tomorrow.");
      }
      last = state;
    });
  }, []);
  const [playing, setPlaying] = useState(false);
  const [editor, setEditor] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [saved, setSaved] = useState<SavedSession[]>();
  const savedId = useRef<string | undefined>(undefined);
  const lastSaved = useRef<Snapshot | undefined>(undefined);
  const savedTitle = useRef("");
  const resumePosition = useRef(0);
  const [session, setSession] = useState<Session>();
  const track = session?.current;
  const playlist = usePlaylistOutput(access, track, onAuthorizationError);
  const {output, picker:outputPicker} = playlist;
  const latest = useRef<Session | undefined>(undefined);
  const controller = useRef<AbortController | null>(null);
  const loaded = useRef("");
  const [finished, setFinished] = useState("");
  // Key of a queued song the native player moved on to by itself, waiting to be caught up with.
  const [movedTo, setMovedTo] = useState("");
  const sentAhead = useRef<Song[]>([]);
  const ahead = useRef<AbortController | null>(null);
  const selectedDirection = (catalogSetup.enabled ? catalogSetup.direction : prompt).trim();
  function commit(next?: Session) {
    // A song keeps one rating however often it plays: the latest play holds it.
    if (next) {
      const feedback = oneRatingEach(next.feedback, recordingKey);
      if (feedback !== next.feedback) next = {...next, feedback};
    }
    latest.current = next;
    setSession(next);
  }
  const skips = useRef(0);
  // Background work reads the latest settings and stars, not the ones from when it started.
  const live = useRef({settings, starred, starSongs, catalog:catalogSetup.enabled});
  live.current = {settings, starred, starSongs, catalog:catalogSetup.enabled};
  // Up next is chosen in the background. calledFor remembers the song during which Smart mode
  // last called Claude, so automatic work makes at most one call per song.
  const filling = useRef<AbortController | null>(null);
  const relaxNoted = useRef(false);
  const calledFor = useRef("");
  function stopFill() { filling.current?.abort(); filling.current = null; }
  /** What Up next was chosen from: direction, settings and explicit feedback. */
  const basisOf = (value: Session) => JSON.stringify([value.prompt, live.current.settings, tasteMark(value.feedback, live.current.starred),
    (value.staples ?? []).map(songKey), !!value.shuffle]);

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
    const unsubscribe = player.subscribe((state, current) => {
      if (!loaded.current) return;
      if (current && current !== loaded.current) setMovedTo(current);
      else if (state === "ended") setFinished(loaded.current);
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
      try { await player.setQueue(queueItem(song)); }
      catch (error) {
        if (signal.aborted || error instanceof AppleError && [401,403].includes(error.status)) throw error;
        throw new Unplayable(error instanceof Error ? error.message : "");
      }
      sentAhead.current = [];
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
    } catch (error) {
      // Apple reports a song it can't play here only once playback is asked for, on some players.
      if (!signal.aborted && error instanceof Error && unresolved.test(error.message)) throw new Unplayable(error.message);
      throw Error("Playback couldn’t start. Press Play to retry this track.");
    }
  }

  /**
   * Plays a song, or moves past it when Apple Music can't play it here (not in this country's
   * catalog, withdrawn, or not downloaded while offline). Stops after a few in a row, which usually
   * means the connection, not the songs.
   */
  async function startTrack(song: Song, signal: AbortSignal) {
    try {
      await play(song, signal);
      skips.current = 0;
    } catch (error) {
      if (!(error instanceof Unplayable) || signal.aborted) { skips.current = 0; throw error; }
      const name = song.attributes.name;
      if (++skips.current > maxSkips) {
        skips.current = 0;
        throw Error(`Apple Music couldn’t play “${name}” or the songs before it. Check your connection, then press Skip.`);
      }
      dropUnplayable(song);
      await advance(undefined, signal);
      setMessage(`Skipped “${name}”: Apple Music can’t play it here.`);
    }
  }

  /** Takes a song Apple can't play out of the session: out of the pool, and out of what was played. */
  function dropUnplayable(song: Song) {
    const now = latest.current;
    if (!now) return;
    const key = songKey(song);
    unplayable.current.add(key);
    const last = now.feedback.at(-1);
    commit({...now, pool:now.pool.filter(item => songKey(item) !== key), seen:new Set(now.seen).add(key),
      feedback:last && songKey(last.song) === key ? now.feedback.slice(0, -1) : now.feedback});
  }

  async function switchTrack(next: Session | undefined, signal: AbortSignal, autoplay = true) {
    if (loaded.current) await player?.pause();
    signal.throwIfAborted();
    loaded.current = "";
    resumePosition.current = 0;
    setPlaying(false);
    setFinished("");
    commit(next);
    if (next?.current && autoplay) await startTrack(next.current, signal);
  }

  async function advance(outcome: Feedback["listen"], signal: AbortSignal) {
    stopFill();
    let old = latest.current;
    if (!old) return;
    const currentTrack = old.current;
    const index = old.feedback.findIndex(item => item.song === currentTrack);
    const following = index >= 0 ? old.feedback[index + 1]?.song : undefined;
    const feedback = old.feedback.map((item, position) =>
      position === index && !following ? {...item, listen: outcome} : item);
    const nextRequest = old.nextRequest;
    if (nextRequest) {
      // Requests saved before Up next existed are resolved when the song changes.
      const pick = await requestPick(old.pool, old.seen, nextRequest, feedback, access, signal, settings, starred);
      signal.throwIfAborted();
      if (pick) {
        setRequestDraft(previous => previous.trim() === nextRequest ? "" : previous);
        await switchTrack(toCurrent({...old, feedback, nextRequest:undefined}, pick, old.queue), signal);
        return;
      }
      old = {...old, nextRequest:undefined};
      setMessage("No eligible track was found for that request.");
    }
    // The queue plays in the order the listener sees: a request starts at the top and the automatic
    // pick at the bottom, unless the listener moved them.
    const upNext = old.upNext;
    const upFirst = upNextIndex(old) === 0;
    if (upNext?.request && upFirst) {
      setRequestDraft(previous => previous.trim() === upNext.request ? "" : previous);
      await switchTrack(toCurrent({...old, feedback, upNext:undefined}, upNext, old.queue), signal);
      return;
    }
    if (following && !old.manual.length) {
      await switchTrack({...old, current:following}, signal);
      return;
    }
    if (upNext && upFirst) {
      await switchTrack(toCurrent({...old, feedback, upNext:undefined}, upNext, old.queue), signal);
      return;
    }
    const [manual] = old.manual;
    if (manual) {
      const current = {...manual};
      const seen = new Set(old.seen).add(songKey(current));
      feedback.push({song:current, queued:true});
      const rest = arrange(old, headOf(old).slice(1), songKey);
      await switchTrack({...rest, current, feedback, seen}, signal);
      return;
    }
    if (upNext) {
      await switchTrack(toCurrent({...old, feedback, upNext:undefined}, upNext, old.queue), signal);
      return;
    }
    // Nothing chosen yet (skipped within 15 seconds, or Up next couldn't be filled): pick locally
    // now, without a Claude call, so playback never waits.
    const choice = await choose({...old, feedback}, signal, {allowCall:false});
    const next = choice.pick ? toCurrent(choice.session, choice.pick, choice.ranked) : {...choice.session, current:undefined, queue:[]};
    await switchTrack(next, signal);
    if (!next.current) showRecommendationStatus();
  }

  type Pick = {song: Song; vibe?: string; rating?: number; note?: string};
  function toCurrent(base: Session, pick: Pick, queue: Song[]): Session {
    const current = {...pick.song};
    return {...base, current, seen:new Set(base.seen).add(songKey(current)), queue,
      feedback:[...base.feedback, {song:current, vibe:pick.vibe, rating:pick.rating, note:pick.note}]};
  }

  /**
   * Chooses the next song for a session without playing it. Smart mode brings the session's
   * rules and ratings up to date first (one Claude call at most, and only with allowCall).
   */
  async function choose(base: Session, signal: AbortSignal, {allowCall, fromPool = false}: {allowCall: boolean; fromPool?: boolean}) {
    const {settings, starred, catalog} = live.current;
    if (base.shuffle) {
      // Starred songs only, shuffled: no Claude calls, and the other settings don't apply.
      const ahead = [...(base.upNext?.request ? [base.upNext.song] : []), ...base.manual].map(song => ({song}));
      const song = shufflePick(starredSongs().filter(item => !unplayable.current.has(songKey(item))),
        [...base.feedback, ...ahead], recordingKey);
      return {session:base, pick:song && {song}, ranked:[] as Song[]};
    }
    const staples = base.staples ?? [];
    const step = await smartStep({prompt:base.prompt, staples, pool:base.pool, seen:base.seen, history:base.feedback, starred, settings,
      memory:base.smart, allowCall, expand:catalog, access, signal});
    signal.throwIfAborted();
    if (step.called && base.current) calledFor.current = songKey(base.current);
    const session: Session = {...base, pool:step.pool, smart:step.memory};
    const memory = step.memory;
    const {pool, seen, feedback} = session;
    const instructions = base.prompt;
    const outside = fromPool ? 0 : settings.outside;
    const replay = fromPool ? 0 : settings.replay;
    // Replays and outside picks are spread evenly at the share the settings ask for.
    const shares = pickHistory(feedback, pool);
    const repeat = dueShare(replay, shares.map(item => item.replay)) ? replayTrack(feedback, pool, settings, starred) : undefined;
    // Songs that play before this pick (a request, then queued songs) count toward the variety limits.
    const ahead = [...(base.upNext?.request ? [base.upNext.song] : []), ...base.manual].map(song => ({song, queued:true}));
    const played = [...feedback, ...ahead];
    const discover = () => surprise(pool, seen, instructions, played, base.queue, access, signal, settings, starred, false, memory, staples);
    const fresh = () => picks(pool, seen, instructions, played, signal, settings, starred, pool, false, memory, 3, staples);
    const playOutside = !repeat && replay < 1 && dueShare(outside, shares.filter(item => !item.replay).map(item => item.outside));
    let ranked: Awaited<ReturnType<typeof picks>> = [];
    type Candidate = {song: Song; vibe?: string; relaxed?: boolean} | undefined;
    let pick: Candidate = repeat;
    if (!pick && replay < 1) {
      // A pick past the artist limit is kept only if no other source has one within it.
      let strained: Candidate;
      const within = (candidate: Candidate) => {
        if (!candidate?.relaxed) return candidate;
        strained ??= candidate;
        return undefined;
      };
      if (playOutside) pick = within(await discover());
      if (!pick && outside < 1) {
        ranked = await fresh();
        pick = within(ranked.shift());
      }
      if (!pick && !playOutside && outside > 0) pick = within(await discover());
      pick ??= strained;
    }
    signal.throwIfAborted();
    const chosen: Pick | undefined = pick && {song:pick.song, vibe:pick.vibe, rating:repeat?.rating, note:repeat?.note};
    if (pick?.relaxed) noteRelaxed();
    return {session, pick:chosen, ranked:ranked.map(item => item.song)};
  }

  /** Says once per session when the pool has too few artists for the Artist Variability limit. */
  function noteRelaxed() {
    if (relaxNoted.current) return;
    relaxNoted.current = true;
    setMessage("This session doesn’t have enough different artists for your Artist Variability setting, so artists repeat sooner.");
  }

  /** Chooses Up next in the background. Changes made meanwhile are kept; only Up next, the pool and Smart memory are added. */
  async function fillUpNext(allowCall: boolean) {
    const base = latest.current;
    if (!base?.current || base.upNext || filling.current) return;
    const control = new AbortController();
    filling.current = control;
    try {
      const basis = basisOf(base);
      const choice = await choose(base, control.signal, {allowCall});
      const now = latest.current;
      if (control.signal.aborted || !now || now.current !== base.current || now.upNext) return;
      commit({...now, pool:choice.session.pool, smart:choice.session.smart, queue:choice.ranked,
        upNext:choice.pick && {song:choice.pick.song, vibe:choice.pick.vibe, basis}});
    } catch { /* The next song is then chosen locally when this one ends. */ }
    finally { if (filling.current === control) filling.current = null; }
  }

  // Up next is filled once the current song has played 15 seconds, so skipping through songs
  // makes no Claude calls; the first song that keeps playing makes at most one.
  useEffect(() => {
    const current = session?.current;
    if (!player || !current || session.upNext || busy) return;
    const key = songKey(current);
    const timer = setInterval(() => {
      if (filling.current || controller.current || loaded.current !== key || !(player.currentPlaybackTime >= 15)) return;
      clearInterval(timer);
      void fillUpNext(calledFor.current !== key);
    }, 1000);
    return () => clearInterval(timer);
  }, [player, session?.current, session?.upNext, busy]);

  /**
   * Native players keep playing on their own while the app is suspended. Hand them the songs
   * that follow: the visible ones first, then local picks (no Claude calls) that continue the
   * session from its rules and feedback.
   */
  async function sendAhead() {
    const base = latest.current;
    if (!player?.setUpcoming || !base?.current || loaded.current !== songKey(base.current)) return;
    ahead.current?.abort();
    const control = new AbortController();
    ahead.current = control;
    try {
      const head = headOf(base);
      let simulated: Session = {...base, upNext:undefined, manual:[], seen:new Set([...base.seen, ...head.map(songKey)]),
        feedback:[...base.feedback, ...head.map(song => ({song, listen:"completed" as const}))]};
      const extra: Song[] = [];
      while (head.length + extra.length < nativeAhead) {
        const choice = await choose(simulated, control.signal, {allowCall:false});
        if (!choice.pick) break;
        const song = choice.pick.song;
        extra.push(song);
        simulated = {...choice.session, seen:new Set(choice.session.seen).add(songKey(song)),
          feedback:[...choice.session.feedback, {song, vibe:choice.pick.vibe, listen:"completed"}]};
      }
      const songs = [...head, ...extra];
      if (control.signal.aborted || latest.current?.current !== base.current) return;
      await player.setUpcoming(songs.map(queueItem));
      if (!control.signal.aborted && latest.current?.current === base.current) sentAhead.current = songs;
    } catch { /* Playback continues; the app picks the next song when it's active. */ }
    finally { if (ahead.current === control) ahead.current = null; }
  }
  const aheadBasis = session?.current ? songKey(session.current) + "|" + headOf(session).map(songKey).join(",") + "|" + basisOf(session) : "";
  useEffect(() => {
    if (!player?.setUpcoming || !aheadBasis || busy) return;
    const timer = setTimeout(() => void sendAhead(), 1500);
    return () => clearTimeout(timer);
  }, [player, aheadBasis, busy]);

  /**
   * The native player moved on by itself, usually while the phone was locked. Record the songs
   * that played in the meantime and make the one playing now current, without restarting it.
   */
  function catchUp(key: string) {
    const old = latest.current;
    const list = sentAhead.current;
    const index = list.findIndex(song => songKey(song) === key);
    if (!old?.current || index < 0) return;
    stopFill();
    ahead.current?.abort();
    const played = list.slice(0, index);
    const target = list[index];
    const last = old.feedback.length - 1;
    const queued = new Set(old.manual.map(songKey));
    const entry = (song: Song): Feedback => ({song, listen:"completed", queued:queued.has(songKey(song)) || undefined,
      vibe:old.upNext && songKey(old.upNext.song) === songKey(song) ? old.upNext.vibe : undefined});
    const feedback = [...old.feedback.map((item, position) => position === last && item.song === old.current ? {...item, listen:"completed" as const} : item),
      ...played.map(entry), {...entry(target), listen:undefined}];
    const consumed = new Set([...played, target].map(songKey));
    const remaining = arrange(old, headOf(old).filter(song => !consumed.has(songKey(song))), songKey);
    const request = old.upNext?.request && consumed.has(songKey(old.upNext.song)) ? old.upNext.request : undefined;
    if (request) setRequestDraft(previous => previous.trim() === request ? "" : previous);
    sentAhead.current = list.slice(index + 1);
    loaded.current = key;
    resumePosition.current = 0;
    setFinished("");
    commit({...remaining, current:target, feedback, seen:new Set([...old.seen, ...consumed])});
    if (played.length) setMessage(`${played.length + 1} songs played while the app was in the background.`);
  }
  useEffect(() => {
    if (!movedTo || busy) return;
    setMovedTo("");
    catchUp(movedTo);
  }, [movedTo, busy]);

  /**
   * Refresh up next. With no changes since it was chosen, the next best candidate takes its place
   * without a Claude call. After rating, notes, stars, skips or settings changes, it's chosen again
   * from scratch, which may make one call.
   */
  function refreshUpNext() {
    const base = latest.current;
    if (!base?.current) return;
    stopFill();
    void run("Refreshing up next…", async signal => {
      const previous = base.upNext;
      const basis = basisOf(base);
      const unchanged = !!previous && previous.basis === basis;
      // A passed-over song isn't offered again in this session.
      const seen = unchanged && previous ? new Set(base.seen).add(songKey(previous.song)) : base.seen;
      if (previous?.request) {
        const pick = await requestPick(base.pool, seen, previous.request, base.feedback, access, signal, settings, starred);
        signal.throwIfAborted();
        const now = latest.current!;
        commit({...now, seen, upNext:pick && {song:pick.song, vibe:pick.vibe, request:previous.request, basis, position:now.upNext?.position}});
        setMessage(pick ? "Up next: another match for your request." : "No other track was found for that request.");
        return;
      }
      const choice = await choose({...base, seen, upNext:undefined}, signal,
        {allowCall:!unchanged || calledFor.current !== songKey(base.current!)});
      const now = latest.current!;
      commit({...now, seen, pool:choice.session.pool, smart:choice.session.smart, queue:choice.ranked,
        upNext:choice.pick && {song:choice.pick.song, vibe:choice.pick.vibe, basis:basisOf(now), position:now.upNext?.position}});
      setMessage(!choice.pick ? "No other track is available for Up next." :
        unchanged ? "Up next: the next best match." : "Up next now reflects your latest changes.");
    });
  }

  function showRecommendationStatus() {
    if (latest.current?.shuffle) setMessage(live.current.starred.size ? "None of your starred songs can be played right now."
      : "You haven’t starred any songs yet. Star songs in Player, or turn off Shuffle starred.");
    else if (settings.replay === 1) setMessage("No starred tracks are eligible to replay. Adjust your session settings.");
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

  async function configuredPool(signal: AbortSignal, plan?: SmartPlan) {
    if (!catalogSetup.enabled) return withStaples(await sessionPool(sources, access, signal), staples);
    const pool = withStaples(await catalogPool(selectedDirection, access, signal, plan, staples), staples);
    if (!pool.length) throw Error(usingDownloads() ? "No downloaded songs were found on this device." :
      "No Apple Music songs matched your direction. Try a genre, artist, or song name.");
    return pool;
  }

  function start() {
    const shuffle = shuffleDraft;
    const configured = (catalogSetup.enabled || !!sources.length) && !!selectedDirection;
    if (!access || (!shuffle && !configured)) {
      setMessage(!access ? "Connect music before creating a session." :
        !catalogSetup.enabled && !sources.length ? "Select a music source or choose No source." :
          "Enter a listening direction before creating a session.");
      return;
    }
    if (shuffle && !starred.size) {
      setMessage("You haven’t starred any songs yet. Star songs in Player, or turn off Shuffle starred.");
      return;
    }
    const status = shuffle ? "Shuffling your starred songs…" : usingDownloads() ? "Choosing from your downloaded music…" :
      catalogSetup.enabled ? "Searching Apple Music and choosing tracks…" : "Building your pool and choosing tracks…";
    void run(status, async signal => {
      unplayable.current.clear();
      let pool: Song[];
      let plan: SmartPlan | undefined;
      let planned = false;
      if (shuffle) {
        // Shuffle starred needs no plan. A pool is still built when sources and a direction are
        // set, so turning Shuffle starred off later carries on from them.
        await resolveStarred(signal);
        pool = configured ? await configuredPool(signal).catch(error => {
          if (signal.aborted) throw error;
          return starredSongs();
        }) : starredSongs();
      } else {
        // Smart mode plans a new direction once (one Claude call, or none when cached). The first
        // song is then chosen locally from the plan; Claude next rates songs while it plays.
        planned = !!cachedPlan(stapleDirection(selectedDirection, staples));
        plan = usingDownloads() ? undefined : await smartPlan(stapleDirection(selectedDirection, staples), signal);
        pool = await configuredPool(signal, plan);
        if (!pool.length && settings.outside < 1) {
          throw Error(usingDownloads() ? "None of these sources' songs are downloaded. Choose another source or reconnect to the internet." :
            "These sources contain no songs. Choose another source.");
        }
      }
      const choice = await choose({pool, prompt:selectedDirection, staples, shuffle, seen:new Set(), feedback:[], queue:[], manual:[]},
        signal, {allowCall:false, fromPool:catalogSetup.enabled});
      const next = choice.pick ? toCurrent(choice.session, choice.pick, choice.ranked) : {...choice.session, current:undefined, queue:[]};
      await switchTrack(next, signal, false);
      calledFor.current = plan && !planned && next.current ? songKey(next.current) : "";
      savedId.current = crypto.randomUUID();
      lastSaved.current = undefined;
      saveFailed.current = false;
      setRequestDraft("");
      setTab("player");
      setScreen("session");
      if (next.current) await startTrack(next.current, signal);
      else showRecommendationStatus();
    });
  }

  function refresh() {
    if (!session) return;
    stopFill();
    void run("Refreshing session…", async signal => {
      const planned = !!cachedPlan(stapleDirection(selectedDirection, staples));
      const plan = usingDownloads() ? undefined : await smartPlan(stapleDirection(selectedDirection, staples), signal);
      if (plan && !planned && session.current) calledFor.current = songKey(session.current);
      const pool = await configuredPool(signal, plan);
      if (!pool.length) throw Error("These sources contain no songs. Choose another source.");
      signal.throwIfAborted();
      // A request keeps its place; an automatic Up next is chosen again from the refreshed session.
      const now = latest.current ?? session;
      commit({...now, pool, prompt:selectedDirection, staples, queue:[], upNext:now.upNext?.request ? now.upNext : undefined});
      if (!session.current) await advance(undefined, signal);
      else setMessage("Session refreshed.");
    });
  }

  // Sessions save themselves: shortly after any change, every 30 seconds while a song plays (to
  // keep the playback position), when the app is hidden, and on Exit. Saves run one at a time.
  const saving = useRef(Promise.resolve());
  const saveFailed = useRef(false);
  const shuffleOn = session ? !!session.shuffle : shuffleDraft;
  const sessionTitle = name.trim() || autoTitle(session?.prompt ?? selectedDirection, shuffleOn);
  function unchanged() {
    const saved = lastSaved.current;
    return !!saved && saved.session === session && saved.sources === sources && saved.prompt === prompt
      && saved.settings === settings && saved.catalogSetup === catalogSetup && savedTitle.current === sessionTitle;
  }
  function persist() {
    const id = savedId.current;
    if (!session || !id) return saving.current;
    const playhead = session.current && loaded.current === songKey(session.current)
      ? player?.currentPlaybackTime ?? 0 : resumePosition.current;
    const position = Number.isFinite(playhead) ? Math.max(0, playhead) : 0;
    const snapshot = {session, sources, categories, scope, term, prompt, position, settings, catalogSetup};
    const title = sessionTitle;
    saving.current = saving.current.then(async () => {
      try {
        await sessions.saveSession(id, snapshot, title);
        if (savedId.current !== id) return;
        lastSaved.current = snapshot;
        savedTitle.current = title;
        saveFailed.current = false;
      } catch (error) {
        console.error("Autosave failed:", error);
        if (!saveFailed.current) setMessage("This session couldn’t be saved on this device. It will try again.");
        saveFailed.current = true;
      }
    });
    return saving.current;
  }
  const persistLatest = useRef(persist);
  persistLatest.current = persist;
  useEffect(() => {
    if (screen !== "session" || !session || unchanged()) return;
    const timer = setTimeout(() => void persistLatest.current(), 1000);
    return () => clearTimeout(timer);
  });
  useEffect(() => {
    if (screen !== "session") return;
    const hidden = () => { if (document.visibilityState === "hidden") void persistLatest.current(); };
    const timer = playing ? setInterval(() => void persistLatest.current(), 30_000) : undefined;
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", hidden);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", hidden);
    };
  }, [screen, playing]);

  async function leaveSession(signal: AbortSignal) {
    stopFill();
    relaxNoted.current = false;
    ahead.current?.abort();
    sentAhead.current = [];
    if (workspace.current && document.fullscreenElement === workspace.current) await document.exitFullscreen();
    await switchTrack(undefined, signal, false);
    setFullscreen(undefined);
    // A new session starts blank: the last session's direction, staples and shuffle stay with it.
    setName("");
    setPrompt("");
    setCatalogSetup(previous => ({...previous, direction:""}));
    setStaples([]);
    setShuffleDraft(false);
    setRequestDraft("");
    setSessionDialog(undefined);
    savedId.current = undefined;
    lastSaved.current = undefined;
    savedTitle.current = "";
    setScreen("menu");
  }

  function exitSession() {
    void run("Exiting session…", async signal => {
      await persist();
      await leaveSession(signal);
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
      await saving.current;
      await switchTrack(snapshot.session, signal, false);
      resumePosition.current = snapshot.position;
      savedId.current = id;
      setSources(snapshot.sources);
      setCategories(snapshot.categories);
      setScope(snapshot.scope);
      setTerm(snapshot.term);
      setResults([]);
      setPrompt(snapshot.prompt);
      setStaples(snapshot.session.staples ?? []);
      const catalog = snapshot.catalogSetup;
      const restoredCatalog = catalog ? {enabled:catalog.enabled, direction:catalog.direction.trim() || catalog.selection?.query || ""} : defaultCatalogSetup;
      setCatalogSetup(restoredCatalog);
      setRequestDraft(snapshot.session.upNext?.request ?? snapshot.session.nextRequest ?? "");
      setName(title === autoTitle(snapshot.prompt, snapshot.session.shuffle) ? "" : title);
      setShuffleDraft(!!snapshot.session.shuffle);
      unplayable.current.clear();
      savedTitle.current = title;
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

  // Ratings and notes are saved straight away and never call Claude. They shape the song after
  // Up next, or Up next itself when the listener refreshes it.
  function revise(change: {rating?: number; note?: string}) {
    const current = latest.current;
    if (!current) return;
    // The new rating or note replaces the song's earlier one; commit keeps it on the latest play only.
    const currentKey = current.current && recordingKey(current.current);
    const index = current.feedback.findLastIndex(item => recordingKey(item.song) === currentKey);
    const feedback = current.feedback.map((item, position) => position === index ? {...item, ...change} : item);
    commit({...current, feedback});
    setEditor(false);
    if (change.note) setMessage("Feedback submitted.");
  }

  /** The starred songs that can be played, newest star last. */
  function starredSongs() {
    const {starred, starSongs} = live.current;
    return [...starred].flatMap(key => starSongs[key] ? [starSongs[key]] : []);
  }
  /**
   * Finds the songs for stars saved before songs were kept with them: first among songs this
   * session already has, then in Apple Music by title and artist.
   */
  async function resolveStarred(signal: AbortSignal) {
    const {starred, starSongs} = live.current;
    const missing = [...starred].filter(key => !starSongs[key]);
    if (!missing.length) return;
    const next = {...starSongs};
    const known = latest.current ? [...latest.current.pool, ...latest.current.feedback.map(item => item.song)] : [];
    for (const song of known) {
      const key = recordingKey(song);
      if (missing.includes(key) && !next[key]) next[key] = song;
    }
    const remaining = missing.filter(key => !next[key]);
    for (let i = 0; i < remaining.length; i += 4) {
      await Promise.all(remaining.slice(i, i + 4).map(async key => {
        const [artist, title] = key.split("\n");
        try {
          const found = await searchSources(["songs"], title + " " + artist, true, access, signal) as Song[];
          const match = found.find(item => recordingKey(item) === key);
          if (match) next[key] = match;
        } catch (error) { if (signal.aborted) throw error; }
      }));
    }
    keepStarSongs(next);
  }

  function toggleStar(track: Song) {
    const key = recordingKey(track);
    const next = new Set(starred);
    const songs = {...starSongs};
    if (next.has(key)) { next.delete(key); delete songs[key]; }
    else { next.add(key); songs[key] = track; }
    keepStarSongs(songs);
    setStarred(next);
    try { preferences.setItem(starsKey, JSON.stringify([...next])); }
    catch { /* Keep the selection in memory if browser storage is unavailable. */ }
  }

  // A request is resolved as soon as it's sent and becomes Up next, so the listener sees the song.
  function requestNextSong(text: string) {
    const current = latest.current;
    const instructions = text.trim();
    if (!current || controller.current || !instructions) return;
    stopFill();
    setRequestDraft(instructions);
    setRequestOpen(false);
    void run("Finding a song for your request…", async signal => {
      const pick = await requestPick(current.pool, current.seen, instructions, current.feedback, access, signal, settings, starred);
      signal.throwIfAborted();
      if (!pick) {
        setMessage("No eligible track was found for that request.");
        return;
      }
      const now = latest.current ?? current;
      commit({...now, nextRequest:undefined, upNext:{song:pick.song, vibe:pick.vibe, request:instructions, basis:basisOf(now)}});
      setMessage("Request queued for the next song.");
      if (!now.current) await advance(undefined, signal);
    });
  }

  function clearNextRequest() {
    const current = latest.current;
    if (!current || controller.current) return;
    commit({...current, nextRequest:undefined, upNext:current.upNext?.request ? undefined : current.upNext});
    setRequestDraft("");
    setRequestOpen(false);
    setMessage("Next-song request cleared.");
  }

  const disabled = !!busy || !!outputPicker || queueOpen;
  const pendingRequest = session?.upNext?.request ?? session?.nextRequest;
  // Play order, as advance() and the phone's queue-ahead follow it.
  const queueEntries: QueueEntry[] = !session ? [] : headOf(session).map(song => ({song,
    kind:session.upNext?.song !== song ? "added" as const : session.upNext.request ? "request" as const : "chosen" as const}));
  const queueStale = !!session?.upNext && !session.upNext.request && session.upNext.basis !== basisOf(session);
  const upNextNote = queueStale ? "Up next was chosen before your latest changes. Refresh to apply them now." : "";

  // Ratings and notes belong to the recording, so a replay shows the rating it already has.
  const trackKey = track && recordingKey(track);
  const feedback = trackKey ? session?.feedback.findLast(item => recordingKey(item.song) === trackKey) : undefined;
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
  /**
   * Shuffle starred applies from the next song: an automatic Up next chosen the other way is
   * dropped, while a request and songs the listener added stay.
   */
  function changeShuffle(on: boolean) {
    setShuffleDraft(on);
    const now = latest.current;
    if (!inSession || !now) return;
    stopFill();
    commit({...now, shuffle:on, upNext:now.upNext?.request ? now.upNext : undefined});
    if (!on) return;
    if (!starred.size) setMessage("You haven’t starred any songs yet. Star songs in Player, or turn off Shuffle starred.");
    else void run("Finding your starred songs…", signal => resolveStarred(signal));
  }
  /** Staple songs change at once, like the settings: in a session, the next pick already follows them. */
  function changeStaples(next: Song[]) {
    const list = next.slice(0, stapleLimit);
    setStaples(list);
    const now = latest.current;
    if (inSession && now) commit({...now, staples:list, pool:withStaples(now.pool, list)});
  }
  async function findStaples(query: string, signal: AbortSignal) {
    const found = await searchSources(["songs"], query, true, access, signal);
    return (found as Song[]).filter(item => item.type === "songs" || item.type === "library-songs").slice(0, 8);
  }
  function togglePlay() {
    const track = session?.current;
    if (!track || !player || busy) return;
    void run("Updating playback…", async signal=>{
      if (playing) { await player.pause(); setPlaying(false); }
      else await startTrack(track, signal);
    });
  }
  const spaceToggles = useRef(togglePlay);
  spaceToggles.current = togglePlay;
  // The space bar plays and pauses, except while typing, in an open dialog, or on a control
  // reached with the keyboard (where Space keeps its usual meaning).
  useEffect(() => {
    if (!inSession) return;
    function onKey(event: KeyboardEvent) {
      if (event.code !== "Space" || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
      if (document.querySelector("dialog[open]")) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])")) return;
      if (target?.closest("button, a, [role=button], summary") && target.matches(":focus-visible")) return;
      event.preventDefault();
      spaceToggles.current();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inSession]);
  function backToMenu() {
    setMessage("");
    setScreen("menu");
  }
  // The session's direction, as Claude read it and as phrase matching reads it, can lift variety limits.
  const varietyNotes = !session ? [] : (() => {
    const smartFocus = session.smart?.direction === session.prompt ? session.smart.rules.focus : undefined;
    const names = new Map(session.pool.flatMap(song => (song.attributes.genreNames ?? []).map(name => [normalize(name), name] as const)));
    return varietyOverrides(varietyFocus(session.prompt, session.pool, smartFocus), genre => names.get(genre) ?? genre);
  })();
  const configuration = <ConfigurationPanel mode={inSession ? "session" : "new"} sources={sources} catalogSetup={catalogSetup} varietyNotes={varietyNotes}
    prompt={catalogSetup.enabled ? catalogSetup.direction : prompt} settings={settings}
    name={name} namePlaceholder={autoTitle(session?.prompt ?? selectedDirection, shuffleOn)} onName={setName}
    shuffle={shuffleOn} starredCount={starred.size} onShuffle={changeShuffle}
    staples={staples} onStaples={changeStaples} onFindStaples={findStaples} canSearch={!!access}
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
    {inSession && <Workspace title={sessionTitle} connection={connection} destination={destination} canExit={!!session && !disabled}
      onExit={exitSession}
      playing={playing} status={busy || message || playlist.notice || connectionNotice}
      tabs={<nav className="tabs" aria-label="Dashboard panels">
        {(["player","configuration","management"] as const).map((key,i)=><button key={key} aria-pressed={tab === key} onClick={()=>setTab(key)}>
          <Icon name={key === "player" ? "player" : key === "configuration" ? "sliders" : "folder"} size={15}/>
          {["Player","Configuration","Management"][i]}</button>)}</nav>}>
      <PlayerPanel player={player} track={track} playing={playing} session={!!session} busy={disabled}
        fullscreen={!!fullscreen} onToggleFullscreen={()=>void toggleFullscreen()}
        active={!!track && loaded.current === songKey(track)} poolSize={session?.pool.length ?? 0} queueSize={queueEntries.length}
        initialPosition={resumePosition.current} hasPrevious={hasPrevious} added={playlist.alreadyAdded} adding={playlist.adding || playlist.loadingPicker} rating={rating}
        starred={!!track && starred.has(recordingKey(track))} onStar={()=>{if (track) toggleStar(track);}}
        onPrevious={previous} onSeek={seconds=>void run("Seeking…",async()=>{await player?.seekToTime(seconds);})}
        onPlay={togglePlay}
        onNext={()=>{
          if (!player) return;
          const listen = track && loaded.current === songKey(track) ? skipFeedback(player.currentPlaybackTime,player.currentPlaybackDuration) : "skipped";
          void run("Choosing the next track…",signal=>advance(listen,signal));
        }}
        onAdd={()=>{setMessage(""); playlist.addCurrent();}}
        onRate={n=>revise({rating:n})} onNote={()=>{setMessage(""); setEditor(true);}} onQueue={()=>{setMessage(""); setQueueOpen(true);}}
        onRequest={()=>{setMessage(""); setRequestOpen(true);}}
        queueStale={queueStale}/>
      {configuration}
      <section className="panel management" aria-label="Session management">
        <div className="mobile-connection">{connection}{destination}</div>
        <form className="next-request" onSubmit={event=>{
          event.preventDefault();
          if (!disabled) requestNextSong(requestDraft);
        }}>
          <div className="request-header">
            <label className="micro" htmlFor="next-request"><Icon name="music" size={14}/>Next-song request</label>
            {pendingRequest && <button type="button" className="quiet" aria-label="Clear next-song request"
              title={pendingRequest} disabled={disabled} onClick={clearNextRequest}>Clear request</button>}
          </div>
          <div className="request-fields">
            <input id="next-request" type="text" maxLength={300} placeholder="Try a mellow song with piano"
              value={requestDraft} onChange={event=>setRequestDraft(event.target.value)} disabled={!session || disabled}/>
            <button aria-label="Request next song" disabled={!session || disabled || !requestDraft.trim()}>Request</button>
          </div>
        </form>
      </section>
    </Workspace>}
    {sessionDialog && <SessionDialog title={sessionDialog.item.title} busy={!!busy} message={busy || message}
      onClose={()=>{setSessionDialog(undefined); setMessage("");}}
      onDelete={()=>remove(sessionDialog.item.id)}/>}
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
      initial={requestDraft || pendingRequest || ""} busy={!!busy} message={busy}
      submitLabel="Request" limit={300} onClose={()=>setRequestOpen(false)} onSubmit={requestNextSong}
      extraAction={pendingRequest && <button type="button" className="quiet" disabled={!!busy} onClick={clearNextRequest}>Clear request</button>}/>}
    {editor && <WritingDrawer title="Rating note" label="Why did you give this rating?" initial={feedback?.note ?? ""}
      busy={!!busy} message={busy || message} submitLabel="Submit feedback" limit={500}
      onClose={()=>setEditor(false)} onSubmit={note=>revise({note})}/>}
    {outputPicker && <OutputDialog playlists={outputPicker.playlists} current={output?.id} addTrack={!!outputPicker.track}
      onSave={playlist.setDefault} onClose={playlist.closePicker} />}
    {session && queueOpen && <QueueDialog entries={queueEntries} current={track} playing={!!session.current} busy={!!busy} message={busy || message}
      note={upNextNote} onRefresh={refreshUpNext} onClearRequest={clearNextRequest}
      onSearch={(query, mode, update) => void run(mode === "smart" ? "Finding songs that fit…" : "Searching songs…", async signal => {
        if (mode === "smart") {
          // Claude suggests songs (one smart pick, or none for a repeated search); each is then found
          // in Apple Music. Without an answer, it falls back to regular search with a note saying why.
          const outcome = usingDownloads() ? {failed:"offline" as const} : await smartSearch(query, signal);
          signal.throwIfAborted();
          if ("songs" in outcome) {
            const found = await findSuggestions(outcome.songs, access, signal);
            update(found.map(({song, suggestion}) => ({item:song, why:suggestion.why})));
            if (!found.length) setMessage("No songs matching that description were found on Apple Music. Try describing it another way.");
            return;
          }
          const matches = await searchSources(["songs"], query, true, access, signal);
          update(matches.map(item => ({item})));
          setMessage({"used-up":"Today’s smart picks are used up, so these are regular search results.",
            unavailable:"Smart search isn’t available right now, so these are regular search results.",
            offline:"Smart search needs an internet connection, so these are regular search results.",
            failed:"Smart search couldn’t answer, so these are regular search results."}[outcome.failed]
            + (matches.length ? "" : " No songs matched."));
          return;
        }
        const matches = await searchSources(["songs"], query, mode === "catalog", access, signal);
        update(matches.map(item => ({item})));
        if (!matches.length) setMessage("No songs matched that search.");
      })}
      onAdd={item => {
        const song = item as Song;
        const current = latest.current;
        if (!current || [current.current, ...headOf(current)].some(entry => entry && songKey(entry) === songKey(song))) return;
        // Added songs go to the top of the queue, ahead of earlier additions and the automatic pick.
        commit(addToTop(current, song, songKey));
        setMessage("Added " + song.attributes.name + " to the top of the queue.");
      }}
      onRemove={song => { const now = latest.current; if (now) commit(removeSong(now, songKey(song), songKey)); }}
      onMove={(key, to) => { const now = latest.current; if (now) commit(moveSong(now, key, to, songKey)); }}
      onClose={() => {
        setQueueOpen(false);
        if (!session.current && session.manual.length) void run("Playing queued track…", signal => advance(undefined, signal));
      }} />}
  </div>;
}
