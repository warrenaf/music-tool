// Run against the iOS Vite build. This verifies the shared UI and command contract with a mock bridge.
// Recommendations use the real bundled model from dist-native/inference. iOS needs no Distillate backend.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {chromium} from "playwright-core";

const front = "https://distillate-native.test";
const app = await chromium.launch({channel:process.platform === "darwin" ? "chrome" : "msedge"});
try {
  const page = await app.newPage({viewport:{width:390, height:844}, hasTouch:true});
  await page.addInitScript(() => {
    window.commands = [];
    window.testOffline = false;
    Object.defineProperty(Navigator.prototype, "onLine", {configurable:true, get: () => !window.testOffline});
    const downloaded = [
      {id:"d1", title:"Offline Rock One", artist:"Local Band", album:"Saved", genres:["Rock"], releaseDate:"2001-05-01"},
      {id:"d2", title:"Offline Rock Two", artist:"Other Band", album:"Kept", genres:["Rock"]},
      {id:"d3", title:"Quiet Downloaded Ballad", artist:"Soft Singer", genres:["Pop"]}
    ];
    let playlistReads = 0;
    window.track = null;
    window.player = {time:0, duration:180, state:"paused"};
    const songs = [1, 2, 3, 4, 5, 6].map(id => ({id:String(id), type:"songs", attributes:{name:"Track " + id, artistName:"Test artist", genreNames:["Rock"]}}));
    window.__TAURI_INTERNALS__ = {
      async invoke(command, args) {
        if (!command.startsWith("plugin:apple-music|")) throw Error(command);
        const name = command.split("|")[1];
        if (name !== "snapshot") window.commands.push([name, args]);
        switch (name) {
          case "authorize": return;
          case "disconnect": window.player.state = "paused"; return;
          case "downloads":
            return {songs:downloaded, playlists:[{id:"lp1", name:"Road Trip", tracks:[{id:"d1", title:"Offline Rock One", artist:"Local Band"}]}]};
          case "request": {
            if (window.testOffline) throw {message:"The Internet connection appears to be offline."};
            const path = new URL(args.url).pathname;
            if (path === "/v1/me/library/playlists") {
              if (++playlistReads === 1) throw {message:"Apple Music could not load playlists."};
              const data = [{id:"p1", type:"library-playlists", attributes:{name:"Test playlist", canEdit:true}}];
              return {status:200, body:JSON.stringify({data})};
            }
            const data = path.endsWith("/storefront") ? {data:[{id:"us"}]} : {results:{songs:{data:songs}}};
            return {status:200, body:JSON.stringify(data)};
          }
          case "load":
            window.track = args.song;
            window.player = {time:0, duration:180, state:"paused", current:args.key};
            window.upcoming = [];
            return {duration:180};
          case "upcoming": window.upcoming = args.items; return {queued:args.items.length};
          case "play": window.player.state = "playing"; return;
          case "pause": window.player.state = "paused"; return;
          case "seek": window.player.time = args.seconds; return;
          case "snapshot": return window.player;
          default: throw Error(command);
        }
      }
    };
  });
  const received = [];
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === front) {
      const path = url.pathname === "/" ? "/index.html" : url.pathname;
      return route.fulfill({path:"dist-native" + path, body:await readFile("dist-native" + path)});
    }
    received.push(url.href);
    return route.abort();
  });
  await page.goto(front);
  const viewport = await page.locator('meta[name="viewport"]').getAttribute("content");
  for (const setting of ["viewport-fit=cover", "minimum-scale=1", "maximum-scale=1", "user-scalable=no"]) {
    assert.ok(viewport.split(", ").includes(setting));
  }
  // Desktop Chrome has zero hardware insets even when its viewport is phone-sized.
  await page.addStyleTag({content:":root {--safe-top:54px; --safe-bottom:34px}"});
  const button = name => page.getByRole("button", {name, exact:true});
  await button("Connect music").click();
  await button("New Session").waitFor();
  // Reopening the app reconnects without asking.
  await page.reload();
  await page.addStyleTag({content:":root {--safe-top:54px; --safe-bottom:34px}"});
  await button("New Session").click();
  const setup = page.locator(".flow-page-wide");
  assert.deepEqual(await setup.evaluate(element => {
    const style = getComputedStyle(element);
    return [element.getBoundingClientRect().top, element.getBoundingClientRect().bottom, style.paddingTop, style.paddingBottom];
  }), [0, 844, "54px", "34px"]);
  await button("No source").click();
  const direction = page.getByLabel("What do you want to hear?");
  assert.equal(await direction.evaluate(field => getComputedStyle(field).fontSize), "16px");
  await direction.fill("Rock");
  await button("Create new session").click();
  await page.waitForFunction(() => window.player.state === "playing");
  const first = await page.evaluate(() => window.track);
  assert.ok(first);
  await button("Enter fullscreen").click();
  await button("Exit fullscreen").waitFor();
  assert.equal(await page.locator(".player-toolbar").evaluate(element => element.getBoundingClientRect().top >= 54), true);
  await button("Exit fullscreen").click();
  await button("Management").click();
  await page.getByText("Connected", {exact:true}).filter({visible:true}).waitFor();
  await button("Change output").click();
  await page.getByText("Apple Music could not load playlists.", {exact:true}).waitFor();
  await button("Change output").click();
  await page.getByRole("combobox", {name:"Default playlist"}).selectOption({label:"Test playlist"});
  await button("Save output").click();
  await button("Player").click();
  await button("Request").click();
  const request = page.getByRole("dialog", {name:"Request next song"});
  assert.equal(await request.getByRole("textbox").evaluate(field => getComputedStyle(field).fontSize), "16px");
  await request.getByRole("button", {name:"Close"}).click();
  await button("Pause").click();
  await page.waitForFunction(() => window.player.state === "paused");
  const seek = page.getByRole("slider", {name:/position|seek/i}).first();
  await seek.focus();
  await seek.press("ArrowRight");
  await page.waitForFunction(() => window.player.time > 0);
  await button("Play").click();
  await page.evaluate(() => { window.player.state = "ended"; });
  await page.waitForFunction(previous => window.track !== previous && window.player.state === "playing", first);

  // Locked phone: the app hands iOS the songs that follow, and iOS plays them by itself. When the
  // app is active again it catches up with the song playing, without restarting it.
  await page.waitForFunction(() => window.upcoming?.length >= 3);
  const ahead = await page.evaluate(() => window.upcoming);
  assert.ok(ahead.every(item => item.key && item.title && item.artist), "queued songs carry keys and offline fallbacks");
  assert.equal(new Set(ahead.map(item => item.key)).size, ahead.length, "no song is queued twice");
  const loads = () => page.evaluate(() => window.commands.filter(([name]) => name === "load").length);
  const loadsBefore = await loads();
  await page.evaluate(item => { window.player = {time:40, duration:180, state:"playing", current:item.key}; window.track = item.song; }, ahead[1]);
  await page.getByText("2 songs played while the app was in the background.").first().waitFor();
  assert.equal(await page.locator(".track-copy h3").textContent(), ahead[1].title);
  assert.equal(await loads(), loadsBefore, "the song playing isn't restarted");
  await page.waitForFunction(key => window.upcoming.length && window.upcoming.every(item => item.key !== key), ahead[0].key);
  await button("Previous track").click();
  await page.waitForFunction(song => window.track === song, ahead[0].song);
  // The session saves itself under its direction, so Exit goes straight to the menu.
  await page.getByRole("heading", {name:"Rock", level:1}).waitFor();
  await button("Exit").click();
  await button("Change Music Connection").click();
  await button("Disconnect music").click();
  await button("Connect music").waitFor();
  assert.ok(await page.evaluate(() => window.commands.some(([name]) => name === "disconnect")));
  // After disconnecting, reopening the app waits for the listener to connect.
  await page.reload();
  await button("Connect music").click();
  await button("New Session").waitFor();

  // Offline: prompt-only sessions choose from downloaded music and never call Apple's web service.
  await page.evaluate(() => { window.testOffline = true; dispatchEvent(new Event("offline")); window.commands.length = 0; });
  await page.getByText("Offline. Distillate is using music downloaded to this device.").first().waitFor();
  await button("New Session").click();
  await button("No source").click();
  await direction.fill("Rock");
  await button("Create new session").click();
  await page.waitForFunction(() => window.player.state === "playing");
  const offlineLoad = await page.evaluate(() => window.commands.filter(([name]) => name === "load").at(-1)[1]);
  assert.ok(["d1", "d2", "d3"].includes(offlineLoad.song), "plays a downloaded song");
  assert.equal(offlineLoad.library, true);
  assert.ok(offlineLoad.title && offlineLoad.artist, "passes title and artist for the downloaded-copy fallback");
  await page.evaluate(() => { window.player.state = "ended"; });
  await page.waitForFunction(previous => window.track !== previous && window.player.state === "playing", offlineLoad.song);
  assert.ok(["d1", "d2", "d3"].includes(await page.evaluate(() => window.track)));
  const offlineCommands = await page.evaluate(() => window.commands.map(([name]) => name));
  assert.ok(offlineCommands.includes("downloads"));
  assert.ok(!offlineCommands.includes("request"), "no Apple web requests while offline");
  assert.deepEqual(received, []);
  console.log("Passed packaged iOS frontend smoke test with a simulated MusicKit bridge, including offline downloaded-music sessions.");
} finally {
  await app.close();
}
