import path from "node:path";
import { env, pipeline } from "@huggingface/transformers";

export const runtime = "nodejs";
env.cacheDir = path.join(process.cwd(), ".next/cache/curator");
const loadModel = () => pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", { dtype: "q8", device: "cpu" });
let model: ReturnType<typeof loadModel> | undefined;
const embeddings = new Map<string, number[]>();
let pending: Promise<void> = Promise.resolve();

async function embed(texts: string[]) {
  const vectors = new Map<string, number[]>();
  const missing: string[] = [];
  for (const text of new Set(texts)) {
    const cached = embeddings.get(text);
    if (cached) vectors.set(text, cached);
    else missing.push(text);
  }
  if (missing.length) {
    const encoder = await (model ??= loadModel().catch(error => { model = undefined; throw error; }));
    for (let offset = 0; offset < missing.length; offset += 12) {
      const batch = missing.slice(offset, offset + 12);
      const result = await encoder(batch, { pooling: "mean", normalize: true });
      const values = result.tolist() as number[][];
      result.dispose();
      batch.forEach((text, i) => {
        vectors.set(text, values[i]);
        embeddings.set(text, values[i]);
        if (embeddings.size > 3000) embeddings.delete(embeddings.keys().next().value!);
      });
    }
  }
  return texts.map(text => vectors.get(text)!);
}

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin &&
      request.headers.get("origin") !== new URL(request.url).protocol + "//" + request.headers.get("host"))
    return Response.json({ error: "Open the curator in this app." }, {status: 403});
  const body = await request.json().catch(() => null);
  const texts: unknown = body?.texts;
  if (!Array.isArray(texts) || !texts.length || texts.length > 80 || texts.some(text => typeof text !== "string" || !text.length || text.length > 1200))
    return Response.json({error: "Invalid curator input."}, {status: 400});
  const task = pending.then(() => embed(texts));
  pending = task.then(() => {}, () => {});
  try {
    return Response.json({vectors: await task}, {headers: {"Cache-Control": "no-store"}});
  } catch {
    return Response.json({error: "The local AI model could not load. Check the server’s internet connection for its first download."}, {status: 503});
  }
}
