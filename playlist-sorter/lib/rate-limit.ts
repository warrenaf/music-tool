// In-memory fixed-window limiter. It protects a single server process; a multi-instance
// deployment should also enable its host's rate limiting or firewall rules.
const windows = new Map<string, {start: number; count: number}>();
const windowMs = 10 * 60 * 1000;

function limit() {
  const value = Number(process.env.DISTILLATE_TOKEN_RATE_LIMIT);
  return Number.isInteger(value) && value > 0 ? value : 30;
}

export function clientAddress(request: Request) {
  // Hosting proxies put the real client first in X-Forwarded-For.
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip") || "unknown";
}

/** Returns the number of seconds to wait, or 0 when the request may proceed. */
export function rateLimited(key: string, now = Date.now()) {
  if (windows.size > 10000) for (const [k, w] of windows) if (now - w.start >= windowMs) windows.delete(k);
  const current = windows.get(key);
  if (!current || now - current.start >= windowMs) {
    windows.set(key, {start: now, count: 1});
    return 0;
  }
  if (current.count >= limit()) return Math.ceil((current.start + windowMs - now) / 1000);
  current.count++;
  return 0;
}
