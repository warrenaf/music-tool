import { useEffect, useState } from "react";

export function useSongTempo(title?: string, artist?: string) {
  const query = title && artist ? new URLSearchParams({title, artist}).toString() : "";
  const [match, setMatch] = useState<{query:string; bpm:number} | null>(null);

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    fetch("/api/tempo?" + query, {signal:controller.signal})
      .then(response => response.ok ? response.json() : null)
      .then(result => {
        if (!controller.signal.aborted) {
          setMatch(result?.bpm > 0 ? {query, bpm:result.bpm} : null);
        }
      })
      .catch(() => { if (!controller.signal.aborted) setMatch(null); });
    return () => controller.abort();
  }, [query]);

  return match?.query === query ? match.bpm : undefined;
}
