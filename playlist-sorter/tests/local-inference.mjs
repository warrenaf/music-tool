// Real-model regression test for the shared local inference worker.
// Run after npm run inference:prepare. Uses Chrome on macOS or Edge on Windows.
import assert from "node:assert/strict";
import {chromium} from "playwright-core";
import {createServer} from "vite";
import {env, pipeline} from "@huggingface/transformers";

// Reference: the removed /api/curate implementation (Node, CPU, q8, mean pooling, normalized).
env.allowRemoteModels = false;
env.localModelPath = process.cwd() + "/public/inference/models/";
const texts = [
  "warm jazz piano",
  "Fast energetic punk. Rock. 2004. Album: Loud Nights.",
  "slow ambient music for focus",
  "warm jazz piano",
  "Ballad. Pop. Requested: something mellow with strings and a female vocalist."
];
const reference = await pipeline("feature-extraction", "minilm", {dtype:"q8", device:"cpu"});
const tensor = await reference(texts, {pooling:"mean", normalize:true});
const expected = tensor.tolist();
tensor.dispose();
await reference.dispose();

const server = await createServer({configFile:"vite.config.ts", server:{port:1421, strictPort:true}, logLevel:"error"});
await server.listen();
const origin = "http://127.0.0.1:1421";
// URL paths include the slash before a Windows drive and escape spaces in the checkout path.
const embeddingsUrl = "/@fs" + new URL("../lib/embeddings.ts", import.meta.url).pathname;
const browser = await chromium.launch({channel:process.platform === "darwin" ? "chrome" : "msedge"});
const maxDifference = (a, b) => Math.max(...a.flatMap((row, i) => row.map((value, j) => Math.abs(value - b[i][j]))));
try {
  const context = await browser.newContext();
  const external = [];
  let failModel = !process.env.NOFAIL;
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) { external.push(url.href); return route.abort(); }
    // The first model download fails to verify recovery on the next request.
    if (failModel && url.pathname.endsWith("/model_quantized.onnx")) { failModel = false; return route.abort(); }
    return route.continue();
  });
  const page = await context.newPage();
  if (process.env.DEBUG) page.on("console", message => console.log("[page]", message.text()));
  await page.goto(origin);
  const result = await page.evaluate(async ({texts, embeddingsUrl}) => {
    const {embedTexts, onModelLoading} = await import(embeddingsUrl);
    const signal = () => new AbortController().signal;
    let loading = 0;
    onModelLoading(() => loading++);
    const failure = await embedTexts(["first load fails"], signal()).then(() => "", error => error.message);
    let ticks = 0;
    const timer = setInterval(() => ticks++, 10);
    const start = performance.now();
    const vectors = await embedTexts(texts, signal());
    const cold = performance.now() - start;
    const warmStart = performance.now();
    const repeated = await embedTexts(texts, signal());
    const warm = performance.now() - warmStart;
    // A representative recommendation batch: 80 distinct song descriptions.
    const batch = Array.from({length:80}, (_, i) => `Song ${i}. Artist ${i % 17}. ${["Rock","Jazz","Pop","Electronic"][i % 4]}. ${1970 + i}.`);
    const batchStart = performance.now();
    const batchVectors = await embedTexts(batch, signal());
    const batchMs = performance.now() - batchStart;
    clearInterval(timer);
    // Cancellation: the aborted request rejects and its text is never delivered to anyone.
    const abort = new AbortController();
    const cancelled = embedTexts(["cancel this request"], abort.signal).then(() => "resolved", error => error?.name ?? String(error));
    abort.abort(new DOMException("stale", "AbortError"));
    const preAborted = await embedTexts(["never sent"], AbortSignal.abort()).then(() => "resolved", () => "rejected").catch(() => "rejected");
    const [one, two, three] = await Promise.all([texts[2], texts[0], texts[1]].map(text => embedTexts([text], signal())));
    return {failure, loading, vectors, repeated, cold, warm, batchMs, batchCount:batchVectors.length, ticks,
      cancelled:await cancelled, preAborted, parallel:[one[0], two[0], three[0]]};
  }, {texts, embeddingsUrl});

  if (!process.env.NOFAIL) assert.match(result.failure, /could not load/);
  assert.ok(result.loading >= 1, "loading status reported");
  assert.equal(result.vectors.length, texts.length);
  assert.equal(result.vectors[0].length, 384);
  assert.deepEqual(result.vectors[0], result.vectors[3], "duplicate inputs share a vector");
  assert.deepEqual(result.vectors, result.repeated, "cached repeat matches");
  for (const vector of result.vectors) assert.ok(Math.abs(Math.hypot(...vector) - 1) < 1e-5, "normalized");
  const difference = maxDifference(expected, result.vectors);
  assert.ok(difference < 1e-4, "Maximum difference " + difference);
  assert.ok(maxDifference([expected[2], expected[0], expected[1]], result.parallel) < 1e-4, "parallel requests keep their own results");
  assert.equal(result.cancelled, "AbortError");
  assert.equal(result.preAborted, "rejected");
  assert.equal(result.batchCount, 80);
  assert.ok(result.ticks > 0, "UI timer kept running during inference");

  // Website cache: a new worker loads the model from the Cache API with model downloads blocked.
  await context.route("**/inference/models/**", route => route.abort());
  await page.reload();
  const cachedStart = await page.evaluate(async embeddingsUrl => {
    const {embedTexts} = await import(embeddingsUrl);
    const start = performance.now();
    await embedTexts(["reload from cache"], new AbortController().signal);
    return performance.now() - start;
  }, embeddingsUrl);
  assert.deepEqual(external, [], "no requests outside the app origin");
  console.log(JSON.stringify({coldMs:Math.round(result.cold), warmCachedMs:+result.warm.toFixed(2),
    batch80Ms:Math.round(result.batchMs), cachedReloadMs:Math.round(cachedStart), uiTicks:result.ticks, maximumDifference:difference}));
  console.log("Passed local inference regression test.");
} finally {
  await browser.close();
  await server.close();
}
