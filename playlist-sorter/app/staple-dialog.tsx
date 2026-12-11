import { useEffect, useRef, useState } from "react";
import type { Song } from "../lib/music";
import { songKey } from "../lib/pool";
import { stapleLimit } from "../lib/curator";
import { Cover } from "./queue-dialog";

type Props = {
  staples: Song[];
  connected: boolean;
  onStaples: (songs: Song[]) => void;
  onFind: (query: string, signal: AbortSignal) => Promise<Song[]>;
  onClose: () => void;
};

/** Chooses the staple songs a session's sound is built around. Changes apply as they're made. */
export default function StapleDialog({staples, connected, onStaples, onFind, onClose}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const searching = useRef<AbortController>(null);
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<Song[]>([]);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { searching.current?.abort(); dialog?.close(); };
  }, []);
  const chosen = new Set(staples.map(songKey));
  const full = staples.length >= stapleLimit;

  async function search() {
    const query = term.trim();
    if (!query) return;
    searching.current?.abort();
    const control = new AbortController();
    searching.current = control;
    setBusy(true);
    setStatus("Searching songs…");
    try {
      const found = await onFind(query, control.signal);
      if (control.signal.aborted) return;
      setResults(found);
      setStatus(found.length ? "" : "No songs matched that search.");
    } catch (error) {
      if (!control.signal.aborted) setStatus(error instanceof Error ? error.message : "The search didn’t finish. Try again.");
    } finally {
      if (searching.current === control) { searching.current = null; setBusy(false); }
    }
  }

  return <dialog ref={ref} className="panel output-dialog staple-dialog" aria-labelledby="staple-title" onCancel={event => {
    event.preventDefault();
    onClose();
  }}>
    <h2 id="staple-title">Staple songs</h2>
    <p className="help">Choose up to {stapleLimit} songs to build the session’s sound around. Picks lean toward songs like these, and they can play during the session too.</p>
    <h3>Chosen · {staples.length} of {stapleLimit}</h3>
    {staples.length ? <ul className="staple-list" aria-label="Staple songs">{staples.map(song => <li key={songKey(song)}>
      <Cover song={song}/>
      <span className="queue-song"><strong>{song.attributes.name}</strong><small>{song.attributes.artistName}</small></span>
      <button type="button" className="secondary" aria-label={"Remove " + song.attributes.name + " from staple songs"}
        onClick={() => onStaples(staples.filter(item => songKey(item) !== songKey(song)))}>Remove</button>
    </li>)}</ul> : <p className="help">None yet. Search for a song below.</p>}
    <form className="criteria-search" onSubmit={event => { event.preventDefault(); void search(); }}>
      <label className="field">Find a song<input type="search" value={term} placeholder="Song or artist"
        onChange={event => setTerm(event.target.value)}/></label>
      <button className="secondary" disabled={busy || !connected || !term.trim()}>Search</button>
    </form>
    <p className="notice" role="status">{status || (!connected ? "Connect Apple Music to search for songs." : full ? `You’ve chosen ${stapleLimit} songs. Remove one to add another.` : "")}</p>
    <ul className="scroll-list" aria-label="Staple song search results">{results.map(song => {
      const added = chosen.has(songKey(song));
      return <li key={songKey(song)}>
        <button type="button" className="secondary staple-result" disabled={added || full}
          aria-label={(added ? "Chosen: " : "Choose ") + song.attributes.name} onClick={() => onStaples([...staples, song])}>
          <Cover song={song}/>
          <span className="queue-song"><strong>{song.attributes.name}</strong><small>{song.attributes.artistName}{added ? " · Chosen" : ""}</small></span>
        </button>
      </li>;
    })}</ul>
    <button className="secondary output-actions" onClick={onClose}>Done</button>
  </dialog>;
}
