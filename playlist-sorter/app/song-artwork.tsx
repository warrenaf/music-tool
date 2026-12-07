"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "./instruments";

type Artwork = { url: string; name: string; artist?: string };

function imageUrl(url: string, size: number) {
  return url.replace("{w}", String(size)).replace("{h}", String(size));
}

function ArtworkPreview({artwork, onClose}: {artwork: Artwork; onClose: () => void}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  function close() {
    ref.current?.close();
    onClose();
  }

  return <dialog ref={ref} className="panel output-dialog artwork-dialog" aria-label={`Artwork for ${artwork.name}`}
    onCancel={event => { event.preventDefault(); close(); }} onClick={event => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
    }}>
    <div className="artwork-header">
      <div><h2>{artwork.name}</h2>{artwork.artist && <p>{artwork.artist}</p>}</div>
      <button type="button" autoFocus onClick={close} aria-label="Close artwork">Close</button>
    </div>
    {failed ? <p role="status">Artwork could not load. Close this preview and try again.</p> :
      <img className="artwork-preview" src={imageUrl(artwork.url, 1200)} width={1200} height={1200}
        alt={`Cover artwork for ${artwork.name}`} onError={() => setFailed(true)}/>}
  </dialog>;
}

export default function SongArtwork({url, name = "this song", artist}: {url?: string; name?: string; artist?: string}) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const [preview, setPreview] = useState<Artwork>();
  const available = !!url?.startsWith("https://") && failedUrl !== url;
  return <>
    <button type="button" className="art-frame" disabled={!available} aria-label={`View artwork for ${name}`}
      title={available ? "View artwork" : "No artwork available"} aria-haspopup="dialog"
      onClick={() => { if (available && url) setPreview({url, name, artist}); }}>
      <Icon name="music" size={23}/>
      {available && url && <img key={url} className="track-art" src={imageUrl(url, 480)} width={60} height={60} alt=""
        onError={() => setFailedUrl(url)}/>}
    </button>
    {preview && <ArtworkPreview artwork={preview} onClose={() => setPreview(undefined)}/>}
  </>;
}
