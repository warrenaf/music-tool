// Smart mode (client). Claude, through our server, writes session rules for a direction (plan)
// and rates songs while revising the rules after feedback (update). The session decides when to
// call: at most once per song. Each call uses one unit of a free daily allowance. When Smart mode
// is off, used up, offline or failing, every function here returns undefined and the local
// engine recommends on its own, following the rules it already has.
import { backendAvailable, backendFetch } from "./backend";
import { isOffline } from "./downloads";
import type { Song } from "./music";
import { cleanRules, cleanStrings, type SessionRules, type SmartPlan } from "./smart-rules";

export type { SessionRules, SmartPlan } from "./smart-rules";
export type SmartStatus = {
  enabled: boolean;
  /** "ready": calls may run. "used-up": today's allowance is gone. "unavailable": no server or not set up. */
  state: "ready" | "used-up" | "unavailable";
  remaining?: number;
  limit?: number;
};

const preferenceKey = "distillate.smartMode";
// v3: focus gained onlyGenres, so plans made before it are asked for again.
const planKey = "distillate.smartPlans.v3";
const storage = () => typeof localStorage === "undefined" ? undefined : localStorage;

let status: SmartStatus = {enabled: storage()?.getItem(preferenceKey) !== "off", state: "ready"};
let usedUpUntil = 0;
const listeners = new Set<(status: SmartStatus) => void>();
function update(change: Partial<SmartStatus>) {
  status = {...status, ...change};
  listeners.forEach(listener => listener(status));
}
export const smartStatus = () => status;
export function onSmartStatus(listener: (status: SmartStatus) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function setSmartEnabled(enabled: boolean) {
  storage()?.setItem(preferenceKey, enabled ? "on" : "off");
  update({enabled});
  if (enabled) void refreshSmartStatus();
}

export function smartReady() {
  if (!status.enabled || !backendAvailable() || isOffline()) return false;
  if (status.state === "used-up" && Date.now() >= usedUpUntil) update({state: "ready"});
  return status.state === "ready";
}

/** A song Claude suggests for a Smart search. */
export type Suggestion = {title: string; artist: string; why: string};
type Reply = {songs?: Suggestion[]; plan?: SmartPlan; rules?: SessionRules; scores?: (number | null)[]; energies?: (number | null)[]; remaining?: number; limit?: number; code?: string; available?: boolean};
async function call(body: object, signal: AbortSignal, timeout: number): Promise<Reply | undefined> {
  try {
    const response = await backendFetch("/api/smart", {
      method: "POST", cache: "no-store", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    });
    const reply = await response.json().catch(() => ({})) as Reply;
    if (typeof reply.remaining === "number") update({remaining: reply.remaining, limit: reply.limit});
    if (reply.code === "allowance") {
      usedUpUntil = Date.now() + 1000 * (Number(response.headers.get("retry-after")) || 3600);
      update({state: "used-up", remaining: 0});
    } else if (reply.code === "unavailable" || reply.code === "denied" || response.status === 404) {
      update({state: "unavailable"});
    }
    return response.ok ? reply : undefined;
  } catch (error) {
    // The caller's cancellation still cancels. Timeouts and network errors fall back quietly.
    if (signal.aborted) throw error;
    return undefined;
  }
}

/** Asks the server whether Smart mode is set up and how much of today's allowance is left. */
export async function refreshSmartStatus() {
  if (!backendAvailable()) return update({state: "unavailable"});
  if (isOffline()) return;
  const reply = await call({kind: "status"}, new AbortController().signal, 8000);
  if (!reply) return;
  if (!reply.available) update({state: "unavailable"});
  else if (reply.remaining === 0) update({state: "used-up"});
  else update({state: "ready"});
}

// ---- Plans -----------------------------------------------------------------------------------
// Kept per direction in memory and in local storage, so reloads, saved sessions and offline
// sessions reuse a plan without another call.
const directionKey = (direction: string) => direction.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const plans = new Map<string, SmartPlan>(Object.entries((() => {
  try { return JSON.parse(storage()?.getItem(planKey) || "{}") as Record<string, SmartPlan>; } catch { return {}; }
})()).map(([key, plan]) => [key, {rules: cleanRules(plan?.rules), playlists: cleanStrings(plan?.playlists, 3, 60)}]));
const pending = new Map<string, Promise<SmartPlan | undefined>>();
function savePlan(key: string, plan: SmartPlan) {
  plans.delete(key);
  plans.set(key, plan);
  while (plans.size > 40) plans.delete(plans.keys().next().value!);
  try { storage()?.setItem(planKey, JSON.stringify(Object.fromEntries(plans))); } catch { /* storage full: memory only */ }
}

export async function smartPlan(direction: string, signal: AbortSignal): Promise<SmartPlan | undefined> {
  const key = directionKey(direction);
  if (!key || !status.enabled) return undefined;
  const saved = plans.get(key);
  if (saved) return saved;
  if (!smartReady()) return undefined;
  let request = pending.get(key);
  if (!request) {
    // Shared by every caller asking for this direction, so one caller's cancellation can't cancel it.
    request = call({kind: "plan", direction}, new AbortController().signal, 15000).then(reply => {
      const plan = reply?.plan && {rules: cleanRules(reply.plan.rules), playlists: cleanStrings(reply.plan.playlists, 3, 60)};
      if (plan) savePlan(key, plan);
      return plan;
    }).finally(() => pending.delete(key));
    pending.set(key, request);
  }
  const plan = await Promise.race([request, new Promise<never>((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), {once: true});
  })]);
  return plan;
}

