// Public token service: no access code, origin allow-list, token reuse and rate limiting.
// Run after npm run build.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const folder = await mkdtemp(path.join(tmpdir(), "distillate-token-"));
const keyFile = path.join(folder, "test.p8");
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
await writeFile(keyFile, privateKey.export({ type: "pkcs8", format: "pem" }));
const base = "http://127.0.0.1:31875";
const web = "https://distillate.example.com";
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "31875"], {
  windowsHide: true, stdio: "ignore", env: { ...process.env, ANTHROPIC_API_KEY: "", DISTILLATE_WEB_ORIGIN: web, DISTILLATE_NATIVE_ORIGINS: "https://tauri.localhost",
    DISTILLATE_ACCESS_CODE: "", DISTILLATE_TOKEN_RATE_LIMIT: "3", MUSICKIT_TEAM_ID: "TESTTEAM00", MUSICKIT_KEY_ID: "TESTKEY000", MUSICKIT_KEY_PATH: keyFile, MUSICKIT_PRIVATE_KEY: "" }
});
try {
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw Error("Test server could not start");
    if (await fetch(base).then(r => r.ok).catch(() => false)) break;
    await delay(100);
  }
  assert.doesNotMatch(await (await fetch(base)).text(), /access code/i, "public website shows no access-code screen");
  const issue = (origin, ip = "203.0.113.1") => fetch(base + "/api/developer-token", { method: "POST", headers: { origin, "x-forwarded-for": ip } });
  assert.equal((await issue("https://example.org")).status, 403);
  assert.equal((await issue(base)).status, 403, "loopback is not trusted once a public origin is set");
  const first = await issue("https://tauri.localhost");
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("access-control-allow-origin"), "https://tauri.localhost");
  const token = (await first.json()).token;
  const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url"));
  assert.deepEqual(claims.origin, ["https://tauri.localhost"]);
  const second = await issue(web);
  assert.equal(second.status, 200);
  assert.deepEqual(JSON.parse(Buffer.from((await second.json()).token.split(".")[1], "base64url")).origin, [web]);
  assert.equal((await (await issue("https://tauri.localhost")).json()).token, token, "token is reused per origin");
  const limited = await issue("https://tauri.localhost");
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("retry-after")) > 0);
  assert.equal((await issue("https://tauri.localhost", "203.0.113.2")).status, 200, "other clients are unaffected");
} finally {
  server.kill();
  await rm(folder, { recursive: true, force: true });
}

// Hosted servers pass the key text in an environment variable, often pasted on one line with \n escapes.
const hosted = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "31874"], {
  windowsHide: true, stdio: "ignore", env: { ...process.env, ANTHROPIC_API_KEY: "", DISTILLATE_WEB_ORIGIN: web, DISTILLATE_NATIVE_ORIGINS: "",
    DISTILLATE_ACCESS_CODE: "", MUSICKIT_TEAM_ID: "TESTTEAM00", MUSICKIT_KEY_ID: "TESTKEY000", MUSICKIT_KEY_PATH: "",
    MUSICKIT_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).trim().replaceAll("\n", "\\n") }
});
try {
  for (let i = 0; i < 100; i++) {
    if (hosted.exitCode !== null) throw Error("Hosted test server could not start");
    if (await fetch("http://127.0.0.1:31874").then(r => r.ok).catch(() => false)) break;
    await delay(100);
  }
  const response = await fetch("http://127.0.0.1:31874/api/developer-token", { method: "POST", headers: { origin: web } });
  assert.equal(response.status, 200, "key text in MUSICKIT_PRIVATE_KEY signs tokens");
  const [head, body, signature] = (await response.json()).token.split(".");
  assert.ok(verify("sha256", Buffer.from(head + "." + body), { key: createPublicKey(privateKey), dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")));
  console.log("Token service test passed");
} finally {
  hosted.kill();
}
