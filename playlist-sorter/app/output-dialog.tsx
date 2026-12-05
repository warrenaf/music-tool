"use client";

import { useEffect, useRef } from "react";
import type { Resource } from "../lib/pool";

export default function OutputDialog({playlists, current, addTrack, onSave, onClose}: {
  playlists: Resource[];
  current?: string;
  addTrack: boolean;
  onSave: (playlist: Resource) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return <dialog ref={dialog} className="panel output-dialog" aria-labelledby="output-title" onCancel={event => {
    event.preventDefault();
    onClose();
  }}>
    <h2 id="output-title">{current ? "Change output" : "Set output"}</h2>
    <form onSubmit={event => {
      event.preventDefault();
      const id = new FormData(event.currentTarget).get("playlist");
      const playlist = playlists.find(item => item.id === id);
      if (playlist) onSave(playlist);
    }}>
      {playlists.length ? <label className="field">Default playlist
        <select name="playlist" required defaultValue={playlists.some(item => item.id === current) ? current : ""}>
          <option value="" disabled>Choose a playlist</option>
          {playlists.map(item => <option key={item.id} value={item.id}>{item.attributes.name}</option>)}
        </select>
      </label> : <p className="help">You don’t have an editable playlist in your Apple Music library.</p>}
      <div className="song-navigation output-actions">
        <button type="button" className="secondary" onClick={onClose}>Cancel</button>
        <button disabled={!playlists.length}>{addTrack ? "Save and add track" : "Save output"}</button>
      </div>
    </form>
  </dialog>;
}
