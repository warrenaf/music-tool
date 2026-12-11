"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { Song } from "../lib/music";
import { songKey, type Resource } from "../lib/pool";
import { Icon } from "./instruments";
import { useSmartStatus } from "./smart-toggle";

/** A search result; why says how a Smart search suggestion fits the description. */
export type Found = {item: Resource; why?: string};
export type SearchMode = "catalog" | "library" | "smart";

/** One upcoming song, in play order. The listener can move any of them. */
export type QueueEntry = {song: Song; kind: "request" | "added" | "chosen"};

/** A small cover, with a music note when the song has no artwork or it fails to load. */
export function Cover({song}: {song: Song}) {
  const url = song.attributes.artwork?.url.replace("{w}", "96").replace("{h}", "96");
  return <span className="queue-cover" aria-hidden="true"><Icon name="music" size={14}/>
    {url?.startsWith("https://") && <img src={url} width={40} height={40} alt="" loading="lazy" onError={event => {event.currentTarget.hidden = true;}}/>}
  </span>;
}

const reasons = {request:"Your request", added:"Added by you", chosen:"Chosen for you"};
const holdTime = 300;

/** The entries with one moved from one place to another, as shown while dragging. */
function moved<T>(items: T[], from: number, to: number) {
  const order = [...items];
  const [item] = order.splice(from, 1);
  order.splice(to, 0, item);
  return order;
}

