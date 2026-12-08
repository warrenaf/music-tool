// Local web requests use the current origin. The access form configures other environments.
// The iPhone app has no backend unless its build names one; then backend features stay off.
let base = "";
let credential = "";
let available = true;
export function configureBackend(url: string, accessCode: string) {
  base = new URL(url).origin;
  credential = accessCode;
  available = true;
}
export function disableBackend() {
  available = false;
}
export const backendAvailable = () => available;
export function backendFetch(path: "/api/developer-token" | "/api/smart", init: RequestInit) {
  if (!available) return Promise.reject(Error("No backend is configured."));
  const headers = new Headers(init.headers);
  if (credential) headers.set("Authorization", "Bearer " + credential);
  return fetch(base + path, {...init, headers, redirect:"error"});
}
