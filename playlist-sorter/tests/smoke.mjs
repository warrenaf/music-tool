// Run after npm run build on Windows with Microsoft Edge installed.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

const folder = await mkdtemp(path.join(tmpdir(), "sleevenote-test-"));
const keyFile = path.join(folder, "test.p8");
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
await writeFile(keyFile, privateKey.export({ type: "pkcs8", format: "pem" }));
const base = "http://127.0.0.1:31874";
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "31874"], {
  windowsHide: true, stdio: "ignore", env: { ...process.env, MUSICKIT_TEAM_ID: "TESTTEAM00", MUSICKIT_KEY_ID: "TESTKEY000", MUSICKIT_KEY_PATH: keyFile }
});
let browser;
try {
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw Error("Test server could not start");
    if (await fetch(base).then(r => r.ok).catch(() => false)) break;
    await delay(100);
  }
  const issue = origin => fetch(base + "/api/developer-token", { method: "POST", headers: { origin } });
  assert.equal((await issue("https://example.org")).status, 403);
  const issued = await issue(base);
  assert.equal(issued.status, 200);
  assert.match(issued.headers.get("cache-control"), /no-store/);
  const [header, payload, sig] = (await issued.json()).token.split(".");
  const decode = value => JSON.parse(Buffer.from(value, "base64url"));
  assert.deepEqual(decode(header), { alg: "ES256", kid: "TESTKEY000" });
  const claims = decode(payload);
  assert.deepEqual(claims.origin, [base]);
  assert.equal(claims.iss, "TESTTEAM00");
  assert.equal(claims.exp - claims.iat, 3600);
  assert.ok(verify("sha256", Buffer.from(header + "." + payload), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url")));

  browser = await chromium.launch({ channel: "msedge" });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  let mode = "normal";
  let storefrontAvailable = false;
  let savedTrackVisible = false;
  let libraryReads = 0;
  let libraryArtistAlbumReads = 0;
  const writes = [];
  const song = i => ({ id: "i." + i, type: "library-songs", attributes: { name: "Song " + i, artistName: i === 10 ? "Artist B" : "Artist A", genreNames: [i === 1 ? "Pop" : "Rock"] } });
  const resource = (id, type, name, canEdit) => ({ id, type, attributes: { name, canEdit } });
  const catalogSong = i => ({ ...song(i), id: "c" + i, type: "songs", relationships: { artists: { data: [{ id: "A" }] } } });
  const artist = id => resource(id, "library-artists", "Artist " + id);
  const output = resource("out", "library-playlists", "My output", true);
  const second = resource("second", "library-playlists", "Second output", true);
  const duplicate = resource("duplicate", "library-playlists", "Already saved output", true);
  const source = resource("source", "library-playlists", "My source", false);
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin === base) return route.continue();
    if (url.hostname === "js-cdn.music.apple.com") return route.fulfill({ contentType: "application/javascript", body:
      "let attempts = 0; window.MusicKit = { configure: async () => ({ authorize: async () => { if (++attempts === 1) throw Error(); return 'test-user' }, unauthorize: async () => {}, setQueue: async options => { window.queuedSong = options.song }, play: async () => { window.playingSong = true }, pause: async () => { window.playingSong = false } }) }; document.dispatchEvent(new Event('musickitloaded'));" });
    if (url.hostname !== "api.music.apple.com") return route.abort();
    if (url.pathname.endsWith("/storefront")) return storefrontAvailable
      ? route.fulfill({ json: { data: [{ id: "us" }] } })
      : route.fulfill({ status: 404, json: {} });
    if (url.pathname.endsWith("/search")) {
      const type = url.searchParams.get("types");
      const data = type.endsWith("artists") ? [artist("A"), artist("B")].map(item => ({ ...item, type })) : [source];
      return route.fulfill({ json: { results: { [type]: { data } } } });
    }
    if (url.pathname === "/v1/me/library/playlists" && route.request().method() === "GET") return route.fulfill({ json: { data: [output, second, duplicate, source] } });
    if (url.pathname.endsWith("/artists/A/albums")) {
      if (url.pathname.includes("/library/")) libraryArtistAlbumReads++;
      return route.fulfill({ json: { data: [resource("albumA", url.pathname.includes("/catalog/") ? "albums" : "library-albums", "Album A")] } });
    }
    if (url.pathname.endsWith("/artists/B/albums")) return route.fulfill({ json: { data: [resource("albumB", "library-albums", "Album B")] } });
    if (url.pathname.endsWith("/tracks")) {
      if (route.request().method() === "POST") {
        writes.push({ path: url.pathname, body: route.request().postDataJSON() });
        if (mode === "unknown" && url.pathname.includes("/second/")) return route.abort();
        return route.fulfill({ status: 204, body: "" });
      }
      if (url.pathname.includes("/out/") && savedTrackVisible) {
        return route.fulfill({ json: { data: [catalogSong(0)] } });
      }
      const data = url.pathname.includes("/catalog/") ? [catalogSong(0), catalogSong(1)] :
        url.pathname.includes("/albumA/") ? [song(0), song(1)] :
        url.pathname.includes("/albumB/") ? [song(10)] :
        url.pathname.includes("/source/") ? [song(0), song(1)] : url.pathname.includes("/duplicate/") ? [{ ...song(0), attributes: { ...song(0).attributes, playParams: { catalogId: "c0" } } }] : [];
      return route.fulfill({ json: { data } });
    }
    if (url.pathname.endsWith("/genres")) return route.fulfill({ json: { data: [resource("21", "genres", "Rock")] } });
    if (url.pathname.endsWith("/charts")) {
      assert.equal(url.searchParams.get("genre"), "21");
      const chart = url.searchParams.has("offset") ? { data: [catalogSong(10)] } : { data: [catalogSong(0)], next: "/v1/catalog/us/charts?genre=21&types=songs&offset=1" };
      return route.fulfill({ json: { results: { songs: [chart] } } });
    }
    if (url.pathname.endsWith("/songs")) {
      if (mode === "expired") return route.fulfill({ status: 403, json: {} });
      if (mode === "empty") return route.fulfill({ json: { data: [] } });
      if (url.searchParams.get("limit") === "100") {
        libraryReads++;
        return route.fulfill({ json: { data: [song(0), song(1), song(10)] } });
      }
      assert.equal(url.searchParams.get("limit"), "10");
      return route.fulfill({ json: url.searchParams.has("offset") ? { data: [song(10)] } :
        { data: Array.from({ length: 10 }, (_, i) => song(i)), next: "/v1/me/library/songs?offset=10" } });
    }
    if (url.pathname.endsWith("/playlists") && route.request().method() === "POST") {
      writes.push({ path: url.pathname, body: route.request().postDataJSON() });
        if (mode === "unknown" && url.pathname.includes("/second/")) return route.abort();
      await delay(100);
      return mode === "unknown" ? route.abort() : route.fulfill({ status: 201, json: {} });
    }
    return route.abort();
  });
  await page.goto(base);
  const button = name => page.getByRole("button", { name, exact: true });
  await button("Connect Apple Music").click();
  await page.getByText(/Sign-in did not finish/).waitFor();
  await button("Connect Apple Music").click();
  await button("Find Song").waitFor();
  assert.equal(await button("Add").count(), 0);
  await page.getByText("Output playlists", { exact: false }).first().click();
  await button("Load my playlists").click();
  for (const name of ["My output", "Second output", "Already saved output"]) {
    await page.getByRole("checkbox", { name, exact: true }).check();
  }
  assert.equal(await page.getByRole("checkbox", { name: /My source/ }).isDisabled(), true);
  await page.locator("summary").filter({ hasText: "Output playlists" }).click();
  assert.equal(await button("Add").count(), 0);
  await page.evaluate(() => { Math.random = () => 0.4; });
  await button("Find Song").click();
  await page.getByRole("heading", { name: "Song 1", exact: true }).waitFor();

  await page.locator("summary").filter({ hasText: "Song criteria" }).click();
  await page.getByLabel("Search artists").fill("Artist A");
  await button("Search criteria").click();
  await button("Add Artist A").click();
  await button("Find Song").click();
  await page.getByRole("heading", { name: "Song 0", exact: true }).waitFor();
  assert.equal(libraryReads, 1);
  assert.equal(libraryArtistAlbumReads, 0);
  await page.getByRole("switch").check();
  await page.getByLabel("Filter category").selectOption("genres");
  await page.getByLabel("Search genres", { exact: true }).fill("Rock");
  await button("Search criteria").click();
  await page.getByText(/while looking up your Apple Music region \(404\)/).waitFor();
  storefrontAvailable = true;
  await button("Search criteria").click();
  await button("Add Rock").click();
  await page.locator("summary").filter({ hasText: "Song criteria" }).click();
  await page.evaluate(() => { Math.random = () => 0; });
  await button("Find Song").click();
  await page.getByRole("heading", { name: "Song 0", exact: true }).waitFor();
  assert.equal(writes.length, 0);
  await button("Play song").click();
  await button("Pause").waitFor();
  assert.equal(await page.evaluate(() => window.queuedSong), "c0");
  assert.equal(await page.evaluate(() => window.playingSong), true);
  await page.getByRole("slider", { name: "Volume" }).press("Home");
  await page.getByText("0%", { exact: true }).waitFor();
  const destinationList = page.getByRole("group", { name: "Add to playlists" });
  for (const name of ["My output", "Second output", "Already saved output"]) {
    await destinationList.getByRole("checkbox", { name, exact: true }).check();
  }
  mode = "unknown";
  await button("Add").evaluate(b => { b.click(); b.click(); });
  await page.getByText("Already in playlist", { exact: true }).waitFor();
  await page.getByText(/Add could not be confirmed/).waitFor();
  await page.getByText(/Apple accepted the add/).waitFor();
  await button("Add").waitFor();
  assert.equal(await page.getByText("Added and verified in Apple Music", { exact: true }).count(), 0);
  savedTrackVisible = true;
  await button("Check playlist again: My output").click();
  await page.getByText("Added and verified in Apple Music", { exact: true }).waitFor();
  assert.deepEqual(writes, ["out", "second"].map(id => ({
    path: "/v1/me/library/playlists/" + id + "/tracks",
    body: { data: [{ id: "c0", type: "songs" }] }
  })));
  assert.equal(await button("Add").isDisabled(), true);
  await button("Next song").click();
  await page.getByRole("heading", { name: "Song 10", exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.playingSong), false);
  assert.equal(await destinationList.getByRole("checkbox", { checked: true }).count(), 0);
  await button("Previous song").click();
  await page.getByRole("heading", { name: "Song 0", exact: true }).waitFor();
  await button("Next song").click();
  await page.getByRole("heading", { name: "Song 10", exact: true }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log("Passed token checks and mocked random song, playback, and multi-playlist flow.");
} finally {
  await browser?.close();
  server.kill();
  await rm(keyFile, { force: true });
  await import("node:fs/promises").then(fs => fs.rmdir(folder));
}