export default function QueueDialog({entries, current, playing, busy, message, note, onRefresh, onClearRequest, onSearch, onAdd, onRemove, onMove, onClose}: {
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
  onSearch: (term: string, mode: SearchMode, update: (results: Found[]) => void) => void;
  onAdd: (track: Resource) => void;
  onRemove: (track: Song) => void;
  /** Moves the song with this key to a new place in the play order. */
  onMove: (key: string, to: number) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [term, setTerm] = useState("");
  const [catalog, setCatalog] = useState(true);
  const [smart, setSmart] = useState(false);
  const [results, setResults] = useState<Found[]>([]);
  const smartState = useSmartStatus();
  const smartNote = smartState.state === "used-up" ? "Today’s smart picks are used up, so searches use regular search until tomorrow."
    : smartState.state === "unavailable" ? "Smart search isn’t available right now, so searches use regular search."
    : "Each new search uses 1 smart pick" + (typeof smartState.remaining === "number" ? ` · ${smartState.remaining} left today` : "") + ". Repeating a search is free.";
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  const waiting = !entries.some(entry => entry.kind === "chosen");

  // Hold a song for a moment, then drag it up or down. The list scrolls normally until the hold
  // completes; after that, finger movement moves the song instead.
  const list = useRef<HTMLOListElement>(null);
  const [drag, setDrag] = useState<{key: string; from: number; to: number}>();
  const dragging = useRef(false);
  const hold = useRef<{timer: number; x: number; y: number}>(undefined);
  const order = entries.map(entry => songKey(entry.song)).join(",");
  function cancelHold() {
    if (hold.current) clearTimeout(hold.current.timer);
    hold.current = undefined;
  }
  function endDrag() {
    cancelHold();
    dragging.current = false;
    setDrag(undefined);
  }
  // The queue changed underneath (a song started, or Up next was chosen): drop the drag. After a
  // move with the arrow keys, focus stays on the moved song.
  const refocus = useRef("");
  useEffect(() => {
    endDrag();
    const key = refocus.current;
    refocus.current = "";
    if (key) list.current?.querySelector<HTMLElement>(`li[data-key="${CSS.escape(key)}"] .queue-grip`)?.focus();
  }, [order]);
  useEffect(() => {
    const element = list.current;
    const block = (event: TouchEvent) => { if (dragging.current) event.preventDefault(); };
    element?.addEventListener("touchmove", block, {passive:false});
    return () => element?.removeEventListener("touchmove", block);
  }, []);
  function startHold(event: PointerEvent<HTMLLIElement>, index: number) {
    if (busy || event.button !== 0 || (event.target as Element).closest("button:not(.queue-grip)")) return;
    cancelHold();
    const key = songKey(entries[index].song);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    hold.current = {x:event.clientX, y:event.clientY, timer:window.setTimeout(() => {
      hold.current = undefined;
      dragging.current = true;
      setDrag({key, from:index, to:index});
      navigator.vibrate?.(10);
    }, holdTime)};
  }
  function movePointer(event: PointerEvent<HTMLLIElement>) {
    const start = hold.current;
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) cancelHold();
    if (!drag || !list.current) return;
    // The new place is the number of other songs whose middle is above the pointer.
    const rows = [...list.current.querySelectorAll<HTMLElement>("li[data-key]")].filter(row => row.dataset.key !== drag.key);
    const to = rows.filter(row => {
      const box = row.getBoundingClientRect();
      return box.top + box.height / 2 < event.clientY;
    }).length;
    if (to !== drag.to) setDrag({...drag, to});
  }
  function drop() {
    if (drag && drag.to !== drag.from) onMove(drag.key, drag.to);
    endDrag();
  }
  const shown = drag ? moved(entries, drag.from, drag.to) : entries;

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
      <ol ref={list} className="scroll-list up-next-list" aria-label="Up next" data-dragging={!!drag}>
        {shown.map((entry, index) => <li key={songKey(entry.song)} data-key={songKey(entry.song)} data-next={index === 0}
          data-dragged={drag?.key === songKey(entry.song)}
          onPointerDown={event => startHold(event, entries.indexOf(entry))} onPointerMove={movePointer}
          onPointerUp={drop} onPointerCancel={endDrag} onLostPointerCapture={() => { if (!drag) cancelHold(); }}
          onContextMenu={event => event.preventDefault()}>
          <button type="button" className="queue-grip" disabled={busy || entries.length < 2}
            aria-label={"Move " + entry.song.attributes.name} title="Hold and drag to move, or use the arrow keys"
            onKeyDown={event => {
              const to = index + (event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0);
              if (to === index || to < 0 || to >= entries.length) return;
              event.preventDefault();
              refocus.current = songKey(entry.song);
              onMove(songKey(entry.song), to);
            }}><Icon name="grip" size={16}/></button>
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
    <p className="help">Songs you add go to the top of the queue. Hold a song in Up next and drag it to change the order.</p>
    <div className="source-modes search-modes" role="group" aria-label="Search type">
      {([[false, "Search"], [true, "Smart search"]] as const).map(([value, label]) =>
        <button key={label} type="button" aria-pressed={smart === value} disabled={busy} onClick={() => {
          setSmart(value);
          setResults([]);
        }}>{value && <Icon name="star" size={13}/>}{label}</button>)}
    </div>
    {smart ? <p className="help">Describe the song you want, such as a scene, a show’s opening or a line from it, and choose from the best matches. {smartNote}</p>
      : <label className="field">Search in<select value={catalog ? "catalog" : "library"} disabled={busy} onChange={event => {
        setCatalog(event.target.value === "catalog");
        setResults([]);
      }}>
        <option value="catalog">Apple Music catalog</option>
        <option value="library">My library</option>
      </select></label>}
    <form className="criteria-search" onSubmit={event => {
      event.preventDefault();
      if (term.trim()) onSearch(term.trim(), smart ? "smart" : catalog ? "catalog" : "library", setResults);
    }}>
      <label className="field">{smart ? "Describe a song" : "Song search"}<input type="search" value={term} disabled={busy}
        maxLength={smart ? 300 : undefined} placeholder={smart ? "The intro to Tokyo Ghoul season 2" : undefined} onChange={event => {
        setTerm(event.target.value);
        setResults([]);
      }} /></label>
      <button className="secondary" disabled={busy || !term.trim()}>{smart ? "Smart search" : "Search songs"}</button>
    </form>
    <p className="notice" role="status">{message}</p>
    <ul className="scroll-list" aria-label="Song search results">{results.map(({item, why}) => <li key={item.type + "/" + item.id}>
      <button className="secondary queue-result" disabled={busy || [current, ...entries.map(entry => entry.song)].some(song => song && songKey(song) === songKey(item as Song))}
        aria-label={"Queue " + item.attributes.name} onClick={() => onAdd(item)}>{item.attributes.name}<small>{item.attributes.artistName}</small>
        {why && <small className="queue-why">{why}</small>}</button>
    </li>)}</ul>
    <button className="secondary output-actions" disabled={busy} onClick={onClose}>Done</button>
  </dialog>;
}