// ---- Smart search ----------------------------------------------------------------------------
// The listener describes a song and chooses from Claude's suggestions. Each new description uses
// one smart pick; repeating one is free, since answers are kept for the rest of the visit. The
// Smart recommendations toggle doesn't apply: searching is something the listener asks for.
const searches = new Map<string, Suggestion[]>();
export type SearchOutcome = {songs: Suggestion[]} | {failed: "used-up" | "unavailable" | "offline" | "failed"};
export async function smartSearch(query: string, signal: AbortSignal): Promise<SearchOutcome> {
  const key = directionKey(query);
  const saved = searches.get(key);
  if (saved) return {songs: saved};
  if (isOffline()) return {failed: "offline"};
  if (!backendAvailable()) return {failed: "unavailable"};
  if (status.state === "used-up" && Date.now() >= usedUpUntil) update({state: "ready"});
  if (status.state !== "ready") return {failed: status.state};
  const reply = await call({kind: "search", query}, signal, 20000);
  if (!reply || !Array.isArray(reply.songs)) return {failed: smartStatus().state === "ready" ? "failed" : smartStatus().state as "used-up" | "unavailable"};
  const songs = reply.songs.filter(song => song && typeof song.title === "string" && typeof song.artist === "string")
    .map(song => ({title: song.title, artist: song.artist, why: typeof song.why === "string" ? song.why : ""})).slice(0, 8);
  searches.set(key, songs);
  return {songs};
}

// ---- Updates --------------------------------------------------------------------------------
/** Plan already cached for this direction, without calling. */
export const cachedPlan = (direction: string) => plans.get(directionKey(direction));

/**
 * Rates songs (0–10) for fit and energy and returns revised rules after the listener's feedback, or undefined to
 * carry on locally. history lines describe the session so far, oldest first.
 */
export async function smartUpdate(direction: string, rules: SessionRules, history: string[], songs: Song[], signal: AbortSignal) {
  if (!smartReady()) return undefined;
  const reply = await call({
    kind: "update", direction, rules, history: history.slice(-20),
    songs: songs.slice(0, 24).map(({attributes: a}) => ({name: a.name, artist: a.artistName, album: a.albumName,
      genres: a.genreNames?.filter(genre => genre !== "Music"), year: a.releaseDate?.slice(0, 4)})),
  }, signal, 15000);
  if (!reply?.rules || !Array.isArray(reply.scores) || reply.scores.length !== Math.min(songs.length, 24)) return undefined;
  // Energy estimates are optional, so an older server still works.
  const energies = songs.slice(0, 24).map((_, i) => {
    const value = reply.energies?.[i];
    return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(10, value)) : null;
  });
  return {scores: reply.scores, energies, rules: cleanRules(reply.rules)};
}
