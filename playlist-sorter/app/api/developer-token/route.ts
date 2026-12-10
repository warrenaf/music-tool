import { allowedOrigin, backendHeaders, preflight } from "../../../lib/backend-access";
import { clientAddress, rateLimited } from "../../../lib/rate-limit";
import { createPrivateKey, sign } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";

export const OPTIONS = preflight;
export const runtime = "nodejs";

// MusicKit on the web keeps the developer token it was configured with for as long as the page stays
// open, so a short token ends playback mid-session. Tokens last 30 days (Apple allows up to six
// months) and are reused per origin while at least 25 days remain, so every page gets 25 or more.
const lifetime = 30 * 86400;
const reuseWhileLeft = 25 * 86400;
const issued = new Map<string, {token: string; expiresAt: number}>();

export async function POST(request: Request) {
  const headers = backendHeaders(request);
  try {
    const origin = allowedOrigin(request);
    if (!origin) return Response.json({ error: "Backend access denied. Check the origin and access code." }, { status: 403, headers });
    const wait = rateLimited(clientAddress(request));
    if (wait) return Response.json({ error: "Too many requests. Try again in a few minutes." }, { status: 429, headers: {...headers, "Retry-After": String(wait)} });
    const iat = Math.floor(Date.now() / 1000);
    const cached = issued.get(origin);
    if (cached && cached.expiresAt - iat > reuseWhileLeft) return Response.json(cached, { headers });
    const { MUSICKIT_TEAM_ID: iss, MUSICKIT_KEY_ID: kid } = process.env;
    if (!iss || !kid) throw Error("MUSICKIT_TEAM_ID or MUSICKIT_KEY_ID is not set");
    const key = createPrivateKey(await privateKey());
    if (key.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw Error("the MusicKit key is not a P-256 (.p8) key");
    const exp = iat + lifetime;
    const encode = (data: object) => Buffer.from(JSON.stringify(data)).toString("base64url");
    const input = encode({ alg: "ES256", kid }) + "." + encode({ iss, iat, exp, origin: [origin] });
    const signature = sign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" });
    const result = { token: input + "." + signature.toString("base64url"), expiresAt: exp };
    if (issued.size > 100) issued.clear();
    issued.set(origin, result);
    return Response.json(result, { headers });
  } catch (error) {
    // Names the failed check only; key text never appears in these messages.
    console.error("Developer token unavailable:", error instanceof Error ? error.message : "unknown error");
    return Response.json({ error: "Check the MUSICKIT settings (team ID, key ID, and the key text or external .p8 file), then restart the server." }, { status: 503, headers });
  }
}

// Hosted servers pass the key's text in MUSICKIT_PRIVATE_KEY; local setups point MUSICKIT_KEY_PATH at a .p8 file
// outside the project folder.
async function privateKey() {
  // Pasted values often keep the quotes from .env files, and some editors turn line breaks into \n.
  const text = process.env.MUSICKIT_PRIVATE_KEY?.trim().replace(/^(["'])([\s\S]*)\1$/, "$2").trim().replace(/\\n/g, "\n");
  if (text) {
    if (!text.includes("-----BEGIN PRIVATE KEY-----") || !text.includes("-----END PRIVATE KEY-----"))
      throw Error("MUSICKIT_PRIVATE_KEY must hold the whole .p8 text, including the BEGIN and END lines");
    return text;
  }
  const filename = process.env.MUSICKIT_KEY_PATH;
  if (!filename) throw Error("neither MUSICKIT_PRIVATE_KEY nor MUSICKIT_KEY_PATH is set");
  if (!path.isAbsolute(filename) || !filename.toLowerCase().endsWith(".p8")) throw Error("MUSICKIT_KEY_PATH must be an absolute path to a .p8 file");
  const keyPath = await realpath(filename);
  const rel = path.relative(await realpath(process.cwd()), keyPath);
  if (!(rel.startsWith(".." + path.sep) || path.isAbsolute(rel))) throw Error("the .p8 file must be outside the project folder");
  return readFile(keyPath);
}
