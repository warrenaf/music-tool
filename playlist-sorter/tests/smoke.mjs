// Run after npm run build with Chrome on macOS or Edge on Windows.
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

  browser = await chromium.launch({ channel: process.platform === "darwin" ? "chrome" : "msedge" });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const duplicateKeyErrors = [];
  page.on("console", message => {
    if (message.text().includes("Encountered two children with the same key")) duplicateKeyErrors.push(message.text());
  });
  const song = i => ({ id: "i." + i, type: "library-songs", attributes: { name: "Song " + i, artistName: i === 10 ? "Artist B" : "Artist A", genreNames: [i === 1 ? "Pop" : "Rock"], artwork: {url:"https://test.mzstatic.com/cover/{w}x{h}.gif"} } });
  const catalogSong = i => ({ ...song(i), id: "c" + i, type: "songs" });
  const source = { id: "source", type: "library-playlists", attributes: { name: "My source" } };
  const mixSource = {...source, id:"mix", attributes:{name:"Mixed pool"}};
  const mixArtists = [
    ["Bad Idea Right?", "Olivia Rodrigo", "Pop"], ["Bulletproof", "La Roux", "Pop"],
    ["Zombie", "The Cranberries", "Rock"], ["Bring Me to Life", "Evanescence", "Rock"],
    ["Transportin", "Kodak Black", "Hip-Hop/Rap"], ["Fu-Gee-La", "Fugees", "Hip-Hop/Rap"]
  ];
  const mixSongs = mixArtists.flatMap(([title, artistName, genre], i) =>
    Array.from({length:6}, (_,j) => ({...song(i), id:"mix-" + i + "-" + j,
      attributes:{name:j ? title + " " + j : title, artistName, genreNames:[genre]}})));
  const outputs = ["Favorites", "Archive"].map(name =>
    ({id:name, type:"library-playlists", attributes:{name, canEdit:true}}));
  const writes = [];
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin === base) return route.continue();
    if (url.hostname === "js-cdn.music.apple.com") return route.fulfill({ contentType: "application/javascript", body:
      "let attempts = 0; window.MusicKit = { PlaybackStates: {completed:10, ended:5, playing:2, paused:3}, configure: async () => ({ authorize: async () => { if (++attempts === 1) throw Error(); return 'test-user' }, unauthorize: async () => {}, addEventListener: (name, cb) => { window.playerEvent = cb }, removeEventListener: () => {}, setQueue: async options => { window.queuedSong = options.song; window.playhead = 0 }, get currentPlaybackTime() { return window.playhead ?? 0 }, get currentPlaybackDuration() { return 180 }, seekToTime: async seconds => { window.playhead = seconds }, play: async () => { window.playingSong = true }, pause: async () => { window.playingSong = false } }) }; document.dispatchEvent(new Event('musickitloaded'));" });
    if (url.hostname === "test.mzstatic.com") return route.fulfill({
      contentType: "image/gif", body: Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64")
    });
    if (url.hostname !== "api.music.apple.com") return route.abort();
    if (url.pathname.endsWith("/storefront")) return route.fulfill({ json: { data: [{ id: "us" }] } });
    if (url.pathname.endsWith("/search")) {
      const results = Object.fromEntries(url.searchParams.get("types").split(",").map(type => {
        const data = type === "songs" ? [catalogSong(0), catalogSong(8)] :
          type === "library-songs" ? [song(0), song(10)] : type === "library-playlists" ? [url.searchParams.get("term") === "Mixed pool" ? mixSource : source] : [];
        return [type, { data }];
      }));
      return route.fulfill({ json: { results } });
    }
    if (url.pathname === "/v1/me/library/playlists") return route.fulfill({json:{data:outputs}});
    if (/\/(Favorites|Archive)\/tracks$/.test(url.pathname)) {
      if (route.request().method() === "POST") {
        writes.push({path:url.pathname, track:route.request().postDataJSON().data[0]});
        return route.fulfill({status:204});
      }
      return route.fulfill({json:{data:url.pathname.includes("/Archive/") ? [song(0), song(1), song(10)] : []}});
    }
    if (url.pathname === "/v1/me/library/playlists/source/tracks") {
      return route.fulfill({ json: { data: [song(0), song(1)] } });
    }
    if (url.pathname === "/v1/me/library/playlists/mix/tracks") return route.fulfill({json:{data:mixSongs}});
    return route.abort();
  });
  await page.goto(base);
  const button = name => page.getByRole("button", { name, exact: true });
  await button("Connect Apple Music").click();
  await page.getByText(/Sign-in did not finish/).waitFor();
  await button("Connect Apple Music").click();
  await page.getByRole("checkbox", {name:"Songs",exact:true}).check();
  await page.getByLabel("Source name").fill("My source");
  await button("Search").click();
  const sources = page.getByRole("list", {name:"Source search results"});
  await sources.getByRole("checkbox", {name:/My source/}).check();
  await sources.getByRole("checkbox", {name:/Song 0/}).check();
  await sources.getByRole("checkbox", {name:/Song 10/}).check();
  await page.getByLabel("What do you want to hear?").fill("Rock by Artist B");
  await button("Start listening").click();
  await page.getByText("3 songs in pool").waitFor();
  const playback = page.getByRole("region", {name:"Playback"});
  await playback.waitFor();
  assert.equal(await playback.getByText("Up next", {exact:true}).count(), 0);
  assert.equal(await playback.getByRole("button", {name:"Start a new session"}).count(), 0);
  assert.equal(await page.getByRole("heading", {name:"Song pool"}).count(), 0);
  await button("Pause").click();
  const rotation = () => page.locator(".vinyl").evaluateAll(records => records.map(record => getComputedStyle(record).animationPlayState));
  assert.deepEqual(await rotation(), ["paused", "paused"]);
  await button("Play").click();
  assert.deepEqual(await rotation(), ["running", "running"]);
  for (const viewport of [{width:1366, height:768}, {width:390, height:844}]) {
    await page.setViewportSize(viewport);
    assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1));
    assert.ok(await playback.evaluate(panel => panel.scrollHeight <= panel.clientHeight + 1));
  }
  const slider = page.getByRole("slider", {name:"Playback position"});
  await slider.press("Home");
  const bounds = await slider.boundingBox();
  await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.waitForFunction(() => window.playhead > 80 && window.playhead < 100);
  assert.match(await slider.getAttribute("aria-valuetext"), /of 3:00$/);
  const explanation = page.getByLabel("Why did you give this rating?");
  assert.equal(await explanation.count(), 0);
  await button("Rate 9 out of 10").click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Rate 9 out of 10"]')?.getAttribute("aria-pressed") === "true");
  await button("Rating note").click();
  await explanation.fill("The warm acoustic guitar fits this mood.");
  const feedbackRequest = page.waitForRequest(req => req.url().endsWith("/api/curate") &&
    req.postDataJSON().texts.includes("The warm acoustic guitar fits this mood."));
  await button("Submit feedback").click();
  await feedbackRequest;
  await page.getByText("Feedback submitted.", {exact:true}).waitFor();
  await page.getByText("Listening direction", {exact:true}).click();
  await page.getByLabel("What do you want to hear?").fill("Mellow pop");
  await button("Update direction").click();
  await page.waitForFunction(() => document.querySelector(".track-art")?.naturalWidth > 0);
  await button("Add to playlist").click();
  await page.getByRole("dialog", {name:"Set output"}).waitFor();
  await page.getByLabel("Default playlist").selectOption("Favorites");
  await button("Save and add track").click();
  await page.getByText("Added to Favorites.", {exact:true}).waitFor();
  await button("Already in playlist").waitFor();
  assert.equal(await button("Already in playlist").isDisabled(), true);
  assert.equal(writes.length, 1);
  await button("Change output").click();
  await page.getByLabel("Default playlist").selectOption("Archive");
  await button("Save output").click();
  assert.equal(writes.length, 1);

  await button("Mystery tracks").click();
  assert.equal(await button("Mystery tracks").getAttribute("aria-pressed"), "true");
  const prior = await page.evaluate(() => window.queuedSong);
  await page.evaluate(() => window.playerEvent({state:10}));
  await page.getByRole("heading", {name:"Song 8",exact:true}).waitFor();
  await button("Mystery tracks").click();
  assert.equal(await button("Mystery tracks").getAttribute("aria-pressed"), "false");
  await button("Previous track").click();
  await page.waitForFunction(expected => window.queuedSong === expected, prior);
  await button("Already in playlist").waitFor();
  assert.equal(await button("Already in playlist").isDisabled(), true);
  assert.equal(writes.length, 1);
  await button("Skip").click();
  await page.getByRole("heading", {name:"Song 8",exact:true}).waitFor();
  await button("Add to playlist").click();
  await page.getByText("Added to Archive.", {exact:true}).waitFor();
  assert.deepEqual(writes[1], {path:"/v1/me/library/playlists/Archive/tracks", track:{id:"c8",type:"songs"}});
  await button("Rate 9 out of 10").click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Rate 9 out of 10"]')?.getAttribute("aria-pressed") === "true");
  await button("Skip").click();
  await page.waitForFunction(() => window.queuedSong !== "c8" && window.playingSong === true);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button("Start a new session").click();
  await page.getByRole("heading", {name:"Song pool"}).waitFor();
  assert.equal(await page.getByRole("region", {name:"Playback"}).count(), 0);
  assert.equal(await page.evaluate(() => window.playingSong), false);
  assert.equal(await page.getByLabel("What do you want to hear?").inputValue(), "Mellow pop");
  assert.equal(await sources.getByRole("checkbox", {name:/My source/}).isChecked(), true);
  await button("Start listening").click();
  assert.equal(await button("Rate 9 out of 10").getAttribute("aria-pressed"), "false");
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("sleevenote:output")).id), "Archive");
  await button("Rate 7 out of 10").click();
  await button("Rating note").click();
  await explanation.fill("Keep this guitar sound.");
  await button("Submit feedback").click();
  await page.getByText("Feedback submitted.", {exact:true}).waitFor();
  const savedTrack = await playback.getByRole("heading", {level:1}).textContent();
  await page.evaluate(() => { window.playhead = 73; });
  await button("Mystery tracks").click();
  await button("Queue songs").click();
  const queueDialog = page.getByRole("dialog", {name:"Queue songs"});
  await queueDialog.getByRole("searchbox", {name:"Song search"}).fill("Song 8");
  await queueDialog.getByRole("button", {name:"Search songs"}).click();
  await queueDialog.getByRole("button", {name:/Queue Song 8/}).click();
  await queueDialog.getByRole("button", {name:"Done"}).click();
  await button("Save session").click();
  await page.getByText("Session saved.", {exact:true}).waitFor();

  await page.reload();
  await button("Connect Apple Music").click();
  await page.getByText(/Sign-in did not finish/).waitFor();
  await button("Connect Apple Music").click();
  await button("Saved sessions").click();
  await page.getByRole("list", {name:"Saved sessions"}).getByRole("button", {name:/Mellow pop/}).click();
  assert.equal(await playback.getByRole("heading", {level:1}).textContent(), savedTrack);
  assert.equal(await button("Rate 7 out of 10").getAttribute("aria-pressed"), "true");
  await button("Rating note").click();
  assert.equal(await explanation.inputValue(), "Keep this guitar sound.");
  await button("Close").click();
  assert.equal(await button("Mystery tracks").getAttribute("aria-pressed"), "true");
  await button("Play").click();
  await page.waitForFunction(() => window.playhead === 73);
  await button("Skip").click();
  await page.getByRole("heading", {name:"Song 8",exact:true}).waitFor();
  await button("Mystery tracks").click();
  const queuedSignal = page.waitForRequest(req => req.url().endsWith("/api/curate") &&
    req.postDataJSON().texts.some(text => text.startsWith("Song 8.")));
  await button("Skip").click();
  await queuedSignal;
  await button("Start a new session").click();
  for (const name of ["My source", "Song 0", "Song 10"]) await button("Remove " + name).click();
  await page.getByLabel("Source name").fill("Mixed pool");
  await button("Search").click();
  await sources.getByRole("checkbox", {name:/Mixed pool/}).check();
  await page.getByLabel("What do you want to hear?").fill(
    "Cool songs to listen to while playing video games. These should be poppy (Bad Idea Right? by Olivia Rodrygo, Bulletproof by La Roux), hype (Zombie by The Cranberries, Bring Me to Life by Evanecence), or smooth listens (Transportin by Kodak Black, Fu-Gee-La by Fugees). Avoid playing the same artist or genre twice in a row.");
  await button("Start listening").click();
  await page.getByText("36 songs in pool").waitFor();
  await page.waitForFunction(() => window.queuedSong?.startsWith("mix-"));
  const played = [];
  for (let i = 0; i < 6; i++) {
    const id = await page.evaluate(() => window.queuedSong);
    played.push(mixSongs.find(song => song.id === id).attributes);
    if (i === 5) break;
    await button("Rate 10 out of 10").click();
    await button("Skip").click();
    await page.waitForFunction(previous => window.queuedSong !== previous, id);
  }
  assert.equal(new Set(played.slice(0, 3).map(track => track.genreNames[0])).size, 3);
  assert.equal(new Set(played.slice(3, 6).map(track => track.genreNames[0])).size, 3);
  for (let i = 1; i < played.length; i++) {
    assert.notEqual(played[i].genreNames[0], played[i - 1].genreNames[0]);
    assert.notEqual(played[i].artistName, played[i - 1].artistName);
  }
  assert.deepEqual(duplicateKeyErrors, []);
  console.log("Passed curation, cover art, playback history, mystery toggle, ratings, output playlists, saved sessions, and manual queue checks.");
} finally {
  await browser?.close();
  server.kill();
  await rm(keyFile, { force: true });
  await import("node:fs/promises").then(fs => fs.rmdir(folder));
}

