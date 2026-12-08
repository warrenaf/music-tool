import { useState, type CSSProperties } from "react";
import type { RecommendationSettings } from "../lib/recommendation-settings";
import type { CatalogSetup } from "../lib/sessions";
import type { Resource } from "../lib/pool";
import { Icon, PanelTitle } from "./instruments";
import { SmartToggle, smartHint } from "./smart-toggle";

type Props = {
  mode: "new" | "session";
  sources: Resource[];
  prompt: string;
  settings: RecommendationSettings;
  catalogSetup: CatalogSetup;
  busy: boolean;
  ready: boolean;
  onSources: () => void;
  onPrompt: (value: string) => void;
  onSourceMode: (catalog: boolean) => void;
  onSetting: (key: keyof RecommendationSettings, value: number) => void;
  onApply: () => void;
};

const controls = [
  {key:"artistVariability", label:"Artist Variability", hint:"At 0 the session favors familiar artists. At 1 Distillate prefers artists you haven’t heard in this session."},
  {key:"genreVariability", label:"Genre Variability", hint:"At 0 the session favors familiar genres. At 1 Distillate prefers genres you haven’t heard in this session."},
  {key:"energy", label:"Energy", hint:"0 aims for the slowest tracks. 0.5 explores the full tempo range. 1 aims for the fastest tracks."},
  {key:"outside", label:"Outside the pool", hint:"0 stays inside your sources. 1 only recommends tracks outside them."},
  {key:"replay", label:"Replay frequency", hint:"0 plays new tracks. 0.5 mixes new tracks and replays. 1 only replays starred tracks."},
] as const;

export default function ConfigurationPanel(p: Props) {
  const [tab, setTab] = useState<"settings" | "direction">("direction");
  const [showInfo, setShowInfo] = useState(false);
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
    </dl> : <><div className="recommendation-bars">
        {controls.map(({key,label,hint}) => <label className="recommendation-bar" key={key} title={hint}>
          <span>{label}</span>
          <input type="range" min="0" max="1" step="0.01" value={p.settings[key]} disabled={p.busy}
            aria-label={label} style={{"--bar-level": `${p.settings[key] * 100}%`} as CSSProperties}
            onChange={event=>p.onSetting(key,event.currentTarget.valueAsNumber)}/>
          <span className="bar-value" aria-hidden="true">{p.settings[key].toFixed(2)}</span>
        </label>)}
      </div><SmartToggle disabled={p.busy}/></> : <>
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
      <div className="config-actions">
        <button className={creating ? "primary create-key" : "primary refresh-key"} disabled={creating ? p.busy : !p.ready} onClick={p.onApply}>
          <Icon name={creating ? "plus" : "refresh"} size={16}/>{creating ? "Create new session" : "Refresh session"}
        </button>
      </div>
    </>}
  </section>;
}
