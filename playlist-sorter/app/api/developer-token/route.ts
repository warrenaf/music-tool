import { createPrivateKey, sign } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { isIPv4 } from "node:net";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

function localOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return null;
  const url = new URL(origin);
  if (url.host !== request.headers.get("host") || origin !== url.origin) return null;
  const host = url.hostname;
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(host);
  const lan = isIPv4(host) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
  if (loopback && ["http:", "https:"].includes(url.protocol)) return origin;
  return lan && url.protocol === "https:" ? origin : null;
}

export async function POST(request: Request) {
  try {
    const origin = localOrigin(request);
    if (!origin) return Response.json({ error: "Use localhost on the PC or private Wi-Fi HTTPS." }, { status: 403, headers });
    const { MUSICKIT_TEAM_ID: iss, MUSICKIT_KEY_ID: kid, MUSICKIT_KEY_PATH: filename } = process.env;
    if (!iss || !kid || !filename || !/^[a-z]:[\\/]/i.test(filename) || !filename.toLowerCase().endsWith(".p8")) throw Error();
    const keyPath = await realpath(filename);
    const rel = path.relative(await realpath(process.cwd()), keyPath);
    if (!(rel.startsWith(".." + path.sep) || path.isAbsolute(rel))) throw Error();
    const key = createPrivateKey(await readFile(keyPath));
    if (key.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw Error();
    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + 3600;
    const encode = (data: object) => Buffer.from(JSON.stringify(data)).toString("base64url");
    const input = encode({ alg: "ES256", kid }) + "." + encode({ iss, iat, exp, origin: [origin] });
    const signature = sign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" });
    return Response.json({ token: input + "." + signature.toString("base64url"), expiresAt: exp }, { headers });
  } catch {
    return Response.json({ error: "Check the three MUSICKIT settings and the external .p8 file, then restart the server." }, { status: 503, headers });
  }
}
