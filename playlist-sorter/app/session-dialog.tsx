import { useEffect, useRef } from "react";

type Props = {
  mode: "save" | "rename" | "delete";
  title: string;
  busy: boolean;
  message: string;
  onClose: () => void;
  onSubmit: (title: string) => void;
};

const labels = {save:"Save session", rename:"Rename session", delete:"Delete session"};

export default function SessionDialog({mode, title, busy, message, onClose, onSubmit}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return <dialog ref={ref} className="panel output-dialog" aria-labelledby="session-dialog-title" onCancel={event=>{
    event.preventDefault();
    if (!busy) onClose();
  }}>
    <h2 id="session-dialog-title">{labels[mode]}</h2>
    <form onSubmit={event=>{
      event.preventDefault();
      const value = new FormData(event.currentTarget).get("title");
      const name = typeof value === "string" ? value.trim() : "";
      if (mode === "delete" || name) onSubmit(name);
    }}>
      {mode === "delete" ? <p>Delete “{title}” from saved sessions?</p> :
        <label className="field">Session title
          <input name="title" type="text" defaultValue={title} required pattern={".*\\S.*"}
            disabled={busy} autoFocus onFocus={event=>event.currentTarget.select()}/>
        </label>}
      <p className="notice" role="status">{message}</p>
      <div className="song-navigation">
        <button type="button" disabled={busy} autoFocus={mode === "delete"} onClick={onClose}>Cancel</button>
        <button className={mode === "delete" ? "delete-session" : "primary"} disabled={busy}>{labels[mode]}</button>
      </div>
    </form>
  </dialog>;
}
