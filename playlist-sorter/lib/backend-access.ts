import { createHash, timingSafeEqual } from "node:crypto";
import { isIPv4 } from "node:net";

function trustedLocalOrigin(origin: string, host: string | null) {
  try {
    const url = new URL(origin);
    if (url.origin !== origin || url.host !== host) return false;
    if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return ["http:", "https:"].includes(url.protocol);
    return url.protocol === "https:" && isIPv4(url.hostname) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname);
  } catch { return false; }
}

function origins() {
  return (process.env.DISTILLATE_NATIVE_ORIGINS || "").split(",").map(o => o.trim()).filter(Boolean);
}
export function backendHeaders(request: Request): Record<string,string> {
  const origin = request.headers.get("origin") || "";
  const headers: Record<string,string> = {"Cache-Control":"private, no-store", Vary:"Origin"};
  if (origin !== "null" && origins().includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization";
  }
  return headers;
}
export function preflight(request: Request) {
  const headers = backendHeaders(request);
  return new Response(null, {status:headers["Access-Control-Allow-Origin"] ? 204 : 403, headers});
}
export function allowedOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || origin === "null") return null;
  const publicOrigin = process.env.DISTILLATE_WEB_ORIGIN;
  if (!publicOrigin && trustedLocalOrigin(origin, request.headers.get("host"))) return origin;
  if (origin !== publicOrigin && !origins().includes(origin)) return null;
  // Without an access code the service is public: any listed origin may request tokens,
  // subject to the rate limit in the token route. With one, callers must present it.
  const code = process.env.DISTILLATE_ACCESS_CODE;
  if (!code) return origin;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(request.headers.get("authorization") || ""), digest("Bearer " + code)) ? origin : null;
}
export function accessCodeRequired() {
  return Boolean(process.env.DISTILLATE_ACCESS_CODE);
}
