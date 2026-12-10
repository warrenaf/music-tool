// Smart mode route against a stand-in Anthropic API: plan, update, rule validation, daily
// allowance, refunds on failure, input limits and origin checks. Run after npm run build.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

const requests = [];
let failNext = false;
const fake = createServer((req, res) => {
  let data = "";
  req.on("data", chunk => data += chunk);
  req.on("end", () => {
    const body = JSON.parse(data);
    requests.push({path: req.url, key: req.headers["x-api-key"] || req.headers.authorization?.replace(/^Bearer /, ""), body});
    if (failNext) {
      failNext = false;
      res.writeHead(400, {"content-type": "application/json"});
      return res.end(JSON.stringify({type: "error", error: {type: "invalid_request_error", message: "test failure"}}));
    }
    const updating = body.system.includes("updating a session");
    const searching = body.system.includes("describes a song");
    const rules = {artists: [{name: "Goose house", weight: 3}, {name: "Aimer", weight: 9}, {name: "goose house", weight: 1}, {name: "TK", weight: 0}],
      genres: [{name: "Anime", weight: 2}], eras: [{from: 2016, to: 2010, weight: 1}, {from: 2008, to: 2018, weight: 1}],
      words: [{name: "TV Size", weight: -2}], fits: ["Anime. J-Pop. Acoustic ballad. 2010s."], misfits: ["Anime. Rock. Opening theme."],
      searches: ["Goose house Hikaru Nara", "ZONE secret base", 7]};
    const text = searching
      ? JSON.stringify({songs: [{title: "Munou", artist: "österreich", why: "Opening of Tokyo Ghoul √A"},
        {title: "munou", artist: "Österreich", why: "repeat"}, {title: "", artist: "Nobody", why: "blank"},
        {title: "Unravel", artist: "TK from Ling tosite sigure", why: "Opening of season 1"}]})
      : updating
      ? JSON.stringify({scores: [{index: 0, score: 9, energy: 3}, {index: 1, score: 2, energy: 12}, {index: 7, score: 10, energy: 8}], rules: {...rules, searches: ["Aimer Kataomoi"]}})
      : JSON.stringify({rules, playlists: ["sad anime"]});
    res.writeHead(200, {"content-type": "application/json"});
    res.end(JSON.stringify({id: "msg_test", type: "message", role: "assistant", model: body.model, stop_reason: "end_turn",
      stop_sequence: null, content: [{type: "text", text}], usage: {input_tokens: 10, output_tokens: 10}}));
  });
});
await new Promise(resolve => fake.listen(31877, "127.0.0.1", resolve));

