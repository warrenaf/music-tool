import { useState, type CSSProperties } from "react";
import type { RecommendationSettings } from "../lib/recommendation-settings";
import type { CatalogSetup } from "../lib/sessions";
import type { Resource } from "../lib/pool";
import type { Song } from "../lib/music";
import StapleDialog from "./staple-dialog";
import { Icon, PanelTitle } from "./instruments";
import { ModeToggles, shuffleHint, smartHint } from "./smart-toggle";

type Props = {
  mode: "new" | "session";
  sources: Resource[];
  prompt: string;
  /** The session's name; empty until the listener types one. */
  name: string;
  /** Shown while the name is empty: the name the session saves under. */
  namePlaceholder: string;
  onName: (value: string) => void;
  /** Songs the session's sound is built around. */
  staples: Song[];
  onStaples: (songs: Song[]) => void;
  onFindStaples: (query: string, signal: AbortSignal) => Promise<Song[]>;
  canSearch: boolean;
  /** Shuffle starred: play only starred songs, at random. */
  shuffle: boolean;
  starredCount: number;
  onShuffle: (on: boolean) => void;
  settings: RecommendationSettings;
  catalogSetup: CatalogSetup;
  busy: boolean;
  ready: boolean;
  /** Says which variety sliders the session's direction is overriding. */
  varietyNotes: string[];
  onSources: () => void;
  onPrompt: (value: string) => void;
  onSourceMode: (catalog: boolean) => void;
  onSetting: (key: keyof RecommendationSettings, value: number) => void;
  onApply: () => void;
};

const controls = [
  {key:"artistVariability", label:"Artist Variability", hint:"Limits how often one artist plays: no limit at 0, 3 songs in any 12 at 0.5, and no repeats while other artists remain at 1. A direction that asks for one artist overrides it."},
  {key:"genreVariability", label:"Genre Variability", hint:"Limits how often one genre plays: no limit at 0, 6 songs in any 12 at 0.5, and 3 at 1. Genres your direction asks for aren’t limited."},
  {key:"energy", label:"Energy", hint:"0 aims for the calmest songs on offer, 1 for the most intense, and 0.5 explores the whole range. The further from 0.5, the more it counts. With Smart recommendations on, Claude’s estimate of each song’s energy is used."},
  {key:"outside", label:"Outside the pool", hint:"The share of picks from beyond your sources: 0 stays inside them, 0.5 makes every other pick an outside one, and 1 only plays songs outside them."},
  {key:"replay", label:"Replay frequency", hint:"The share of picks that replay songs you starred or rated 6 or higher: 0 plays only new songs, 0.5 replays every other pick, and 1 only replays starred songs. A song isn’t replayed within 8 songs of its last play."},
] as const;

export default function ConfigurationPanel(p: Props) {
  const [tab, setTab] = useState<"settings" | "direction">("direction");
  const [showInfo, setShowInfo] = useState(false);
  const [choosingStaples, setChoosingStaples] = useState(false);
  const creating = p.mode === "new";
  return <section className="panel config-panel" aria-label="Session configuration">
    <PanelTitle icon="sliders" end={tab === "settings" && <button className="settings-info-key" aria-label="Info"
      title="About settings" aria-expanded={showInfo} onClick={()=>setShowInfo(!showInfo)}><Icon name="info" size={18}/></button>}>Session configuration</PanelTitle>
    <div className="config-tabs" aria-label="Configuration views" role="group">
      <button aria-pressed={tab === "settings"} onClick={()=>setTab("settings")}>Settings</button>
      <button aria-pressed={tab === "direction"} onClick={()=>{setTab("direction"); setShowInfo(false);}}>Direction</button>
    </div>
    {tab === "settings" ? showInfo ? <dl className="settings-info">
      {controls.map(({key,label,hint}) => <div key={key}><dt>{label}</dt><dd>{hint}</dd></div>)}
      <div><dt>Smart recommendations</dt><dd>{smartHint}</dd></div>
      <div><dt>Shuffle starred</dt><dd>{shuffleHint}</dd></div>
    </dl> : <><div className="recommendation-bars" data-locked={p.shuffle}
      title={p.shuffle ? "Locked while Shuffle starred is on" : undefined}>
        {controls.map(({key,label,hint}) => <label className="recommendation-bar" key={key} title={hint}>
          <span>{label}</span>
          <input type="range" min="0" max="1" step="0.01" value={p.settings[key]} disabled={p.busy || p.shuffle}
            aria-label={label} style={{"--bar-level": `${p.settings[key] * 100}%`} as CSSProperties}
            onChange={event=>p.onSetting(key,event.currentTarget.valueAsNumber)}/>
          <span className="bar-value" aria-hidden="true">{p.settings[key].toFixed(2)}</span>
        </label>)}
      </div>
      {!!p.varietyNotes.length && !p.shuffle && <ul className="variety-notes" aria-label="Direction overrides">{p.varietyNotes.map(note => <li key={note}>{note}</li>)}</ul>}
      <ModeToggles disabled={p.busy} shuffle={p.shuffle} starredCount={p.starredCount} onShuffle={p.onShuffle}/></> : <>
      <div className="config-fields">
        <div className="field-group"><span className="micro">Session source</span>
          <div className="source-modes" role="group" aria-label="Session source">
            <button type="button" aria-pressed={!p.catalogSetup.enabled} disabled={p.busy} onClick={()=>p.onSourceMode(false)}>My pool</button>
            <button type="button" aria-pressed={p.catalogSetup.enabled} disabled={p.busy} onClick={()=>p.onSourceMode(true)}>No source</button>
          </div>
          {!p.catalogSetup.enabled && <button className="source-select" disabled={p.busy} onClick={p.onSources}>
            <Icon name="layers"/><span>{p.sources.length ? p.sources.map(s=>s.attributes.name).join(", ") : "Select music sources"}</span><Icon name="chevron" size={15}/>
          </button>}
        </div>
        <div className="config-pair">
          <label className="field-group"><span className="micro">Session name</span>
            <input type="text" aria-label="Session name" maxLength={80} value={p.name} placeholder={p.namePlaceholder}
              onChange={e=>p.onName(e.target.value)}/>
          </label>
          <div className="field-group"><span className="micro">Staple songs</span>
            <button type="button" className="staple-select" aria-haspopup="dialog" aria-label="Choose staple songs"
              onClick={()=>setChoosingStaples(true)}>
              <Icon name="star"/><span>{p.staples.length ? p.staples.map(song=>song.attributes.name).join(", ") : "Choose songs"}</span>
              <Icon name="chevron" size={15}/>
            </button>
          </div>
        </div>
        <label className="field-group direction-field"><span className="micro">Listening direction</span>
          <textarea aria-label="What do you want to hear?" placeholder={p.catalogSetup.enabled
            ? "Try warm jazz piano for a late night" : "Describe the sound you’re looking for…"}
            maxLength={1000} value={p.prompt} disabled={p.busy} onChange={e=>p.onPrompt(e.target.value)}/>
        </label>
      </div>
      <div className="config-actions">
        <button className={creating ? "primary create-key" : "primary refresh-key"} disabled={creating ? p.busy : !p.ready} onClick={p.onApply}>
          <Icon name={creating ? "plus" : "refresh"} size={16}/>{creating ? "Create new session" : "Refresh session"}
        </button>
      </div>
    </>}
    {choosingStaples && <StapleDialog staples={p.staples} connected={p.canSearch} onStaples={p.onStaples}
      onFind={p.onFindStaples} onClose={()=>setChoosingStaples(false)}/>}
  </section>;
}
