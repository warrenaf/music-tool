import { useState, type CSSProperties } from "react";
import type { RecommendationSettings } from "../lib/recommendation-settings";
import type { CatalogSetup, SavedSession } from "../lib/sessions";
import type { Resource } from "../lib/pool";
import { Icon, PanelTitle } from "./instruments";

type Props = {
  saved?: SavedSession[]; sources: Resource[]; prompt: string; settings: RecommendationSettings;
  catalogSetup: CatalogSetup;
  busy: boolean; ready: boolean; active: boolean; connected: boolean;
  onBack: () => void; onRestore: (id: string) => void; onSources: () => void; onPrompt: (v: string) => void;
  onDelete: (item: SavedSession) => void;
  onSourceMode: (catalog: boolean) => void;
  onSetting: (key: keyof RecommendationSettings, value: number) => void; onRefresh: () => void; onNew: () => void; onLoad: () => void;
};

const controls = [
  {key:"variability", label:"Variability", hint:"Increase to explore more vibes and allow a wider spread around the selected energy."},
  {key:"energy", label:"Energy", hint:"Move from slower to faster tracks using tempo cues in song metadata."},
  {key:"outside", label:"Outside the pool", hint:"0 stays inside your sources. 1 only recommends tracks outside them."},
  {key:"replay", label:"Replay frequency", hint:"0 plays new tracks. 0.5 mixes new tracks and replays. 1 only replays starred tracks."},
] as const;

export default function ConfigurationPanel(p: Props) {
  const [tab, setTab] = useState<"settings" | "setup">("setup");
  return <section className="panel config-panel" aria-label="Session configuration">
    <PanelTitle icon={p.saved ? "folder" : "sliders"}>{p.saved ? "Saved sessions" : "Session configuration"}</PanelTitle>
    {p.saved ? <div className="saved-content"><button className="quiet" onClick={p.onBack} disabled={p.busy}><Icon name="back" size={15}/>Back to configuration</button>
      {p.saved.length ? <ul className="saved-grid" aria-label="Saved sessions">{p.saved.map(item=><li key={item.id}>
        <button className="saved-session" disabled={p.busy || !p.connected} onClick={()=>p.onRestore(item.id)}>
          <Icon name="folder"/><strong>{item.title}</strong><small>{new Date(item.savedAt).toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"})}</small>
        </button>
        <button className="quiet delete-session" aria-label={`Delete session ${item.title}`} disabled={p.busy} onClick={()=>p.onDelete(item)}>Delete</button>
      </li>)}</ul> : <p className="empty-list">No saved sessions yet.</p>}
      {!p.connected && !!p.saved.length && <p className="help">Connect Apple Music to resume a session.</p>}
    </div> : <>
      <div className="config-tabs" aria-label="Configuration views" role="group">
        <button aria-pressed={tab === "settings"} onClick={()=>setTab("settings")}>Session settings</button>
        <button aria-pressed={tab === "setup"} onClick={()=>setTab("setup")}>Session setup</button>
      </div>
      {tab === "settings" ? <div className="recommendation-bars">
        {controls.map(({key,label,hint}) => <label className="recommendation-bar" key={key} title={hint}>
          <span>{label}</span>
          <input type="range" min="0" max="1" step="0.01" value={p.settings[key]} disabled={p.busy}
            aria-label={label} style={{"--bar-level": `${p.settings[key] * 100}%`} as CSSProperties}
            onChange={event=>p.onSetting(key,event.currentTarget.valueAsNumber)}/>
          <span className="bar-value" aria-hidden="true">{p.settings[key].toFixed(2)}</span>
        </label>)}
      </div> : <>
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
        <label className="field-group direction-field"><span className="micro">Listening direction</span>
          <textarea aria-label="What do you want to hear?" placeholder={p.catalogSetup.enabled
            ? "Try warm jazz piano for a late night" : "Describe the sound you’re looking for…"}
            maxLength={1000} value={p.prompt} disabled={p.busy} onChange={e=>p.onPrompt(e.target.value)}/>
        </label>
      </div>
      <div className="config-actions"><button className="primary create-key" disabled={!p.ready} onClick={p.onNew}><Icon name="plus" size={16}/>Create new session</button>
        <button disabled={!p.active || !p.ready} onClick={p.onRefresh}><Icon name="refresh" size={15}/>Refresh session</button>
        <button disabled={p.busy} onClick={p.onLoad}><Icon name="folder" size={15}/>Load session</button>
      </div>
      </>}
    </>}
  </section>;
}
