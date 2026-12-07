"use client";

import { useEffect, useRef, useState } from "react";
import type { Song } from "../lib/music";
import { songKey, type Resource } from "../lib/pool";

export default function QueueDialog({queue, current, busy, message, onSearch, onAdd, onRemove, onClose}: {
  queue: Song[];
  current?: Song;
  busy: boolean;
  message: string;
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

  return <dialog ref={dialog} className="panel output-dialog" aria-labelledby="queue-title" onCancel={event => {
    event.preventDefault();
    if (!busy) onClose();
  }}>
    <h2 id="queue-title">Queue songs</h2>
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
      <button className="secondary queue-result" disabled={busy || [current, ...queue].some(song => song && songKey(song) === songKey(item as Song))}
        aria-label={"Queue " + item.attributes.name} onClick={() => onAdd(item)}>{item.attributes.name}<small>{item.attributes.artistName}</small></button>
    </li>)}</ul>
    {!!queue.length && <><h3>Queued to play next</h3><ol className="scroll-list">{queue.map(song => <li key={songKey(song)}>
      <span>{song.attributes.name}</span>
      <button className="secondary" disabled={busy} onClick={() => onRemove(song)} aria-label={"Remove " + song.attributes.name + " from queue"}>Remove</button>
    </li>)}</ol></>}
    <button className="secondary output-actions" disabled={busy} onClick={onClose}>Done</button>
  </dialog>;
}
