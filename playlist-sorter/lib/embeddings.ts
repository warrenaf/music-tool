// Shared local text-embedding interface for the website and installed apps.
// The worker runs Xenova/all-MiniLM-L6-v2 (q8, mean pooling, normalized) off the UI thread.
let worker: Worker | undefined;
let nextId = 0;
type Request = {resolve:(vectors:number[][])=>void; reject:(error:Error)=>void; cleanup:()=>void};
const requests = new Map<number, Request>();
const loadingListeners = new Set<() => void>();

/** Notifies while the model is being loaded for a request. Returns an unsubscribe function. */
export function onModelLoading(listener: () => void) {
  loadingListeners.add(listener);
  return () => { loadingListeners.delete(listener); };
}

function workerUrl() {
  // Resolve against the document so the packaged Tauri origin and the website both work.
  return new URL("inference/worker.js", new URL("/", location.href)).href;
}

function reset(current: Worker, message: string) {
  current.terminate();
  if (worker === current) worker = undefined;
  for (const request of requests.values()) {
    request.cleanup();
    request.reject(new Error(message));
  }
  requests.clear();
}

function getWorker() {
  if (worker) return worker;
  const current = new Worker(workerUrl(), {type:"module"});
  current.onmessage = ({data}) => {
    if (data.error) console.warn("Local inference failed:", data.error);
    // A failed model load leaves the worker unusable. The next request starts a fresh worker.
    if (data.fatal) return reset(current, "The recommendation model could not load. Try again.");
    const request = requests.get(data.id);
    if (!request) return;
    if (data.status === "loading") { loadingListeners.forEach(listener => listener()); return; }
    requests.delete(data.id);
    request.cleanup();
    if (data.error) request.reject(new Error("Recommendations could not be calculated. Try again."));
    else request.resolve(data.vectors);
  };
  current.onerror = event => {
    event?.preventDefault?.();
    reset(current, "The recommendation model stopped. Try again.");
  };
  worker = current;
  return current;
}

/**
 * Returns one normalized 384-dimension vector per input, in input order.
 * Aborting rejects with the signal's reason and prevents the result from being delivered.
 */
export function embedTexts(texts: string[], signal: AbortSignal): Promise<number[][]> {
  if (signal.aborted) return Promise.reject(signal.reason);
  if (!texts.length || texts.length > 80 || texts.some(text => !text.length || text.length > 1200)) {
    return Promise.reject(new Error("Invalid recommendation input."));
  }
  return new Promise((resolve, reject) => {
    const current = getWorker();
    const id = ++nextId;
    const abort = () => {
      if (requests.delete(id)) current.postMessage({id, cancel:true});
      reject(signal.reason);
    };
    requests.set(id, {resolve, reject, cleanup:() => signal.removeEventListener("abort", abort)});
    signal.addEventListener("abort", abort, {once:true});
    current.postMessage({id, texts});
  });
}
