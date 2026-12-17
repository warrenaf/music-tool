// Run after npm run build with Chrome on macOS or Edge on Windows.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { env, pipeline } from "@huggingface/transformers";
import { chromium } from "playwright-core";

const folder = await mkdtemp(path.join(tmpdir(), "distillate-test-"));
const keyFile = path.join(folder, "test.p8");
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
await writeFile(keyFile, privateKey.export({ type: "pkcs8", format: "pem" }));
const base = "http://127.0.0.1:31874";
// ANTHROPIC_API_KEY is blanked so a real key in .env.local is never used by tests.
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "31874"], {
  windowsHide: true, stdio: "ignore", env: { ...process.env, ANTHROPIC_API_KEY:"", DISTILLATE_NATIVE_ORIGINS:"tauri://localhost,https://tauri.localhost", DISTILLATE_WEB_ORIGIN:"", DISTILLATE_ACCESS_CODE:"test-access", MUSICKIT_TEAM_ID: "TESTTEAM00", MUSICKIT_KEY_ID: "TESTKEY000", MUSICKIT_KEY_PATH: keyFile, MUSICKIT_PRIVATE_KEY: "" }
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
  for (const origin of ["tauri://localhost", "https://tauri.localhost"]) {
    const headers = {origin, authorization:"Bearer test-access"};
    for (const route of ["/api/access", "/api/developer-token"]) {
      const url = base + route;
      const preflight = await fetch(url, {method:"OPTIONS", headers:{origin}});
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
      assert.equal((await fetch(url, {method:"POST", headers:{origin}})).status, 403);
    }
    assert.equal((await fetch(base + "/api/access", {method:"POST", headers})).status, 204);
    const issued = await fetch(base + "/api/developer-token", {method:"POST", headers});
    assert.deepEqual(JSON.parse(Buffer.from((await issued.json()).token.split(".")[1], "base64url")).origin, [origin]);
  }
  for (const origin of ["null", "https://tauri.localhost.example.org"]) {
    const denied = await fetch(base + "/api/access", {method:"POST", headers:{origin, authorization:"Bearer test-access"}});
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get("access-control-allow-origin"), null);
  }
  const issued = await issue(base);
  assert.equal(issued.status, 200);
  assert.match(issued.headers.get("cache-control"), /no-store/);
  const [header, payload, sig] = (await issued.json()).token.split(".");
  const decode = value => JSON.parse(Buffer.from(value, "base64url"));
  assert.deepEqual(decode(header), { alg: "ES256", kid: "TESTKEY000" });
  const claims = decode(payload);
  assert.deepEqual(claims.origin, [base]);
  assert.equal(claims.iss, "TESTTEAM00");
  assert.equal(claims.exp - claims.iat, 30 * 86400);
  assert.ok(verify("sha256", Buffer.from(header + "." + payload), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url")));

  browser = await chromium.launch({ channel: process.platform === "darwin" ? "chrome" : "msedge" });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, hasTouch: true });
  const duplicateKeyErrors = [];
  page.on("console", message => {
    if (message.text().includes("Encountered two children with the same key")) duplicateKeyErrors.push(message.text());
  });
  const song = i => ({ id: "i." + i, type: "library-songs", attributes: { name: "Song " + i, artistName: i === 10 ? "Artist B" : "Artist A", genreNames: [i === 1 ? "Pop" : "Rock"], artwork: {url:"https://test.mzstatic.com/cover/{w}x{h}.gif"} } });
  const catalogSong = i => ({ ...song(i), id: "c" + i, type: "songs" });
  const source = { id: "source", type: "library-playlists", attributes: { name: "My source" } };
  const anime = [["Hikaru Nara", "Goose house"], ["Oto no Naru Hou e", "Goose house"], ["Sayonara no Natsu", "Goose house"], ["secret base", "ZONE"],
    ["Kimi Sae Ireba", "Goose house"], ["Sora to Tsubasa", "Goose house"], ["Bokura no Uta", "Goose house"], ["Hoshi no Kakera", "Goose house"]]
    .map(([name, artistName], i) => ({...catalogSong(60 + i), attributes:{...catalogSong(60 + i).attributes, name, artistName, genreNames:["Anime"]}}));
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
  const playlistReads = {Favorites:0, Archive:0};
  let releaseFirstAdd;
  const firstAdd = new Promise(resolve => { releaseFirstAdd = resolve; });
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin === base) return route.continue();
    if (url.hostname === "js-cdn.music.apple.com") return route.fulfill({ contentType: "application/javascript", body:
      "let attempts = 0; window.MusicKit = { PlaybackStates: {completed:10, ended:5, playing:2, paused:3}, configure: async ({app}) => (window.musicKitApp = app.name, { get isAuthorized() { return !!sessionStorage.getItem('test-user') }, get musicUserToken() { return sessionStorage.getItem('test-user') ?? undefined }, authorize: async () => { if (++attempts === 1) throw Error(); sessionStorage.setItem('test-user', 'test-user'); return 'test-user' }, unauthorize: async () => { sessionStorage.removeItem('test-user'); window.musicKitDisconnects = (window.musicKitDisconnects ?? 0) + 1; }, addEventListener: (name, cb) => { window.playerEvent = cb }, removeEventListener: () => {}, setQueue: async options => { if (window.failLoads > 0) { window.failLoads--; throw Error('One or more items could not be resolved: ' + options.song) } window.queuedSong = options.song; window.playhead = 0 }, get currentPlaybackTime() { return window.playhead ?? 0 }, get currentPlaybackDuration() { return 180 }, seekToTime: async seconds => { window.playhead = seconds }, play: async () => { window.playingSong = true }, pause: async () => { window.playingSong = false } }) }; document.dispatchEvent(new Event('musickitloaded'));" });
    if (url.hostname === "test.mzstatic.com") return route.fulfill({
      contentType: "image/gif", body: Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64")
    });
    if (url.hostname !== "api.music.apple.com") return route.abort();
    if (url.pathname.endsWith("/storefront")) return route.fulfill({ json: { data: [{ id: "us" }] } });
    if (url.pathname.endsWith("/search")) {
      const term = url.searchParams.get("term");
      const catalogMatches = /late-night jazz/i.test(term) ? [catalogSong(42), catalogSong(43)] :
        /ambient synth/i.test(term) ? [catalogSong(51), catalogSong(52), catalogSong(53)] :
        /song 77/i.test(term) ? [catalogSong(77)] :
        /hyperpop/i.test(term) ? [{...catalogSong(90), attributes:{...catalogSong(90).attributes, name:"Something Hyperpop"}}] :
        /goose house/i.test(term) ? anime : /zone/i.test(term) ? [anime[3]] :
        [catalogSong(0), catalogSong(8)];
      const results = Object.fromEntries(url.searchParams.get("types").split(",").map(type => {
        const data = type === "songs" ? catalogMatches :
          type === "playlists" ? (/hyperpop/i.test(term) ? [{id:"pl.hyperpop", type:"playlists", attributes:{name:"Hyperpop Essentials"}}] : []) :
          type === "library-songs" ? [song(0), song(10)] : type === "library-playlists" ? [url.searchParams.get("term") === "Mixed pool" ? mixSource : source] : [];
        return [type, { data }];
      }));
      return route.fulfill({ json: { results } });
    }
    if (url.pathname === "/v1/me/library/playlists") return route.fulfill({json:{data:outputs}});
    if (/\/(Favorites|Archive)\/tracks$/.test(url.pathname)) {
      const playlist = url.pathname.split("/").at(-2);
      if (route.request().method() === "POST") {
        writes.push({path:url.pathname, track:route.request().postDataJSON().data[0]});
        if (playlist === "Favorites") await firstAdd;
        return route.fulfill({status:204});
      }
      playlistReads[playlist]++;
      if (playlist === "Favorites") return route.fulfill({json:{data:[]}});
      if (url.searchParams.has("offset")) {
        return route.fulfill({json:{data:[catalogSong(0), catalogSong(1), catalogSong(10)]}});
      }
      return route.fulfill({json:{data:[], next:url.pathname + "?offset=100"}});
    }
    if (url.pathname === "/v1/me/library/playlists/source/tracks") {
      return route.fulfill({ json: { data: [song(0), song(1)] } });
    }
    if (url.pathname === "/v1/catalog/us/playlists/pl.hyperpop/tracks") return route.fulfill({json:{data:[
      {id:"hp1", type:"songs", attributes:{name:"Ringtone", artistName:"Glitter Engine", genreNames:["Hyperpop"]}},
      {id:"hp2", type:"songs", attributes:{name:"Static Heart", artistName:"Glitter Engine", genreNames:["Hyperpop"]}}]}});
    if (url.pathname === "/v1/me/library/playlists/mix/tracks") return route.fulfill({json:{data:mixSongs}});
    return route.abort();
  });
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(url, options) {
        if (!String(url).includes("/inference/worker.js")) return new NativeWorker(url, options);
        // Preserve test fixtures while the real-worker suite verifies inference separately.
        return {
          onmessage:null, onerror:null, terminate(){},
          postMessage(data) {
            if (data.cancel) return;
            fetch("/__test/embed", {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({texts:data.texts})})
              .then(response=>response.json()).then(result=>this.onmessage?.({data:{id:data.id,...result}}))
              .catch(()=>this.onerror?.());
          }
        };
      }
    };
  });
  env.allowRemoteModels = false;
  env.localModelPath = process.cwd() + "/public/inference/models/";
  const encoder = await pipeline("feature-extraction","minilm",{dtype:"q8",device:"cpu"});
  await page.route("**/__test/embed", async route => {
    const {texts} = route.request().postDataJSON();
    const tensor = await encoder(texts,{pooling:"mean",normalize:true});
    const vectors = tensor.tolist();
    tensor.dispose();
    await route.fulfill({json:{vectors}});
  });
  await page.goto(base);
  const appName = await page.locator(".footer-brand").textContent();
  assert.match(appName, /^distillate$/i);
  assert.equal(await page.title(), `${appName} • Playlist curator`);
  assert.equal(await page.locator('meta[name="apple-mobile-web-app-title"]').getAttribute("content"), appName);
  const button = name => page.getByRole("button", { name, exact: true });
  const menu = page.getByRole("heading", {name:"Main menu",exact:true});
  // Sessions save themselves, so Exit goes straight back to the menu.
  async function leaveSession() {
    await button("Exit").click();
    await menu.waitFor();
  }
  // The titles and playback positions of sessions saved on this device.
  const storedSessions = () => page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open("sleevenote-sessions", 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const transaction = open.result.transaction(["sessions", "summaries"]);
      const summaries = transaction.objectStore("summaries").getAll();
      const snapshots = transaction.objectStore("sessions").getAll();
      transaction.oncomplete = () => {
        resolve(summaries.result.map((summary, i) => ({title:summary.title, position:snapshots.result[i]?.position})));
        open.result.close();
      };
    };
  }));
  async function waitForSaved(test) {
    for (let i = 0; i < 50; i++) {
      if ((await storedSessions()).some(test)) return;
      await page.waitForTimeout(100);
    }
    assert.fail(`No saved session matched: ${JSON.stringify(await storedSessions())}`);
  }
  // A new session starts with an empty direction; direction fills it in when given.
  async function openNew(direction) {
    if (await button("Exit").isVisible()) await leaveSession();
    await button("New Session").click();
    if (direction !== undefined) await page.getByLabel("What do you want to hear?").fill(direction);
  }
  await page.getByRole("heading", {name:"Connect your music"}).waitFor();
  assert.equal(await page.getByRole("button").count(), 1);
  await button("Connect music").click();
  await page.getByText(/Sign-in did not finish/).waitFor();
  await button("Connect music").click();
  await menu.waitFor();
  assert.equal(await page.getByRole("navigation", {name:"Main menu"}).getByRole("button").count(), 4);
  await button("How to Use").click();
  const topics = page.getByRole("list", {name:"Guide topics"});
  assert.equal(await topics.getByRole("button").count(), 10);
  await topics.getByRole("button", {name:/^Writing a direction/}).click();
  await page.getByRole("heading", {name:"Say what you want"}).waitFor();
  await page.getByText("Step 1 of 3").waitFor();
  await button("Next").click();
  await page.getByRole("heading", {name:"Describe the feel"}).waitFor();
  await button("Previous").click();
  await button("All topics").click();
  await topics.getByRole("button", {name:/^Adding to playlists/}).click();
  await button("Next").click();
  await button("Done").click();
  await topics.waitFor();
  await button("Back to menu").click();
  await button("Change Music Connection").click();
  await button("Back to menu").click();
  await button("Change Music Connection").click();
  await button("Disconnect music").click();
  await button("Connect music").click();
  await menu.waitFor();
  assert.equal(await page.evaluate(() => window.musicKitDisconnects), 1);
  assert.equal(await page.evaluate(() => window.musicKitApp), appName);
  const config = page.getByRole("region", {name:"Session configuration"});
  const playback = page.getByRole("region", {name:"Playback"});
  const signal = playback.locator(".disc-signal");
  const spectrum = playback.locator(".disc-spectrum");
  assert.equal(await playback.count(), 0);
  await button("Load Session").click();
  await page.getByText("No saved sessions yet.").waitFor();
  await button("Back to menu").click();
  await openNew();
  await config.waitFor();
  assert.equal(await button("Load Session").count(), 0);
  assert.equal(await button("Refresh session").count(), 0);
  await button("Select music sources").click();
  await page.getByRole("checkbox", {name:"Songs",exact:true}).check();
  await page.getByLabel("Source name").fill("My source");
  await button("Search").click();
  const sources = page.getByRole("list", {name:"Source search results"});
  await sources.getByRole("checkbox", {name:/My source/}).check();
  await sources.getByRole("checkbox", {name:/Song 0/}).check();
  await sources.getByRole("checkbox", {name:/Song 10/}).check();
  await button("Done").click();
  await page.getByLabel("What do you want to hear?").fill("Rock by Artist B");
  await button("Create new session").click();
  await page.getByText("3 songs in pool").waitFor();
  await playback.waitFor();
  assert.equal(await button("Create new session").count(), 0);
  assert.equal(await button("Load Session").count(), 0);
  // Up next lives in the queue, with Refresh beside it.
  const queueView = page.getByRole("dialog", {name:"Queue"});
  const chosenEntry = queueView.getByRole("list", {name:"Up next"}).locator("li", {hasText:"Chosen for you"});
  const openQueue = async () => { await button("Open queue").click(); await queueView.waitFor(); };
  const closeQueue = () => queueView.getByRole("button", {name:"Done"}).click();
  await openQueue();
  await queueView.getByText("Your next pick is chosen after 15 seconds of play.").waitFor();
  assert.equal(await queueView.getByRole("button", {name:"Refresh up next"}).isEnabled(), true);
  await closeQueue();
  assert.equal(await playback.getByRole("button", {name:"Start a new session"}).count(), 0);
  assert.equal(await page.getByRole("heading", {name:"Song pool"}).count(), 0);
  await button("Pause").click();
  const rotation = () => page.locator(".disc-motion").evaluateAll(records => records.map(record => getComputedStyle(record).animationPlayState));
  assert.deepEqual(await rotation(), ["paused", "paused"]);
  await button("Play").click();
  assert.deepEqual(await rotation(), ["running", "running"]);
  await page.waitForFunction(() => Number(document.querySelector(".disc-signal")?.getAttribute("opacity")) > 0.5);
  const initialSpectrum = await spectrum.first().getAttribute("d");
  await page.waitForFunction(initial => document.querySelector(".disc-spectrum")?.getAttribute("d") !== initial, initialSpectrum);
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.waitForFunction(() => document.querySelector(".disc-signal")?.getAttribute("opacity") === "0");
  assert.equal(await page.evaluate(() => window.playingSong), true);
  await page.emulateMedia({reducedMotion:"no-preference"});
  await page.waitForFunction(() => Number(document.querySelector(".disc-signal")?.getAttribute("opacity")) > 0.5);
  await button("Pause").click();
  await page.waitForFunction(() => Number(document.querySelector(".disc-signal")?.getAttribute("opacity")) === 0);
  await button("Play").click();
  const playingTrack = await page.evaluate(() => window.queuedSong);
  await button("Enter fullscreen").click();
  await button("Exit fullscreen").waitFor();
  assert.equal(await config.isVisible(), false);
  assert.equal(await playback.evaluate(panel => getComputedStyle(panel).borderTopWidth), "0px");
  assert.ok(await playback.evaluate(panel => panel.getBoundingClientRect().height > innerHeight * 0.85));
  const fullscreenDeck = await playback.locator(".deck-display").boundingBox();
  const statusOverlay = page.locator(".workspace > footer");
  assert.equal(await statusOverlay.evaluate(element => getComputedStyle(element).position), "absolute");
  const playbackBadge = await playback.getByText("Playing", {exact:true}).boundingBox();
  const fullscreenExit = await button("Exit fullscreen").boundingBox();
  assert.ok(playbackBadge.x < fullscreenExit.x);
  await button("Open queue").click();
  const fullscreenQueue = page.getByRole("dialog", {name:"Queue"});
  const searchRoute = "**/v1/catalog/us/search?**";
  let releaseSearch;
  const searchPaused = new Promise(resolve => { releaseSearch = resolve; });
  await page.route(searchRoute, async route => { await searchPaused; await route.fallback(); });
  try {
    await fullscreenQueue.getByRole("searchbox", {name:"Song search"}).fill("Song 8");
    await fullscreenQueue.getByRole("button", {name:"Search songs"}).click();
    await statusOverlay.getByText("Searching songs…").waitFor();
    assert.equal(await statusOverlay.getAttribute("data-message"), "true");
    const statusBounds = await statusOverlay.boundingBox();
    assert.ok(statusBounds.y >= playbackBadge.y + playbackBadge.height);
    assert.deepEqual(await playback.locator(".deck-display").boundingBox(), fullscreenDeck);
  } finally {
    releaseSearch();
    await page.unroute(searchRoute);
  }
  await fullscreenQueue.getByRole("button", {name:"Done"}).click();
  await button("Exit fullscreen").click();
  await button("Enter fullscreen").waitFor();
  assert.equal(await config.isVisible(), true);
  assert.equal(await page.evaluate(track => window.playingSong && window.queuedSong === track, playingTrack), true);

  // Verify the viewport fallback on a narrow display with browser fullscreen unavailable.
  await page.setViewportSize({width:390,height:844});
  await page.locator(".workspace").evaluate(element => { element.requestFullscreen = undefined; });
  await button("Enter fullscreen").click();
  await button("Exit fullscreen").waitFor();
  assert.equal(await page.getByRole("navigation", {name:"Dashboard panels"}).isVisible(), false);
  await button("Exit fullscreen").press("Escape");
  await button("Enter fullscreen").waitFor();
  assert.equal(await page.getByRole("navigation", {name:"Dashboard panels"}).isVisible(), true);
  await page.locator(".workspace").evaluate(element => { delete element.requestFullscreen; });

  for (const viewport of [{width:1440, height:900}, {width:1366, height:768}, {width:1280, height:720}, {width:390, height:844}]) {
    await page.setViewportSize(viewport);
    const wordmark = await page.locator(".footer-brand").boundingBox();
    assert.ok(Math.abs(wordmark.x + wordmark.width / 2 - viewport.width / 2) <= 1);
    assert.ok(wordmark.y > viewport.height - 65);
    assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1));
    assert.ok(await playback.evaluate(panel => panel.scrollHeight <= panel.clientHeight + 1));
    if (viewport.width >= 1000) {
      assert.ok(await config.evaluate(panel => panel.scrollHeight <= panel.clientHeight + 1));
      assert.ok(await page.getByRole("region", {name:"Session management"}).isVisible());
      assert.ok(await page.locator(".workspace-head").getByRole("button", {name:"Change output"}).isVisible());
      const direction = await page.getByLabel("What do you want to hear?").boundingBox();
      const refresh = await button("Refresh session").boundingBox();
      assert.ok(direction.height > 100 && refresh.y - direction.y - direction.height < 40);
      await button("Settings").click();
      const bar = await page.getByRole("slider", {name:"Energy"}).boundingBox();
      assert.ok(bar.width >= 44 && bar.height > 240);
      assert.ok(await config.evaluate(panel => panel.scrollHeight <= panel.clientHeight + 1));
      await button("Direction").click();
    }
  }
  await button("Configuration").click();
  await page.getByLabel("What do you want to hear?").fill("Mellow pop");
  await button("Settings").click();
  for (const action of ["Create new session", "Refresh session", "Load Session"]) {
    assert.equal(await button(action).count(), 0);
  }
  await button("Info").click();
  await page.getByText(/calmest songs on offer.*whole range/).waitFor();
  assert.equal(await button("Info").getAttribute("aria-expanded"), "true");
  await button("Info").click();
  const setting = name => page.getByRole("slider", {name,exact:true});
  const artistVariability = setting("Artist Variability");
  const genreVariability = setting("Genre Variability");
  const outside = setting("Outside the pool");
  const replay = setting("Replay frequency");
  const energy = setting("Energy");
  assert.equal(await outside.inputValue(), "0.25");
  assert.equal(await replay.inputValue(), "0");
  await outside.fill("0");
  const sliderBounds = await artistVariability.boundingBox();
  assert.ok(sliderBounds.width >= 44 && sliderBounds.height > 240);
  await page.mouse.click(sliderBounds.x + sliderBounds.width / 2, sliderBounds.y + sliderBounds.height * 0.1);
  assert.ok(Number(await artistVariability.inputValue()) >= 0.8);
  await artistVariability.fill("0.6");
  await genreVariability.fill("0.8");
  await energy.fill("0.72");
  await button("Management").click();
  await button("Pause").click();
  assert.equal(await page.evaluate(() => window.playingSong), false);
  await button("Play").click();
  assert.equal(await page.evaluate(() => window.playingSong), true);
  await button("Configuration").click();
  assert.equal(await artistVariability.inputValue(), "0.6");
  assert.equal(await genreVariability.inputValue(), "0.8");
  assert.equal(await energy.inputValue(), "0.72");
  await button("Direction").click();
  assert.equal(await page.getByLabel("What do you want to hear?").inputValue(), "Mellow pop");
  await button("Player").click();
  await page.setViewportSize({width:1366,height:768});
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
  const feedbackRequest = page.waitForRequest(req => req.url().endsWith("/__test/embed") &&
    req.postDataJSON().texts.includes("The warm acoustic guitar fits this mood."));
  await button("Submit feedback").click();
  await feedbackRequest;
  await page.getByText("Feedback submitted.", {exact:true}).waitFor();
  const beforeRefresh = await page.evaluate(() => [window.queuedSong, window.playhead]);
  await button("Refresh session").click();
  await page.getByText("Session refreshed.").waitFor();
  assert.deepEqual(await page.evaluate(() => [window.queuedSong, window.playhead]), beforeRefresh);
  assert.equal(await button("Rate 9 out of 10").getAttribute("aria-pressed"), "true");
  await page.waitForFunction(() => document.querySelector(".track-art")?.naturalWidth > 0);
  await button("Add to playlist").click();
  await page.getByRole("dialog", {name:"Set output"}).waitFor();
  await page.getByLabel("Default playlist").selectOption("Favorites");
  await button("Save and add track").click();
  try {
    await button("Adding…").waitFor();
    assert.ok(await button("Adding…").isDisabled());
    await button("Pause").click();
    assert.equal(await page.evaluate(() => window.playingSong), false);
    await button("Play").click();
  } finally { releaseFirstAdd(); }
  await page.getByText("Added to Favorites.", {exact:true}).waitFor();
  assert.equal(playlistReads.Favorites, 1);
  await button("Already in playlist").waitFor();
  assert.equal(await button("Already in playlist").isDisabled(), true);
  assert.equal(writes.length, 1);
  await button("Change output").click();
  await page.getByLabel("Default playlist").selectOption("Archive");
  await button("Save output").click();
  assert.equal(writes.length, 1);

  await button("Star track").click();
  assert.equal(await button("Star track").getAttribute("aria-pressed"), "true");
  await button("Settings").click();
  await outside.fill("1");
  const prior = await page.evaluate(() => window.queuedSong);
  await page.evaluate(() => window.playerEvent({state:10}));
  await page.getByRole("heading", {name:"Song 8",exact:true}).waitFor();
  await outside.fill("0");
  await button("Previous track").click();
  await page.waitForFunction(expected => window.queuedSong === expected, prior);
  await button("Already in playlist").waitFor();
  assert.equal(await button("Already in playlist").isDisabled(), true);
  assert.equal(writes.length, 1);
  await button("Skip").click();
  await page.getByRole("heading", {name:"Song 8",exact:true}).waitFor();
  await button("Add to playlist").click();
  await page.getByText("Added to Archive.", {exact:true}).waitFor();
  // The result clears itself, so it doesn't return whenever another message ends.
  await page.getByText("Added to Archive.", {exact:true}).waitFor({state:"detached", timeout:6000});
  assert.deepEqual(writes[1], {path:"/v1/me/library/playlists/Archive/tracks", track:{id:"c8",type:"songs"}});
  assert.equal(playlistReads.Archive, 2);
  await button("Rate 9 out of 10").click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Rate 9 out of 10"]')?.getAttribute("aria-pressed") === "true");
  await button("Skip").click();
  await page.waitForFunction(() => window.queuedSong !== "c8" && window.playingSong === true);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button("Direction").click();
  assert.equal(await page.getByLabel("What do you want to hear?").inputValue(), "Mellow pop");
  await openNew();
  // A new session doesn't keep the last session's direction.
  assert.equal(await page.getByLabel("What do you want to hear?").inputValue(), "", "a new session starts with an empty direction");
  await page.getByLabel("What do you want to hear?").fill("Mellow pop");
  await button("Create new session").click();
  assert.equal(await button("Rate 9 out of 10").getAttribute("aria-pressed"), "false");
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("sleevenote:output")).id), "Archive");
  await button("Rate 7 out of 10").click();
  await button("Rating note").click();
  await explanation.fill("Keep this guitar sound.");
  await button("Submit feedback").click();
  await page.getByText("Feedback submitted.", {exact:true}).waitFor();
  const savedTrack = await playback.locator(".track-copy h3").textContent();
  await page.evaluate(() => { window.playhead = 73; });
  await button("Settings").click();
  await outside.fill("1");
  if (await button("Star track").getAttribute("aria-pressed") === "false") await button("Star track").click();
  await button("Open queue").click();
  const queueDialog = page.getByRole("dialog", {name:"Queue"});
  await queueDialog.getByRole("searchbox", {name:"Song search"}).fill("Song 8");
  await queueDialog.getByRole("button", {name:"Search songs"}).click();
  await queueDialog.getByRole("button", {name:/Queue Song 8/}).click();
  // A newly added song goes to the top of the queue.
  await queueDialog.getByRole("searchbox", {name:"Song search"}).fill("Song 77");
  await queueDialog.getByRole("button", {name:"Search songs"}).click();
  await queueDialog.getByRole("button", {name:"Queue Song 77"}).click();
  const queuedNames = () => queueDialog.getByRole("list", {name:"Up next"}).locator("li strong").allTextContents();
  assert.deepEqual((await queuedNames()).slice(0, 2), ["Song 77", "Song 8"]);
  assert.equal(await queueDialog.getByRole("list", {name:"Up next"}).locator("li").first().locator(".queue-cover").count(), 1);
  await queueDialog.getByText("Plays next · Added by you").waitFor();
  // Hold a song, then drag it up the list; the arrow keys on its handle move it too.
  const upNextList = queueDialog.getByRole("list", {name:"Up next"});
  const rowBox = name => upNextList.locator("li", {has:page.getByText(name, {exact:true})}).boundingBox();
  const [from, to] = [await rowBox("Song 8"), await rowBox("Song 77")];
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 - 4);
  await page.waitForTimeout(450);
  await page.mouse.move(to.x + to.width / 2, to.y + 4, {steps:5});
  await page.mouse.up();
  assert.deepEqual((await queuedNames()).slice(0, 2), ["Song 8", "Song 77"]);
  const grip = queueDialog.getByRole("button", {name:"Move Song 8", exact:true});
  await grip.focus();
  await grip.press("ArrowDown");
  assert.deepEqual((await queuedNames()).slice(0, 2), ["Song 77", "Song 8"]);
  assert.ok(await grip.evaluate(element => element === document.activeElement), "focus stays on the moved song");
  // A quick swipe isn't a hold, so it doesn't move anything.
  await page.mouse.move(from.x + from.width / 2, to.y + to.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height + 10, {steps:5});
  await page.mouse.up();
  assert.deepEqual((await queuedNames()).slice(0, 2), ["Song 77", "Song 8"]);
  await queueDialog.getByRole("button", {name:"Remove Song 77 from queue"}).click();
  assert.equal((await queuedNames())[0], "Song 8");
  await queueDialog.getByRole("button", {name:"Done"}).click();
  await button("Direction").click();
  await button("Refresh session").click();
  await page.getByText("Session refreshed.").waitFor();
  // Without a name, the session is named after its direction, and it saves itself.
  assert.equal(await button("Save").count(), 0);
  const sessionName = page.getByLabel("Session name");
  assert.equal(await sessionName.inputValue(), "");
  assert.equal(await sessionName.getAttribute("placeholder"), "Mellow pop");
  await page.getByRole("heading", {name:"Mellow pop",level:1}).waitFor();
  await waitForSaved(item => item.title === "Mellow pop");
  const firstTitle = "Evening mix with mellow jazz";
  await sessionName.fill(firstTitle);
  await waitForSaved(item => item.title === firstTitle);

  const sessionHeading = page.getByRole("heading", {name:firstTitle,level:1});
  await page.setViewportSize({width:390,height:844});
  const wrappedTitle = await sessionHeading.locator("span").evaluate(element => {
    const lineHeight = parseFloat(getComputedStyle(element).lineHeight);
    return element.clientHeight > lineHeight && element.scrollHeight <= element.clientHeight + 1;
  });
  assert.ok(wrappedTitle);
  await page.setViewportSize({width:1366,height:768});
  // Renaming saves the playback position along with the new name.
  await page.evaluate(() => { window.playhead = 83; });
  await sessionName.fill("Late night mix");
  await page.getByRole("heading", {name:"Late night mix",level:1}).waitFor();
  await waitForSaved(item => item.title === "Late night mix" && item.position === 83);
  // The earlier session was saved too, under its direction; renaming didn't make a copy.
  assert.deepEqual((await storedSessions()).map(item => item.title).sort(), ["Late night mix", "Mellow pop"]);
  await page.setViewportSize({width:390,height:844});
  // Reloading keeps the Apple Music sign-in: no Connect step.
  await page.reload();
  await menu.waitFor();
  assert.equal(await button("Connect music").count(), 0);
  await page.setViewportSize({width:1366,height:768});
  await button("Load Session").click();
  const savedGrid = page.getByRole("list", {name:"Saved sessions"});
  const savedTile = savedGrid.getByRole("button", {name:/^Late night mix/});
  const searchSessions = page.getByRole("searchbox", {name:"Search sessions"});
  await savedTile.waitFor();
  await searchSessions.fill("missing session");
  await page.getByText("No sessions match your search.").waitFor();
  await searchSessions.fill("LATE NIGHT");
  await savedTile.click();
  await page.getByRole("heading", {name:"Late night mix",level:1}).waitFor();
  await playback.getByRole("heading", {name:savedTrack, exact:true}).waitFor();
  assert.equal(await playback.locator(".track-copy h3").textContent(), savedTrack);
  await button("Settings").click();
  assert.equal(await button("Star track").getAttribute("aria-pressed"), "true");
  assert.equal(await artistVariability.inputValue(), "0.6");
  assert.equal(await genreVariability.inputValue(), "0.8");
  assert.equal(await energy.inputValue(), "0.72");
  assert.equal(await button("Rate 7 out of 10").getAttribute("aria-pressed"), "true");
  await button("Rating note").click();
  assert.equal(await explanation.inputValue(), "Keep this guitar sound.");
  await button("Close").click();
  assert.equal(await outside.inputValue(), "1");
  await button("Play").click();
  await page.waitForFunction(() => window.playhead === 83);
  await button("Skip").click();
  await page.getByRole("heading", {name:"Song 8",exact:true}).waitFor();
  await outside.fill("0");
  await replay.fill("1");
  await button("Skip").click();
  await playback.getByRole("heading", {name:savedTrack, exact:true}).waitFor();
  // A replayed song shows the rating it already has, and rating it again replaces that one.
  assert.equal(await button("Rate 7 out of 10").getAttribute("aria-pressed"), "true", "a replay keeps its rating");
  await button("Rate 4 out of 10").click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Rate 4 out of 10"]')?.getAttribute("aria-pressed") === "true");
  assert.equal(await button("Rate 7 out of 10").getAttribute("aria-pressed"), "false");
  await replay.fill("0");
  const queuedSignal = page.waitForRequest(req => req.url().endsWith("/__test/embed") &&
    req.postDataJSON().texts.some(text => text.startsWith("Song 8.")));
  await button("Skip").click();
  await queuedSignal;
  assert.equal(await page.evaluate(() => window.playingSong), true);
  await leaveSession();
  assert.equal(await page.evaluate(() => window.playingSong), false);
  await button("Load Session").click();
  assert.equal(await button("Delete session Late night mix").count(), 0);
  await savedTile.click({button:"right"});
  const deleteDialog = page.getByRole("dialog", {name:"Delete session"});
  await deleteDialog.getByRole("button", {name:"Cancel"}).click();
  await savedTile.dispatchEvent("pointerdown", {pointerType:"touch", isPrimary:true});
  await deleteDialog.getByRole("button", {name:"Delete session"}).click();
  await savedTile.waitFor({state:"detached"});
  assert.deepEqual((await storedSessions()).map(item => item.title), ["Mellow pop"]);
  await button("Back to menu").click();
  await openNew();
  await config.locator(".source-select").click();
  for (const name of ["My source", "Song 0", "Song 10"]) await button("Remove " + name).click();
  await page.getByLabel("Source name").fill("Mixed pool");
  await button("Search").click();
  await sources.getByRole("checkbox", {name:/Mixed pool/}).check();
  await button("Done").click();
  await page.getByLabel("What do you want to hear?").fill(
    "Cool songs to listen to while playing video games. These should be poppy (Bad Idea Right? by Olivia Rodrygo, Bulletproof by La Roux), hype (Zombie by The Cranberries, Bring Me to Life by Evanecence), or smooth listens (Transportin by Kodak Black, Fu-Gee-La by Fugees). Avoid playing the same artist or genre twice in a row.");
  await button("Create new session").click();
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
  // Each variability control can prioritize an unseen category independently.
  await page.getByLabel("What do you want to hear?").fill("Music");
  for (const [artist, genre, field, count] of [
    ["1", "0", "artistName", 6], ["0", "1", "genreNames", 3]
  ]) {
    await openNew("Music");
    await button("Settings").click();
    await artistVariability.fill(artist);
    await genreVariability.fill(genre);
    await button("Direction").click();
    await button("Create new session").click();
    await page.waitForFunction(() => window.playingSong === true);
    const categories = new Set();
    for (let index = 0; index < count; index++) {
      const id = await page.evaluate(() => window.queuedSong);
      const value = mixSongs.find(song => song.id === id).attributes[field];
      categories.add(Array.isArray(value) ? value[0] : value);
      if (index === count - 1) break;
      await button("Skip").click();
      await page.waitForFunction(previous => window.queuedSong !== previous, id);
    }
    assert.equal(categories.size, count);
  }

  // A direction limited to a genre plays only that genre, even with Genre Variability at 1.
  await openNew("Only rock songs");
  await button("Create new session").click();
  await page.waitForFunction(() => window.playingSong === true);
  for (let index = 0; index < 5; index++) {
    const id = await page.evaluate(() => window.queuedSong);
    assert.equal(mixSongs.find(song => song.id === id)?.attributes.genreNames[0], "Rock", `pick ${index + 1} keeps to Rock`);
    if (index === 4) break;
    await button("Skip").click();
    await page.waitForFunction(previous => window.queuedSong !== previous, id);
  }

  // Artist Variability is a limit: at 0.5 no artist plays more than 3 times in any 12 songs, even
  // when every song is rated 10, which favors hearing the same artists again.
  await openNew("Music");
  await button("Settings").click();
  await artistVariability.fill("0.5");
  await genreVariability.fill("0");
  await outside.fill("0");
  await replay.fill("0");
  await button("Direction").click();
  await button("Create new session").click();
  await page.waitForFunction(() => window.playingSong === true);
  const capped = [];
  for (let index = 0; index < 12; index++) {
    const id = await page.evaluate(() => window.queuedSong);
    capped.push(mixSongs.find(song => song.id === id).attributes.artistName);
    if (index === 11) break;
    await button("Rate 10 out of 10").click();
    await button("Skip").click();
    await page.waitForFunction(previous => window.queuedSong !== previous, id);
  }
  const perArtist = capped.reduce((counts, name) => counts.set(name, (counts.get(name) ?? 0) + 1), new Map());
  assert.ok(Math.max(...perArtist.values()) <= 3, "at most 3 songs by one artist in 12: " + capped.join(", "));

  // Hold every other scoring input constant and provide distinct slow and fast tempo cues.
  await page.evaluate(() => { window.originalRandom = Math.random; });
  await page.route("**/__test/embed", async route => {
    const {texts} = route.request().postDataJSON();
    const vectors = texts.map(text => {
      // The direction matches no genre better than another, so only the tempo cues differ.
      if (text === "Music") return [0,0,0];
      if (text.startsWith("slow tempo") || /\. Pop(?:\.|$)/.test(text)) return [0,1,0];
      if (text.startsWith("fast tempo") || /\. Rock(?:\.|$)/.test(text)) return [0,0,1];
      return [1,0,0];
    });
    await route.fulfill({json:{vectors}});
  });
  for (const [value, genre, draw] of [
    ["0","Pop",0.9], ["1","Rock",0.1], ["0.5","Pop",0.05], ["0.5","Hip-Hop/Rap",0.5], ["0.5","Rock",0.95]
  ]) {
    await page.evaluate(sample => { Math.random = () => sample; }, draw);
    await openNew("Music");
    await button("Settings").click();
    await artistVariability.fill("0");
    await genreVariability.fill("0");
    await energy.fill(value);
    await button("Direction").click();
    const result = page.waitForResponse(response => response.url().endsWith("/__test/embed"));
    await button("Create new session").click();
    await result;
    await page.waitForFunction(() => window.playingSong === true);
    const id = await page.evaluate(() => window.queuedSong);
    assert.equal(mixSongs.find(song => song.id === id).attributes.genreNames[0], genre);
  }
  await page.evaluate(() => { Math.random = window.originalRandom; });

  await button("Open queue").click();
  await queueDialog.getByRole("searchbox", {name:"Song search"}).fill("Song 8");
  await queueDialog.getByRole("button", {name:"Search songs"}).click();
  await queueDialog.getByRole("button", {name:"Queue Song 8"}).click();
  await queueDialog.getByRole("button", {name:"Done"}).click();
  const nextRequest = page.getByLabel("Next-song request", {exact:true});
  const playingBeforeRequest = await page.evaluate(() => window.queuedSong);
  await nextRequest.fill("Play Song 8");
  await button("Request next song").click();
  await page.getByText("Request queued for the next song.").waitFor();
  assert.equal(await page.evaluate(() => window.queuedSong), playingBeforeRequest);

  await page.setViewportSize({width:390,height:844});
  await button("Management").click();
  assert.equal(await nextRequest.isVisible(), false);
  await button("Player").click();
  const requestKey = playback.getByRole("button", {name:"Request",exact:true});
  const queueButtonBounds = await button("Open queue").boundingBox();
  const requestButtonBounds = await requestKey.boundingBox();
  assert.ok(requestButtonBounds.y >= queueButtonBounds.y + queueButtonBounds.height);
  const requestDialog = page.getByRole("dialog", {name:"Request next song"});
  const requestText = requestDialog.getByRole("textbox", {name:"Next-song request"});
  await requestKey.click();
  assert.equal(await requestText.inputValue(), "Play Song 8");
  await requestText.fill("Play Zombie by The Cranberries");
  await requestDialog.getByRole("button", {name:"Request",exact:true}).click();
  await page.getByText("Request queued for the next song.").waitFor();
  await requestKey.click();
  assert.equal(await requestText.inputValue(), "Play Zombie by The Cranberries");
  await requestText.fill("Play Bulletproof by La Roux");
  await page.evaluate(() => window.playerEvent({state:10}));
  await playback.locator(".player-toolbar").getByText("Paused", {exact:true}).waitFor();
  assert.equal(await page.evaluate(() => window.queuedSong), playingBeforeRequest);
  await requestDialog.getByRole("button", {name:"Request",exact:true}).click();
  await page.waitForFunction(() => window.queuedSong === "mix-1-0");
  await page.setViewportSize({width:1366,height:768});
  assert.equal(await requestKey.isVisible(), false);
  assert.equal(await nextRequest.inputValue(), "");
  assert.equal(await page.getByLabel("What do you want to hear?").inputValue(), "Music");
  await button("Skip").click();
  await page.waitForFunction(() => window.queuedSong === "c8");
  const normalPick = page.waitForRequest(req => req.url().endsWith("/__test/embed") && req.postDataJSON().texts[0] === "Music");
  await button("Skip").click();
  await normalPick;
  // A song Apple can't play here is skipped; several in a row stop with a message.
  const skipReady = () => page.waitForFunction(() => !document.querySelector("button[aria-label=Skip]")?.disabled);
  await skipReady();
  await page.evaluate(() => { window.failLoads = 1; window.playingSong = false; });
  await button("Skip").click();
  await page.getByText(/^Skipped “.+”: Apple Music can’t play it here\.$/).waitFor();
  assert.equal(await page.evaluate(() => window.playingSong), true);
  await skipReady();
  await page.evaluate(() => { window.failLoads = 10; });
  await button("Skip").click();
  await page.getByText(/or the songs before it\. Check your connection, then press Skip\./).waitFor();
  await page.evaluate(() => { window.failLoads = 0; });
  // The space bar pauses and plays, even right after clicking a button, but not while typing.
  await button("Skip").click();
  await skipReady();
  await page.waitForFunction(() => window.playingSong === true);
  await page.keyboard.press("Space");
  await page.waitForFunction(() => window.playingSong === false);
  await page.keyboard.press("Space");
  await page.waitForFunction(() => window.playingSong === true);
  await nextRequest.focus();
  await page.keyboard.press("Space");
  assert.equal(await nextRequest.inputValue(), " ");
  assert.equal(await page.evaluate(() => window.playingSong), true);
  await nextRequest.fill("");
  // A request overrides a pool-only session and finds a song that exists only in the catalog.
  await nextRequest.fill("Play Song 77");
  await button("Request next song").click();
  await page.getByText("Request queued for the next song.").waitFor();
  await button("Skip").click();
  await page.waitForFunction(() => window.queuedSong === "c77");
  // A style request plays music in that style, not a song whose title contains the words.
  await nextRequest.fill("play something hyperpop");
  await button("Request next song").click();
  await page.getByText("Request queued for the next song.").waitFor();
  await button("Skip").click();
  await page.waitForFunction(() => ["hp1", "hp2"].includes(window.queuedSong));

  await openNew("Music");
  await button("Settings").click();
  await outside.fill("1");
  await button("Direction").click();
  await button("No source").click();
  await button("Create new session").click();
  await page.getByText("Enter a listening direction before creating a session.", {exact:true}).waitFor();
  assert.equal(await config.locator(".source-select").count(), 0);
  const direction = page.getByLabel("What do you want to hear?");
  await direction.fill("Play late-night jazz for reading");
  const catalogSearch = page.waitForRequest(req => {
    const url = new URL(req.url());
    return url.pathname === "/v1/catalog/us/search"
      && url.searchParams.get("types") === "songs" && url.searchParams.get("term") === "late-night jazz";
  });
  const catalogDirection = page.waitForRequest(req => req.url().endsWith("/__test/embed")
    && req.postDataJSON().texts[0] === "Play late-night jazz for reading");
  await button("Create new session").click();
  await catalogSearch;
  await catalogDirection;
  await page.waitForFunction(() => ["c42","c43"].includes(window.queuedSong));
  await page.getByText("2 songs in pool", {exact:true}).waitFor();

  const trackBeforeRefresh = await page.evaluate(() => window.queuedSong);
  await direction.fill("Ambient synth for studying");
  await button("Refresh session").click();
  await page.getByText("3 songs in pool", {exact:true}).waitFor();
  assert.equal(await page.evaluate(() => window.queuedSong), trackBeforeRefresh);

  await leaveSession();
  await button("Load Session").click();
  await page.getByRole("list", {name:"Saved sessions"}).getByRole("button", {name:/^Ambient synth for studying/}).click();
  await button("No source").waitFor();
  assert.equal(await button("No source").getAttribute("aria-pressed"), "true");
  assert.equal(await direction.inputValue(), "Ambient synth for studying");
  await direction.fill("More ambient synth");
  // Staple songs: chosen in a dialog, they join the pool at once and save with the session.
  const stapleKey = button("Choose staple songs");
  assert.equal(await stapleKey.textContent(), "Choose songs");
  await stapleKey.click();
  const stapleView = page.getByRole("dialog", {name:"Staple songs"});
  await stapleView.getByText("None yet. Search for a song below.").waitFor();
  await stapleView.getByLabel("Find a song").fill("Song 77");
  await stapleView.getByRole("button", {name:"Search", exact:true}).click();
  await stapleView.getByRole("button", {name:"Choose Song 77"}).click();
  await stapleView.getByRole("button", {name:"Chosen: Song 77"}).waitFor();
  assert.equal(await stapleView.getByRole("button", {name:"Chosen: Song 77"}).isDisabled(), true);
  await stapleView.getByText("Chosen · 1 of 5").waitFor();
  assert.equal(await page.evaluate(() => document.querySelector("dialog[open]") !== null), true);
  await stapleView.getByRole("button", {name:"Done", exact:true}).click();
  assert.equal(await stapleKey.textContent(), "Song 77");
  await page.getByText("4 songs in pool", {exact:true}).waitFor();
  await leaveSession();
  await button("Load Session").click();
  await page.getByRole("list", {name:"Saved sessions"}).getByRole("button", {name:/^Ambient synth for studying/}).click();
  await stapleKey.waitFor();
  assert.equal(await stapleKey.textContent(), "Song 77");
  await stapleKey.click();
  await stapleView.getByRole("button", {name:"Remove Song 77 from staple songs"}).click();
  await stapleView.getByText("None yet. Search for a song below.").waitFor();
  await stapleView.getByRole("button", {name:"Done", exact:true}).click();
  assert.equal(await stapleKey.textContent(), "Choose songs");
  await leaveSession();
  await openNew();
  assert.equal(await stapleKey.textContent(), "Choose songs", "a new session starts without staples");
  await button("Back to menu").click();
  // Shuffle starred plays only starred songs, needs no sources or direction, and makes no smart calls.
  await openNew();
  await button("Settings").click();
  const shuffleKey = button("Shuffle starred");
  assert.equal(await shuffleKey.getAttribute("aria-pressed"), "false");
  await shuffleKey.click();
  await page.getByText(/^Shuffling your \d+ starred songs?\. The other settings are locked until you turn it off\.$/).waitFor();
  // The sliders and Smart recommendations are locked while shuffling.
  for (const name of ["Artist Variability", "Genre Variability", "Energy", "Outside the pool", "Replay frequency"]) {
    assert.equal(await page.getByRole("slider", {name}).isDisabled(), true, name + " is locked");
  }
  assert.equal(await button("Smart recommendations").isDisabled(), true);
  assert.equal(await button("Smart recommendations").getAttribute("aria-pressed"), "false");
  await button("Direction").click();
  await button("My pool").click();
  await page.getByLabel("What do you want to hear?").fill("");
  assert.equal(await page.getByLabel("Session name").getAttribute("placeholder"), "Shuffle starred");
  await button("Create new session").click();
  await playback.waitFor();
  for (let i = 0; i < 3; i++) {
    await button("Star track").waitFor();
    assert.equal(await button("Star track").getAttribute("aria-pressed"), "true", "only starred songs play");
    await button("Skip").click();
    await page.waitForFunction(() => !document.querySelector("button[aria-label=Skip]")?.disabled);
  }
  await button("Settings").click();
  assert.equal(await shuffleKey.getAttribute("aria-pressed"), "true");
  await shuffleKey.click();
  assert.equal(await shuffleKey.getAttribute("aria-pressed"), "false");
  assert.equal(await page.getByRole("slider", {name:"Energy"}).isDisabled(), false, "turning it off unlocks the settings");
  assert.equal(await button("Smart recommendations").isDisabled(), false);
  assert.equal(await button("Smart recommendations").getAttribute("aria-pressed"), "true");
  await leaveSession();

  // Smart mode with Up next. A new direction makes one plan call. Up next is chosen after 15 seconds
  // of play, at most one Claude call per song: ratings, notes and sliders never call, skips within
  // 15 seconds never call, and Refresh up next without changes takes the next candidate locally.
  let smartUsedUp = false;
  const smartCalls = [];
  const updates = [];
  const smartRules = {artists:[{name:"Goose house", weight:3}], genres:[{name:"Anime", weight:2}], eras:[], words:[],
    fits:["Anime. J-Pop. Bittersweet ballad. 2010s."], misfits:[], searches:["Goose house Hikaru Nara", "ZONE secret base"]};
  await page.route("**/api/smart", async route => {
    const body = route.request().postDataJSON();
    if (body.kind === "status") return route.fulfill({json:{available:true, remaining:smartUsedUp ? 0 : 5, limit:10}});
    smartCalls.push(body.kind);
    if (smartUsedUp) return route.fulfill({status:429, headers:{"retry-after":"3600"}, json:{code:"allowance", remaining:0, limit:10}});
    if (body.kind === "plan") return route.fulfill({json:{remaining:4, limit:10, plan:{rules:smartRules, playlists:[]}}});
    if (body.kind === "search") return route.fulfill({json:{remaining:2, limit:10, songs:[
      {title:"Hikaru Nara", artist:"Goose house", why:"Opening of Your Lie in April"},
      {title:"A Song Apple Doesn't Have", artist:"Nobody", why:"Never found"}]}});
    updates.push(body);
    return route.fulfill({json:{remaining:3, limit:10, rules:smartRules,
      scores:body.songs.map(item => item.artist === "Goose house" ? 9 : item.artist === "ZONE" ? 7 : 1)}});
  });
  const calls = () => smartCalls.join(",");
  const upNextTitle = async () => { await openQueue(); const title = await chosenEntry.locator("strong").textContent(); await closeQueue(); return title; };
  const waitForPick = async () => { await openQueue(); await chosenEntry.waitFor(); await closeQueue(); };
  const nowPlaying = () => playback.locator(".track-copy h3").textContent();
  const playFor = seconds => page.evaluate(value => { window.playhead = value; }, seconds);
  await openNew();
  await button("Settings").click();
  const smartToggle = button("Smart recommendations");
  assert.equal(await smartToggle.getAttribute("aria-pressed"), "true", "Smart mode is on by default");
  await page.getByText("5 of 10 smart picks left today.").waitFor();
  await outside.fill("0");
  await replay.fill("0");
  await button("Direction").click();
  await button("No source").click();
  await direction.fill("bittersweet songs that you would hear in a slice of life anime");
  const plannedSearch = page.waitForRequest(req => new URL(req.url()).searchParams.get("term") === "Goose house Hikaru Nara");
  await button("Create new session").click();
  await plannedSearch;
  await page.waitForFunction(() => window.playingSong === true && /^c6\d$/.test(window.queuedSong));
  const animeTitles = new RegExp(anime.map(song => song.attributes.name).join("|"));
  assert.match(await nowPlaying(), animeTitles, "the plan's artist leads");
  assert.equal(calls(), "plan", "a new session makes one plan call");
  await openQueue();
  await queueView.getByText("Your next pick is chosen after 15 seconds of play.").waitFor();
  await closeQueue();

  await playFor(20);
  await waitForPick();
  assert.equal(calls(), "plan", "the plan was this song's call, so Up next is chosen locally");
  await page.getByRole("button", {name:"Rate 3 out of 10"}).click();
  await button("Settings").click();
  await energy.fill("0.4");
  await button("Direction").click();
  assert.equal(await button("Open queue").getAttribute("data-stale"), "true", "the queue button flags a stale pick");
  await openQueue();
  await queueView.getByText("Up next was chosen before your latest changes. Refresh to apply them now.").waitFor();
  assert.equal(calls(), "plan", "ratings and sliders make no calls");

  await button("Refresh up next").click();
  await queueView.getByText("Up next now reflects your latest changes.").waitFor();
  assert.equal(calls(), "plan,update", "refreshing after changes makes one update call");
  assert.match(updates[0].history.join("\n"), /rated 3\/10/);
  assert.ok(updates[0].songs.length > 0 && updates[0].songs.length <= 24);
  assert.equal(await queueView.locator(".up-next-note").count(), 0);
  const refreshedTitle = await chosenEntry.locator("strong").textContent();
  await button("Refresh up next").click();
  await queueView.getByText("Up next: the next best match.").waitFor();
  assert.notEqual(await chosenEntry.locator("strong").textContent(), refreshedTitle);
  await closeQueue();
  assert.equal(await button("Open queue").getAttribute("data-stale"), "false");
  assert.equal(calls(), "plan,update", "refreshing without changes takes the next candidate locally");

  const shownNext = await upNextTitle();
  await button("Skip").click();
  await page.waitForFunction(title => document.querySelector(".track-copy h3")?.textContent === title, shownNext);
  await button("Skip").click();
  await page.waitForFunction(title => document.querySelector(".track-copy h3")?.textContent !== title, shownNext);
  assert.equal(calls(), "plan,update", "skips within 15 seconds make no calls");
  await playFor(20);
  await waitForPick();
  assert.equal(calls(), "plan,update,update", "the first song that keeps playing makes one call");
  assert.match(updates[1].history.join("\n"), /skipped/);

  // Up next and the session's rules survive saving and loading.
  const savedNext = await upNextTitle();
  await button("Direction").click();
  await page.getByLabel("Session name").fill("Slice of life");
  await leaveSession();
  await button("Load Session").click();
  await page.getByRole("list", {name:"Saved sessions"}).getByRole("button", {name:/^Slice of life/}).click();
  await openQueue();
  await chosenEntry.getByText(savedNext).waitFor();

  // Smart search: Claude suggests songs for a description, and those found on Apple Music are
  // offered with the reason they fit. Repeating a search is free.
  const searchResults = queueView.getByRole("list", {name:"Song search results"});
  await queueView.getByRole("group", {name:"Search type"}).getByRole("button", {name:"Smart search"}).click();
  await queueView.getByText(/Each new search uses 1 smart pick/).waitFor();
  const describe = queueView.getByRole("searchbox", {name:"Describe a song"});
  await describe.fill("the opening of your lie in april");
  await queueView.getByRole("button", {name:"Smart search", exact:true}).last().click();
  await searchResults.getByText("Opening of Your Lie in April").waitFor();
  assert.deepEqual(await searchResults.locator("li").evaluateAll(items => items.map(item => item.querySelector("button").firstChild.textContent)),
    ["Hikaru Nara"], "suggestions Apple Music doesn't have are left out");
  assert.equal(smartCalls.filter(kind => kind === "search").length, 1);
  await describe.fill("The opening of  your lie in April");
  await queueView.getByRole("button", {name:"Smart search", exact:true}).last().click();
  await searchResults.getByText("Opening of Your Lie in April").waitFor();
  assert.equal(smartCalls.filter(kind => kind === "search").length, 1, "a repeated search makes no call");
  await queueView.getByRole("group", {name:"Search type"}).getByRole("button", {name:"Search", exact:true}).click();
  await queueView.getByRole("searchbox", {name:"Song search"}).waitFor();
  await closeQueue();

  // When the allowance runs out, the session carries on locally with the rules it has.
  smartUsedUp = true;
  await button("Play").click();
  await button("Skip").click();
  await page.waitForFunction(title => document.querySelector(".track-copy h3")?.textContent === title, savedNext);
  await playFor(20);
  await page.getByText("Today’s smart picks are used up. Recommendations run on your device until tomorrow.").waitFor();
  // Smart search then falls back to regular search and says why.
  await openQueue();
  await queueView.getByRole("group", {name:"Search type"}).getByRole("button", {name:"Smart search"}).click();
  await queueView.getByRole("searchbox", {name:"Describe a song"}).fill("the ending of a different show");
  await queueView.getByRole("button", {name:"Smart search", exact:true}).last().click();
  await queueView.getByText("Today’s smart picks are used up, so these are regular search results.").waitFor();
  assert.equal(smartCalls.filter(kind => kind === "search").length, 1);
  await closeQueue();
  await waitForPick();
  assert.match(await upNextTitle(), animeTitles, "the local engine follows the rules");
  await button("Settings").click();
  await smartToggle.click();
  assert.equal(await smartToggle.getAttribute("aria-pressed"), "false");
  await page.getByText("Off. Recommendations run on your device.").waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("distillate.smartMode")), "off");
  await smartToggle.click();
  await button("Direction").click();
  await page.unroute("**/api/smart");
  await leaveSession();

  assert.deepEqual(duplicateKeyErrors, []);
  console.log("Passed curation, playback, live recommendation settings, favorites, replay, playlists, smart mode, and saved-session checks.");
} finally {
  await browser?.close();
  server.kill();
  await rm(keyFile, { force: true });
  await import("node:fs/promises").then(fs => fs.rmdir(folder));
}

