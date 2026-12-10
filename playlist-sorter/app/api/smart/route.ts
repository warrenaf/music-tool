import { allowedOrigin, backendHeaders, preflight } from "../../../lib/backend-access";
import { clientAddress } from "../../../lib/rate-limit";
import { dailyLimit, parseDirection, parseQuery, parseUpdateRequest, planDirection, refundAllowance, remainingAllowance,
  resetSeconds, searchSongs, smartConfigured, takeAllowance, updateSession } from "../../../lib/smart-service";

export const OPTIONS = preflight;
export const runtime = "nodejs";

// Smart mode: {kind:"status"}, {kind:"plan", direction}, {kind:"update", direction, rules, history, songs}
// or {kind:"search", query}. Plan, update and search each use one unit of the address's daily
// allowance. Failed calls are refunded.
export async function POST(request: Request) {
  const headers = backendHeaders(request);
  const reply = (body: object, status = 200, extra: Record<string, string> = {}) =>
    Response.json(body, {status, headers: {...headers, ...extra}});
  if (!allowedOrigin(request)) return reply({error: "Backend access denied.", code: "denied"}, 403);
  if (Number(request.headers.get("content-length") || 0) > 64_000) return reply({error: "Request too large.", code: "invalid"}, 413);
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return reply({error: "Invalid request.", code: "invalid"}, 400);
  const address = clientAddress(request);
  const status = () => ({available: smartConfigured(), remaining: smartConfigured() ? remainingAllowance(address) : 0, limit: dailyLimit()});
  if (body.kind === "status") return reply(status());
  if (!smartConfigured()) return reply({error: "Smart mode isn’t set up on this server.", code: "unavailable"}, 503);

  const direction = parseDirection(body);
  const update = body.kind === "update" ? parseUpdateRequest(body) : null;
  const query = body.kind === "search" ? parseQuery(body) : "";
  const valid = body.kind === "search" ? !!query : !!direction && (body.kind === "plan" || !!update);
  if (!valid) return reply({error: "Invalid request.", code: "invalid"}, 400);
  const remaining = takeAllowance(address);
  if (remaining < 0) {
    return reply({error: "Today’s smart picks are used up.", code: "allowance", remaining: 0, limit: dailyLimit()}, 429,
      {"Retry-After": String(resetSeconds())});
  }
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]);
    const result = query ? {songs: await searchSongs(query, signal)} : update ? await updateSession(update, signal)
      : {plan: await planDirection(direction, signal)};
    return reply({...result, remaining, limit: dailyLimit()});
  } catch (error) {
    refundAllowance(address);
    if (!request.signal.aborted) console.error("Smart mode call failed:", error instanceof Error ? error.message : error);
    return reply({error: "Smart mode couldn’t answer.", code: "failed"}, 502);
  }
}
