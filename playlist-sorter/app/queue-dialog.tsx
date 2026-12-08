"use client";

import { useEffect, useRef, useState } from "react";
import type { Song } from "../lib/music";
import { songKey, type Resource } from "../lib/pool";
import { Icon } from "./instruments";

/** One upcoming song, in play order: a request, then songs you added (newest first), then the automatic pick. */
export type QueueEntry = {song: Song; kind: "request" | "added" | "chosen"};

/** A small cover, with a music note when the song has no artwork or it fails to load. */
function Cover({song}: {song: Song}) {
  const url = song.attributes.artwork?.url.replace("{w}", "96").replace("{h}", "96");
  return <span className="queue-cover" aria-hidden="true"><Icon name="music" size={14}/>
    {url?.startsWith("https://") && <img src={url} width={40} height={40} alt="" loading="lazy" onError={event => {event.currentTarget.hidden = true;}}/>}
  </span>;
}

const reasons = {request:"Your request", added:"Added by you", chosen:"Chosen for you"};

export default function QueueDialog({entries, current, playing, busy, message, note, onRefresh, onClearRequest, onSearch, onAdd, onRemove, onClose}: {
  entries: QueueEntry[];
  current?: Song;
  /** A song is loaded, so the automatic pick can be refreshed. */
  playing: boolean;
  busy: boolean;
  message: string;
  /** Says when the automatic pick predates the latest changes. */
  note: string;
  onRefresh: () => void;
  onClearRequest: () => void;
  onSearch: (term: string, catalog: boolean, update: (results: Resource[]) => void) => void;
  onAdd: (track: Resource) => void;
  onRemove: (track: Song) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [term, setTerm] = useState("");
  const [catalog, setCatalog] = useState(true);
  const [results, setResults] = useState<Resource[]>([]);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  const waiting = !entries.some(entry => entry.kind === "chosen");

  return <dialog ref={dialog} className="panel output-dialog queue-dialog" aria-labelledby="queue-title" onCancel={event => {
    event.preventDefault();
    if (!busy) onClose();
  }}>
    <h2 id="queue-title">Queue</h2>
    <section aria-labelledby="up-next-title">
      <div className="queue-head">
        <h3 id="up-next-title">Up next</h3>
        <button className="quiet" aria-label="Refresh up next" title="Choose the automatic pick again" disabled={!playing || busy}
          onClick={onRefresh}><Icon name="refresh" size={14}/>Refresh</button>
      </div>
      <ol className="scroll-list up-next-list" aria-label="Up next">
        {entries.map((entry, index) => <li key={songKey(entry.song)} data-next={index === 0}>
          <Cover song={entry.song}/>
          <span className="queue-song"><strong>{entry.song.attributes.name}</strong>
            <small>{entry.song.attributes.artistName} · {index === 0 ? "Plays next · " : ""}{reasons[entry.kind]}</small></span>
          {entry.kind === "added" && <button className="secondary" disabled={busy} onClick={() => onRemove(entry.song)}
            aria-label={"Remove " + entry.song.attributes.name + " from queue"}>Remove</button>}
          {entry.kind === "request" && <button className="secondary" disabled={busy} onClick={onClearRequest}>Clear request</button>}
        </li>)}
        {waiting && <li className="queue-waiting">{playing ? "Your next pick is chosen after 15 seconds of play." : "Nothing chosen yet."}</li>}
      </ol>
      {note && <p className="up-next-note">{note}</p>}
    </section>
    <h3>Add songs</h3>
    <p className="help">Songs you add go to the top of the queue.</p>
    <label className="field">Search in<select value={catalog ? "catalog" : "library"} disabled={busy} onChange={event => {
      setCatalog(event.target.value === "catalog");
      setResults([]);
    }}>
      <option value="catalog">Apple Music catalog</option>
      <option value="library">My library</option>
    </select></label>
    <form className="criteria-search" onSubmit={event => {
      event.preventDefault();
      if (term.trim()) onSearch(term.trim(), catalog, setResults);
    }}>
      <label className="field">Song search<input type="search" value={term} disabled={busy} onChange={event => {
        setTerm(event.target.value);
        setResults([]);
      }} /></label>
      <button className="secondary" disabled={busy || !term.trim()}>Search songs</button>
    </form>
    <p className="notice" role="status">{message}</p>
    <ul className="scroll-list" aria-label="Song search results">{results.map(item => <li key={item.type + "/" + item.id}>
      <button className="secondary queue-result" disabled={busy || [current, ...entries.map(entry => entry.song)].some(song => song && songKey(song) === songKey(item as Song))}
        aria-label={"Queue " + item.attributes.name} onClick={() => onAdd(item)}>{item.attributes.name}<small>{item.attributes.artistName}</small></button>
    </li>)}</ul>
    <button className="secondary output-actions" disabled={busy} onClick={onClose}>Done</button>
  </dialog>;
}
