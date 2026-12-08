import { allowedOrigin, backendHeaders, preflight } from "../../../lib/backend-access";
import { clientAddress, rateLimited } from "../../../lib/rate-limit";
import { createPrivateKey, sign } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";

export const OPTIONS = preflight;
export const runtime = "nodejs";

// Tokens are reused per origin until 10 minutes before expiry, so repeated requests cost no signing.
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
    if (cached && cached.expiresAt - iat > 600) return Response.json(cached, { headers });
    const { MUSICKIT_TEAM_ID: iss, MUSICKIT_KEY_ID: kid } = process.env;
    if (!iss || !kid) throw Error();
    const key = createPrivateKey(await privateKey());
    if (key.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw Error();
    const exp = iat + 3600;
    const encode = (data: object) => Buffer.from(JSON.stringify(data)).toString("base64url");
    const input = encode({ alg: "ES256", kid }) + "." + encode({ iss, iat, exp, origin: [origin] });
    const signature = sign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" });
    const result = { token: input + "." + signature.toString("base64url"), expiresAt: exp };
    if (issued.size > 100) issued.clear();
    issued.set(origin, result);
    return Response.json(result, { headers });
  } catch {
    return Response.json({ error: "Check the MUSICKIT settings (team ID, key ID, and the key text or external .p8 file), then restart the server." }, { status: 503, headers });
  }
}

// Hosted servers pass the key's text in MUSICKIT_PRIVATE_KEY; local setups point MUSICKIT_KEY_PATH at a .p8 file
// outside the project folder.
async function privateKey() {
  const text = process.env.MUSICKIT_PRIVATE_KEY?.trim();
  if (text) return text.replace(/\\n/g, "\n");
  const filename = process.env.MUSICKIT_KEY_PATH;
  if (!filename || !path.isAbsolute(filename) || !filename.toLowerCase().endsWith(".p8")) throw Error();
  const keyPath = await realpath(filename);
  const rel = path.relative(await realpath(process.cwd()), keyPath);
  if (!(rel.startsWith(".." + path.sep) || path.isAbsolute(rel))) throw Error();
  return readFile(keyPath);
}