const base = "http://127.0.0.1:31876";
const web = "https://distillate.example.com";
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "31876"], {
  windowsHide: true, stdio: "ignore", env: {...process.env, DISTILLATE_WEB_ORIGIN: web, DISTILLATE_NATIVE_ORIGINS: "tauri://localhost",
    DISTILLATE_ACCESS_CODE: "", ANTHROPIC_API_KEY: "test-key", ANTHROPIC_BASE_URL: "http://127.0.0.1:31877",
    DISTILLATE_SMART_DAILY_LIMIT: "3"}
});
try {
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw Error("Test server could not start");
    if (await fetch(base).then(r => r.ok).catch(() => false)) break;
    await delay(100);
  }
  const smart = (body, origin = web, ip = "203.0.113.1") => fetch(base + "/api/smart", {method: "POST",
    headers: {origin, "x-forwarded-for": ip, "content-type": "application/json"}, body: JSON.stringify(body)});

  assert.equal((await smart({kind: "status"}, "https://example.org")).status, 403, "unknown origins are refused");
  assert.deepEqual(await (await smart({kind: "status"})).json(), {available: true, remaining: 3, limit: 3});
  const native = await smart({kind: "status"}, "tauri://localhost");
  assert.equal(native.headers.get("access-control-allow-origin"), "tauri://localhost", "the iPhone app origin may call");
  assert.equal((await smart({kind: "plan", direction: ""})).status, 400);
  assert.equal((await smart({kind: "update", direction: "x"})).status, 400, "update needs a song list");
  assert.equal((await smart({kind: "update", direction: "x", songs: Array(25).fill({name: "a", artist: "b"})})).status, 400);
  assert.equal((await smart({kind: "rank", direction: "x", songs: [{name: "a", artist: "b"}]})).status, 400, "unknown kinds are refused");

  const direction = "bittersweet songs that you would hear in a slice of life anime about how life is beautiful but sad";
  const plan = await smart({kind: "plan", direction});
  assert.equal(plan.status, 200);
  const planned = await plan.json();
  const {rules} = planned.plan;
  assert.deepEqual(rules.searches, ["Goose house Hikaru Nara", "ZONE secret base"], "non-strings are dropped");
  assert.deepEqual(rules.artists, [{name: "Goose house", weight: 3}, {name: "Aimer", weight: 3}], "weights are clamped, duplicates and zero weights dropped");
  assert.deepEqual(rules.eras, [{from: 2008, to: 2018, weight: 1}], "reversed year ranges are dropped");
  assert.deepEqual(planned.plan.playlists, ["sad anime"]);
  assert.equal(planned.remaining, 2);
  const sent = requests.at(-1);
  assert.equal(sent.key, "test-key");
  assert.equal(sent.body.model, "claude-haiku-5-5");
  assert.equal(sent.body.output_config.format.type, "json_schema");
  assert.match(sent.body.messages[0].content, /slice of life anime/);

  failNext = true;
  assert.equal((await smart({kind: "plan", direction})).status, 502);
  assert.equal((await (await smart({kind: "status"})).json()).remaining, 2, "a failed call is refunded");

  const update = await smart({kind: "update", direction, rules, history: ["Lemon – Kenshi Yonezu | rated 9/10, note: more like this"],
    songs: [{name: "Hikaru Nara", artist: "Goose house", genres: ["Anime"], year: "2014"}, {name: "Unravel", artist: "TK"}]});
  const updated = await update.json();
  assert.deepEqual(updated.scores, [9, 2], "out-of-range indexes are ignored");
  assert.deepEqual(updated.energies, [3, 10], "energy estimates come back per song, clamped to 0–10");
  assert.deepEqual(updated.rules.searches, ["Aimer Kataomoi"], "revised rules replace the old ones");
  const prompt = requests.at(-1).body.messages[0].content;
  assert.match(prompt, /Lemon – Kenshi Yonezu \| rated 9\/10, note: more like this/);
  assert.match(prompt, /Current rules:\n\{"artists"/);
  assert.match(requests.at(-1).body.system, /can only follow rules written in this exact form/);
  assert.equal(updated.remaining, 1);

  // Smart search: suggestions are cleaned up (no repeats, no blanks, at most 8) and use the same allowance.
  assert.equal((await smart({kind: "search", query: " "})).status, 400, "search needs a description");
  const search = await smart({kind: "search", query: "the intro to tokyo ghoul season 2"});
  assert.equal(search.status, 200);
  const searched = await search.json();
  assert.deepEqual(searched.songs, [{title: "Munou", artist: "österreich", why: "Opening of Tokyo Ghoul √A"},
    {title: "Unravel", artist: "TK from Ling tosite sigure", why: "Opening of season 1"}]);
  assert.match(requests.at(-1).body.system, /best fit first/);
  assert.match(requests.at(-1).body.messages[0].content, /tokyo ghoul season 2/);
  assert.equal(searched.remaining, 0);
  const usedUp = await smart({kind: "plan", direction: "city pop"});
  assert.equal(usedUp.status, 429);
  assert.equal((await usedUp.json()).code, "allowance");
  assert.ok(Number(usedUp.headers.get("retry-after")) > 0);
  assert.equal((await smart({kind: "plan", direction}, web, "203.0.113.2")).status, 200, "other addresses keep their allowance");
  console.log("Smart service test passed");
} finally {
  server.kill();
  fake.close();
}
