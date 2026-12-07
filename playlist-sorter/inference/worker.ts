// One module worker owns the only model instance. Requests run one at a time so the
// WASM session is never entered concurrently and cancelled requests cannot post results.
import {env, pipeline} from "@huggingface/transformers";

const base = new URL("./", import.meta.url);
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = new URL("models/", base).pathname;
// Website: the Cache API keeps model files after the first download. Installed apps read bundled files.
env.useBrowserCache = typeof caches !== "undefined";
env.backends.onnx.wasm!.numThreads = 1;
env.backends.onnx.wasm!.proxy = false;
env.backends.onnx.wasm!.wasmPaths = base.href;

const batchSize = 12;
// 384 float32 values are about 1.5 KB, so 4000 entries stay near 6 MB.
const cacheLimit = 4000;
type Encoder = Awaited<ReturnType<typeof pipeline<"feature-extraction">>>;
let model: Promise<Encoder> | undefined;
const cache = new Map<string, Float32Array>();
const queued = new Set<number>();
const cancelled = new Set<number>();
let pending = Promise.resolve();

function remember(text: string, vector: Float32Array) {
  cache.delete(text);
  cache.set(text, vector);
  if (cache.size > cacheLimit) cache.delete(cache.keys().next().value!);
}

class LoadError extends Error {}
function load() {
  // Transformers.js can keep partially loaded state after a failed download, so a load failure
  // is reported as fatal and the client replaces this worker before retrying.
  return model ??= pipeline("feature-extraction", "minilm", {dtype:"q8", device:"wasm"})
    .catch(error => { throw new LoadError(error instanceof Error ? error.message : String(error)); });
}

async function embed(id: number, texts: string[]) {
  const vectors = new Map<string, Float32Array>();
  for (const text of texts) {
    const cached = cache.get(text);
    if (cached) { vectors.set(text, cached); remember(text, cached); }
  }
  const missing = [...new Set(texts)].filter(text => !vectors.has(text));
  if (missing.length) {
    if (!model) postMessage({id, status:"loading"});
    const encoder = await load();
    for (let offset = 0; offset < missing.length; offset += batchSize) {
      if (cancelled.has(id)) return;
      const batch = missing.slice(offset, offset + batchSize);
      const result = await encoder(batch, {pooling:"mean", normalize:true});
      const [, width] = result.dims as number[];
      const data = result.data as Float32Array;
      batch.forEach((text, index) => {
        const vector = data.slice(index * width, (index + 1) * width);
        vectors.set(text, vector);
        remember(text, vector);
      });
      result.dispose();
    }
  }
  if (!cancelled.has(id)) postMessage({id, vectors:texts.map(text => Array.from(vectors.get(text)!))});
}

self.onmessage = ({data}) => {
  if (data.cancel) { if (queued.has(data.id)) cancelled.add(data.id); return; }
  queued.add(data.id);
  pending = pending.then(async () => {
    try {
      if (!cancelled.has(data.id)) await embed(data.id, data.texts);
    } catch (error) {
      postMessage({id:data.id, error:error instanceof Error ? error.message : String(error), fatal:error instanceof LoadError});
    } finally {
      queued.delete(data.id);
      cancelled.delete(data.id);
    }
  });
};
