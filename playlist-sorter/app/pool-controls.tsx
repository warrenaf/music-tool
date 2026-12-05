"use client";

import { useEffect, useRef, useState } from "react";
import { allPages, buildPool, emptyCriteria, librarySongs, searchResources, songKey, type Category, type Resource } from "../lib/pool";
import type { Song } from "../lib/music";

const labels = { artists: "Artist", genres: "Genre", playlists: "Playlist", albums: "Album" };
type Props = {
  token: () => string;
  busy: boolean;
  run: (stage: string, action: () => Promise<void>) => Promise<void>;
  onFind: (song: Song | undefined) => Promise<void>;
  outputs: Resource[];
  onOutputs: (playlists: Resource[]) => void;
  children: (find: () => void, canFind: boolean) => React.ReactNode;
};

export default function PoolControls({ token, busy, run, onFind, outputs, onOutputs, children }: Props) {
  const [playlists, setPlaylists] = useState<Resource[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [outputSearch, setOutputSearch] = useState("");
  const [category, setCategory] = useState<Category>("artists");
  const [term, setTerm] = useState("");
  const [catalog, setCatalog] = useState(false);
  const [criteria, setCriteria] = useState(emptyCriteria);
  const [results, setResults] = useState<Resource[]>([]);
  const [searched, setSearched] = useState(false);
  const [progress, setProgress] = useState("");
  const pool = useRef<Song[] | null>(null);
  const library = useRef<Song[] | null>(null);
  const previous = useRef<string | undefined>(undefined);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const canFind = !catalog || Object.values(criteria).some(values => values.length);

  async function readLibrary(signal: AbortSignal) {
    return library.current ??= await librarySongs(token(), signal);
  }

  function updateCategory(value: Category) {
    setCategory(value); setTerm(""); setResults([]); setSearched(false);
  }
  function changeScope(value: boolean) {
    setCatalog(value); setCriteria(emptyCriteria()); setResults([]); setSearched(false);
    pool.current = null;
  }
  function search() {
    void run("search", async () => {
      setResults([]); setSearched(false);
      const control = new AbortController();
      controller.current = control;
      setResults(await searchResources(category, term.trim(), catalog, token(), control.signal, () => readLibrary(control.signal)));
      setSearched(true);
    });
  }
  function find() {
    if (!canFind) return;
    void run("pool", async () => {
      const control = new AbortController();
      controller.current = control;
      try {
        if (!pool.current) setProgress("Finding matching songs…");
        const songs = pool.current ?? await buildPool(criteria, catalog, token(), control.signal, () => readLibrary(control.signal));
        pool.current = songs;
        const candidates = songs.length > 1 ? songs.filter(song => songKey(song) !== previous.current) : songs;
        const song = candidates[Math.floor(Math.random() * candidates.length)];
        await onFind(song);
        previous.current = song && songKey(song);
      } finally {
        control.abort();
        setProgress("");
      }
    });
  }
  return <>
    <section className="pool-setup">
    <details className="panel settings">
      <summary>Output playlists <small>{outputs.length} included</small></summary>
      <p className="help">Choose the destinations available for each song.</p>
      <button className="secondary" disabled={busy} onClick={() => void run("playlists", async () => {
        const list = await allPages<Resource>("/v1/me/library/playlists?limit=100", token());
        setPlaylists(list); setLoaded(true);
        onOutputs(outputs.filter(output => list.some(item => item.id === output.id && item.attributes.canEdit)));
      })}>{busy ? "Please wait…" : loaded ? "Refresh playlists" : "Load my playlists"}</button>
      {loaded && <label className="field">Search output playlists<input type="search" value={outputSearch} disabled={busy} onChange={e => setOutputSearch(e.target.value)} /></label>}
      <ul className="scroll-list">{playlists.filter(item => item.attributes.name.toLocaleLowerCase().includes(outputSearch.toLocaleLowerCase())).map(item =>
        <li key={item.id}><label><input type="checkbox" disabled={busy || !item.attributes.canEdit} checked={outputs.some(output => output.id === item.id)}
          onChange={e => onOutputs(e.target.checked ? [...outputs, item] : outputs.filter(output => output.id !== item.id))} />
          <span>{item.attributes.name}{!item.attributes.canEdit && <small>Read-only in Apple Music</small>}</span></label></li>)}</ul>
      {loaded && !playlists.length && <p>No saved playlists found.</p>}
      {loaded && playlists.length > 0 && !playlists.some(item => item.attributes.name.toLocaleLowerCase().includes(outputSearch.toLocaleLowerCase())) && <p>No matching playlists.</p>}
    </details>
    <details className="panel settings">
      <summary>Song criteria <small>{Object.values(criteria).flat().length} filters</small></summary>
      <label className="scope"><input type="checkbox" role="switch" checked={catalog} disabled={busy} onChange={e => changeScope(e.target.checked)} />Include songs outside my library</label>
      <p className="help">{catalog ? "Searching your regional catalog." : "Searching saved library songs."} Switching sources clears your filters.</p>
      <label className="field">Filter category<select value={category} disabled={busy} onChange={e => updateCategory(e.target.value as Category)}>
        {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <form className="criteria-search" onSubmit={e => { e.preventDefault(); search(); }}>
        <label className="field">Search {labels[category].toLowerCase()}s<input type="search" value={term} disabled={busy} onChange={e => { setTerm(e.target.value); setResults([]); setSearched(false); }} /></label>
        <button className="secondary" disabled={busy || (category !== "genres" && !term.trim())}>Search criteria</button>
      </form>
      <ul className="scroll-list">{results.map(item => <li key={item.type + item.id}>
        <button className="result" disabled={busy || criteria[category].some(value => value.id === item.id)} onClick={() => {
          setCriteria({ ...criteria, [category]: [...criteria[category], item] }); pool.current = null;
        }}>Add {item.attributes.name}{item.attributes.artistName && <small>{item.attributes.artistName}</small>}{catalog && category === "playlists" && <small>{item.type === "library-playlists" ? "Your library" : "Apple Music catalog"}</small>}</button>
      </li>)}</ul>
      {searched && !results.length && <p>No matches. Try a different search.</p>}
      {searched && category !== "genres" && <p className="help">Up to 25 matches per source. Refine your search to find a specific item.</p>}
      <div className="criteria">{(Object.keys(labels) as Category[]).map(key => criteria[key].length > 0 && <div key={key}>
        <h3>{labels[key]} criteria</h3><div className="chips">{criteria[key].map(item => <button key={item.id} className="secondary" disabled={busy} onClick={() => {
          setCriteria({ ...criteria, [key]: criteria[key].filter(value => value.id !== item.id) }); pool.current = null;
        }} aria-label={"Remove " + labels[key].toLowerCase() + " " + item.attributes.name}>{item.attributes.name} ×</button>)}</div>
      </div>)}</div>
      {Object.values(criteria).some(values => values.length) && <p className="help">Matches any item in a category and every category you select.</p>}
      {catalog && category === "genres" && <p className="help">Genre-only searches draw from Apple Music charts.</p>}
      {catalog && !Object.values(criteria).some(values => values.length) && <p>Choose at least one criterion for a catalog pool.</p>}
    </details>
    </section>
    <div className="find-song">
      <button disabled={busy || !canFind} onClick={find}>Find Song</button>
      {progress && <><p role="status">{progress}</p><button className="secondary" onClick={() => controller.current?.abort()}>Cancel song search</button></>}
    </div>
    {children(find, canFind)}
  </>;
}
