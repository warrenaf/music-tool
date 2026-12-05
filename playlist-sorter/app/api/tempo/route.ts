type Artist = {name?: string};
type Match = {title?: string; artist?: Artist | Artist[]; tempo?: number | string};

function normalize(value = "") {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim();
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const title = params.get("title")?.trim();
  const artist = params.get("artist")?.trim();
  const unavailable = () => Response.json({bpm:null}, {headers:{"Cache-Control":"no-store"}});
  if (!title || !artist || title.length > 512 || artist.length > 512) return unavailable();

  const key = process.env.GETSONGBPM_API_KEY;
  if (!key) return unavailable();
  const url = new URL("https://api.getsong.co/search/");
  url.searchParams.set("type", "both");
  url.searchParams.set("lookup", `song:${title} artist:${artist}`);
  try {
    const response = await fetch(url, {
      headers:{"X-API-KEY":key}, signal:AbortSignal.timeout(4500), cache:"no-store", redirect:"error"
    });
    if (!response.ok) return unavailable();
    const {search} = await response.json();
    if (!Array.isArray(search)) return unavailable();
    const tempos = new Set<number>();
    for (const match of search as Match[]) {
      const artists = Array.isArray(match.artist) ? match.artist : [match.artist];
      if (normalize(match.title) !== normalize(title) || !artists.some(a => normalize(a?.name) === normalize(artist))) continue;
      const bpm = Number(match.tempo);
      if (Number.isFinite(bpm) && bpm > 0 && bpm <= 400) tempos.add(bpm);
    }
    const bpm = tempos.size === 1 ? [...tempos][0] : null;
    return Response.json({bpm}, {headers:{"Cache-Control":`private, max-age=${bpm ? 604800 : 3600}`}});
  } catch {
    return unavailable();
  }
}
