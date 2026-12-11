import type { Feedback, SmartMemory, UpNext } from "./curator";
import type { RecommendationSettings } from "./recommendation-settings";
import type { Song } from "./music";
import type { Resource, SourceCategory } from "./pool";

export type Session = {
  pool: Song[];
  prompt: string;
  seen: Set<string>;
  feedback: Feedback[];
  current?: Song;
  queue: Song[];
  manual: Song[];
  /** Legacy: requests saved before Up next existed. New requests go to upNext. */
  nextRequest?: string;
  /** The song that plays after the current one, unless the listener queued songs themselves. */
  upNext?: UpNext;
  /** Rules and ratings from Smart mode, used by the local engine. */
  smart?: SmartMemory;
  /** Songs the listener chose to build the session's sound around (see stapleDirection in lib/curator). */
  staples?: Song[];
  /** Shuffle starred: automatic picks come only from the listener's starred songs, at random (see lib/shuffle). */
  shuffle?: boolean;
  mystery?: boolean;
  variability?: number;
};

export type Snapshot = {
  session: Session;
  sources: Resource[];
  categories: SourceCategory[];
  scope: string;
  term: string;
  prompt: string;
  position: number;
  draftVariability?: number;
  settings?: Partial<RecommendationSettings> & {variability?: number};
  catalogSetup?: CatalogSetup & {selection?: {query: string}};
};

export type CatalogSetup = {
  enabled: boolean;
  direction: string;
};

export type SavedSession = { id: string; title: string; savedAt: number };

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("sleevenote-sessions", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("sessions");
      request.result.createObjectStore("summaries", {keyPath:"id"});
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function read<T>(store: string, select: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = select(db.transaction(store).objectStore(store));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

export async function listSessions(): Promise<SavedSession[]> {
  const all = await read("summaries", store => store.getAll()) as SavedSession[];
  return all.sort((a, b) => b.savedAt - a.savedAt);
}

export async function loadSession(id: string) {
  const db = await openDatabase();
  try {
    return await new Promise<{snapshot: Snapshot; title: string} | undefined>((resolve, reject) => {
      const transaction = db.transaction(["sessions", "summaries"]);
      const snapshot = transaction.objectStore("sessions").get(id);
      const summary = transaction.objectStore("summaries").get(id);
      transaction.oncomplete = () => {
        const saved = snapshot.result as Snapshot | undefined;
        resolve(saved && {snapshot:saved, title:summary.result?.title ?? saved.session.prompt});
      };
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

export async function saveSession(id: string, snapshot: Snapshot, title: string) {
  const db = await openDatabase();
  const summary: SavedSession = {id, title, savedAt:Date.now()};
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(["sessions", "summaries"], "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      transaction.objectStore("sessions").put(snapshot, id);
      transaction.objectStore("summaries").put(summary);
    });
    return summary;
  } finally { db.close(); }
}

export async function renameSession(id: string, title: string) {
  const db = await openDatabase();
  try {
    return await new Promise<SavedSession | undefined>((resolve, reject) => {
      const transaction = db.transaction("summaries", "readwrite");
      const summaries = transaction.objectStore("summaries");
      const request = summaries.get(id);
      let renamed: SavedSession | undefined;
      request.onsuccess = () => {
        const summary = request.result as SavedSession | undefined;
        if (summary) {
          renamed = {...summary, title};
          summaries.put(renamed);
        }
      };
      transaction.oncomplete = () => resolve(renamed);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

export async function deleteSession(id: string) {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(["sessions", "summaries"], "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      transaction.objectStore("sessions").delete(id);
      transaction.objectStore("summaries").delete(id);
    });
  } finally { db.close(); }
}
