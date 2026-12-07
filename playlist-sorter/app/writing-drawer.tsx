"use client";

import { useEffect, useRef, type ReactNode } from "react";

export default function WritingDrawer({title, label, initial, busy, message, submitLabel, limit, extraAction, onClose, onSubmit}: {
  title: string; label: string; initial: string; busy: boolean; message: string; submitLabel: string; limit: number;
  extraAction?: ReactNode;
  onClose: () => void; onSubmit: (text: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog className="panel output-dialog writing-drawer" ref={ref} aria-label={title} onCancel={event => {
    event.preventDefault();
    if (!busy) onClose();
  }}>
    <form onSubmit={event => {
      event.preventDefault();
      const text = new FormData(event.currentTarget).get("text");
      if (typeof text === "string" && text.trim()) onSubmit(text.trim());
    }}>
      <label className="field">{label}<textarea autoFocus name="text" required maxLength={limit} defaultValue={initial} disabled={busy} /></label>
      <div role="status" className="notice">{message}</div>
      <div className="song-navigation">
        {extraAction}
        <button type="button" className="secondary" disabled={busy} onClick={onClose}>Close</button>
        <button disabled={busy}>{submitLabel}</button>
      </div>
    </form>
  </dialog>;
}
