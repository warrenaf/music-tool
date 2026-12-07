import { allowedOrigin, backendHeaders, preflight } from "../../../lib/backend-access";

export const OPTIONS = preflight;

export function POST(request: Request) {
  return new Response(null, {status:allowedOrigin(request) ? 204 : 403, headers:backendHeaders(request)});
}
