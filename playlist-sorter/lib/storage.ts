import { listSessions, loadSession, saveSession, deleteSession, renameSession } from "./sessions";

export const sessions = {listSessions, loadSession, saveSession, deleteSession, renameSession};

// IndexedDB and Web Storage persist in the installed app's origin on both webviews.
export const preferences = {
  getItem(key: string) { return localStorage.getItem(key); },
  setItem(key: string, value: string) { localStorage.setItem(key, value); }
};
