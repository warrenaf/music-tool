// Local web requests use the current origin. The access form configures other environments.
let base = "";
let credential = "";
export function configureBackend(url: string, accessCode: string) {
  base = new URL(url).origin;
  credential = accessCode;
}
export function backendFetch(path: "/api/developer-token", init: RequestInit) {
  const headers = new Headers(init.headers);
  if (credential) headers.set("Authorization", "Bearer " + credential);
  return fetch(base + path, {...init, headers, redirect:"error"});
}
