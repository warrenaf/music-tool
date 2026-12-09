import { useEffect, useRef } from "react";

type Props = {
  title: string;
  busy: boolean;
  message: string;
  onClose: () => void;
  onDelete: () => void;
};

export default function SessionDialog({title, busy, message, onClose, onDelete}: Props) {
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
    <h2 id="session-dialog-title">Delete session</h2>
    <form onSubmit={event=>{
      event.preventDefault();
      onDelete();
    }}>
      <p>Delete “{title}” from saved sessions?</p>
      <p className="notice" role="status">{message}</p>
      <div className="song-navigation">
        <button type="button" disabled={busy} autoFocus onClick={onClose}>Cancel</button>
        <button className="delete-session" disabled={busy}>Delete session</button>
      </div>
    </form>
  </dialog>;
}
