import type { MusicPlayer, Song } from "../lib/music";
import { songKey } from "../lib/pool";
import { Decks, Icon } from "./instruments";
import SeekBar from "./seek-bar";

type Props = {
  player: MusicPlayer | null; track?: Song; active: boolean; playing: boolean; session: boolean; poolSize: number; busy: boolean;
  initialPosition: number; hasPrevious: boolean; added: boolean; adding: boolean; starred: boolean; onStar: () => void; rating?: number; queueSize: number;
  onSeek: (s: number) => void; onPrevious: () => void; onPlay: () => void; onNext: () => void;
  onAdd: () => void; onRate: (n: number) => void; onNote: () => void; onQueue: () => void; onRequest: () => void;
  fullscreen: boolean; onToggleFullscreen: () => void;
  /** The song that plays next, and why it was chosen or that it predates the latest changes. */
  upNext?: Song; upNextNote: string; onRefreshUpNext: () => void;
};

export default function PlayerPanel(p: Props) {
  const track = p.track?.attributes;
  const artwork = track?.artwork?.url.replace("{w}", "480").replace("{h}", "480");
  const idle = !p.track || p.busy;
  const state = p.playing ? "Playing" : p.track ? "Paused" : "Standby";
  const playlistLabel = p.added ? "Already in playlist" : p.adding ? "Adding…" : "Add to playlist";
  const fullscreenLabel = p.fullscreen ? "Exit fullscreen" : "Enter fullscreen";
  return <section className="panel player-panel" aria-label="Playback" data-playing={p.playing}>
    <div className="player-toolbar">
      <span className="state"><i className="status-dot" data-on={p.playing}/>{state}</span>
      <button type="button" className="fullscreen-key" aria-label={fullscreenLabel} title={fullscreenLabel} onClick={p.onToggleFullscreen}>
        <Icon name={p.fullscreen ? "exitFullscreen" : "fullscreen"}/>
      </button>
    </div>
    <Decks playing={p.playing && p.session}/>
    <div className="track-line">
      <div className="art-frame"><Icon name="music" size={23}/>
        {artwork?.startsWith("https://") && <img key={artwork} className="track-art" src={artwork} width={60} height={60} alt="" onError={e=>{e.currentTarget.hidden=true;}}/>}
      </div>
      <div className="track-copy"><span className="micro">Now playing</span><h3 title={track?.name}>{track?.name ?? (p.session ? "Pool complete" : "No track loaded")}</h3><p>{track ? [track.artistName, track.albumName].filter(Boolean).join(" · ") : <span className="artist-placeholder" aria-hidden="true"/>}</p></div>
      <div className="track-actions">
        <button className="star-track" title="Star track" aria-label="Star track" aria-pressed={p.starred} disabled={idle} onClick={p.onStar}><Icon name="star" size={17}/></button>
        <button className="add-track" title={playlistLabel} aria-label={playlistLabel}
          disabled={idle || p.added || p.adding} onClick={p.onAdd}>
          <Icon name={p.added ? "check" : p.adding ? "refresh" : "plus"} size={15}/><span>{playlistLabel}</span>
        </button>
      </div>
    </div>
    <SeekBar key={p.track ? songKey(p.track) : "empty"} player={p.player} active={p.active} initialPosition={p.initialPosition} disabled={idle} onSeek={p.onSeek}/>
    <div className="transport"><span className="pool-count">{p.poolSize} songs in pool</span>
      <div className="transport-keys">
        <button title="Previous track" aria-label="Previous track" disabled={!p.hasPrevious || p.busy} onClick={p.onPrevious}><Icon name="previous"/></button>
        <button className="play-key" title={p.playing ? "Pause" : "Play"} aria-label={p.playing ? "Pause" : "Play"} disabled={idle} onClick={p.onPlay}><Icon name={p.playing ? "pause" : "play"} size={22}/></button>
        <button title="Skip" aria-label="Skip" disabled={!p.session || p.busy} onClick={p.onNext}><Icon name="next"/></button>
      </div>
      <div className="queue-actions">
        <button className="queue-key" aria-label="Queue songs" disabled={!p.session || p.busy} onClick={p.onQueue}><Icon name="queue" size={16}/><span>Queue{p.queueSize ? ' · '+p.queueSize : ''}</span></button>
        <button className="request-key" aria-haspopup="dialog" disabled={!p.session || p.busy} onClick={p.onRequest}><Icon name="music" size={16}/>Request</button>
      </div>
    </div>
    <div className="up-next" role="group" aria-label="Up next">
      <span className="micro">Up next</span>
      <p className="up-next-track" title={p.upNext ? p.upNext.attributes.name + " – " + p.upNext.attributes.artistName : undefined}>
        {p.upNext ? <><strong>{p.upNext.attributes.name}</strong> – {p.upNext.attributes.artistName}</> :
          p.session ? "Chosen after 15 seconds of play" : "Nothing yet"}
      </p>
      <button className="quiet" aria-label="Refresh up next" title="Choose Up next again" disabled={!p.track || p.busy}
        onClick={p.onRefreshUpNext}><Icon name="refresh" size={14}/>Refresh</button>
      {p.upNextNote && <p className="up-next-note">{p.upNextNote}</p>}
    </div>
    <div className="rating-block"><div className="row"><span className="micro"><Icon name="star" size={14}/>Song rating</span>
      <button className="quiet" disabled={idle || p.rating === undefined} onClick={p.onNote}><Icon name="note" size={14}/>Rating note</button></div>
      <div className="rating" role="group" aria-label="Song rating">{Array.from({length:10},(_,i)=>i+1).map(n=>
        <button key={n} disabled={idle} aria-label={'Rate '+n+' out of 10'} aria-pressed={p.rating===n} onClick={()=>p.onRate(n)}>{n}</button>)}</div>
    </div>
  </section>;
}
