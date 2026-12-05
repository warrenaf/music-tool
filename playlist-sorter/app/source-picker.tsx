import { useEffect, useRef } from "react";
import type { Resource, SourceCategory } from "../lib/pool";
import { Icon } from "./instruments";

const labels = {playlists:"Playlists", artists:"Artists", albums:"Albums", songs:"Songs"};
const types = Object.keys(labels) as SourceCategory[];
const key = (item: Resource) => item.type + "/" + item.id;

type Props = {
  sources: Resource[]; scope: string; categories: SourceCategory[]; term: string; results: Resource[];
  busy: boolean; connected: boolean; message: string;
  onScope: (value: string) => void; onCategories: (value: SourceCategory[]) => void;
  onTerm: (value: string) => void; onSources: (value: Resource[]) => void; onSearch: () => void; onClose: () => void;
};

export default function SourcePicker(p: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  function remove(item: Resource) { p.onSources(p.sources.filter(source => key(source) !== key(item))); }
  return <dialog ref={ref} className="panel output-dialog" aria-labelledby="pool-title" onCancel={e=>{e.preventDefault(); if (!p.busy) p.onClose();}}>
    <h2 id="pool-title">Song pool</h2>
    <label className="field">Search in<select value={p.scope} disabled={p.busy} onChange={e=>p.onScope(e.target.value)}>
      <option value="library">My library</option><option value="catalog">Apple Music catalog</option></select></label>
    <fieldset><legend>Source types</legend><div className="source-types">{types.map(type=><label key={type}>
      <input type="checkbox" checked={p.categories.includes(type)} disabled={p.busy}
        onChange={e=>p.onCategories(e.target.checked ? [...p.categories,type] : p.categories.filter(x=>x!==type))}/>{labels[type]}
    </label>)}</div></fieldset>
    <form className="criteria-search" onSubmit={e=>{e.preventDefault(); p.onSearch();}}>
      <label className="field">Source name<input type="search" value={p.term} placeholder="Search by name" disabled={p.busy} onChange={e=>p.onTerm(e.target.value)}/></label>
      <button disabled={p.busy || !p.connected || !p.categories.length || !p.term.trim()}>Search</button>
    </form>
    <p className="notice" role="status">{p.message || (!p.connected && "Connect Apple Music to search for sources.")}</p>
    <ul className="scroll-list" aria-label="Source search results">{p.results.map(item=><li key={key(item)}><label>
      <input type="checkbox" disabled={p.busy} checked={p.sources.some(x=>key(x)===key(item))} onChange={e=>e.target.checked ? p.onSources([...p.sources,item]) : remove(item)}/>
      <span>{item.attributes.name}<small>{[labels[item.type.replace(/^library-/,"") as SourceCategory],item.attributes.artistName,item.type.startsWith("library-") ? "My library" : "Catalog"].filter(Boolean).join(" · ")}</small></span>
    </label></li>)}</ul>
    {!!p.sources.length && <><h3>Selected sources</h3><div className="chips">{p.sources.map(item=><button key={key(item)} disabled={p.busy} aria-label={"Remove "+item.attributes.name} onClick={()=>remove(item)}>{item.attributes.name} ×</button>)}</div></>}
    <button className="primary output-actions" disabled={p.busy} onClick={p.onClose}><Icon name="check" size={16}/>Done</button>
  </dialog>;
}
