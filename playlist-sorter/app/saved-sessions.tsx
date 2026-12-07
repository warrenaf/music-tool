import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { SavedSession } from "../lib/sessions";
import { Icon } from "./instruments";

export default function SavedSessions({sessions, busy, onLoad, onDelete}: {
  sessions?: SavedSession[];
  busy: boolean;
  onLoad: (id: string) => void;
  onDelete: (item: SavedSession) => void;
}) {
  const [search, setSearch] = useState("");
  const hold = useRef<{timer: ReturnType<typeof setTimeout>; x: number; y: number} | null>(null);
  const heldSession = useRef<string | null>(null);
  function cancelHold() {
    if (hold.current) clearTimeout(hold.current.timer);
    hold.current = null;
  }
  useEffect(() => cancelHold, []);

  function startHold(event: PointerEvent<HTMLButtonElement>, item: SavedSession) {
    cancelHold();
    heldSession.current = null;
    if (event.pointerType === "mouse" || !event.isPrimary) return;
    const timer = setTimeout(() => {
      hold.current = null;
      heldSession.current = item.id;
      onDelete(item);
    }, 500);
    hold.current = {timer, x:event.clientX, y:event.clientY};
  }

  const query = search.trim().toLocaleLowerCase();
  const matches = sessions?.filter(item => item.title.toLocaleLowerCase().includes(query));
  return <div className="saved-library">
    <label className="field">Search sessions
      <input type="search" value={search} onChange={event=>setSearch(event.target.value)} />
    </label>
    {!!matches?.length && <>
      <p className="help">Press and hold or right-click a session to delete it.</p>
      <ul className="saved-grid" aria-label="Saved sessions">{matches.map(item => <li key={item.id}>
        <button className="panel saved-session" disabled={busy}
          onPointerDown={event=>startHold(event, item)}
          onPointerMove={event=>{
            const start = hold.current;
            if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) cancelHold();
          }}
          onPointerUp={cancelHold} onPointerCancel={cancelHold} onPointerLeave={cancelHold}
          onContextMenu={event=>{
            event.preventDefault();
            cancelHold();
            if (heldSession.current === item.id) return;
            heldSession.current = item.id;
            onDelete(item);
          }}
          onKeyDown={event=>{
            if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
              event.preventDefault();
              onDelete(item);
            }
          }}
          onClick={event=>{
            if (heldSession.current === item.id && event.detail) {
              heldSession.current = null;
              return;
            }
            onLoad(item.id);
          }}>
          <Icon name="folder"/>
          <strong>{item.title}</strong>
          <small>{new Date(item.savedAt).toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"})}</small>
        </button>
      </li>)}</ul>
    </>}
    {sessions && !matches?.length && <p className="empty-list">{sessions.length ? "No sessions match your search." : "No saved sessions yet."}</p>}
  </div>;
}
