import { useId, useState, type ReactNode } from "react";
import { appName } from "../lib/branding";
import { Icon } from "./instruments";

export function FlowPage({title, onBack, busy, status, wide, children}: {
  title: string;
  onBack?: () => void;
  busy?: boolean;
  status?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  const heading = useId();
  return <section className={wide ? "flow-page flow-page-wide" : "flow-page"} aria-labelledby={heading}>
    <header className="flow-header">
      {onBack && <button className="quiet flow-back" disabled={busy} onClick={onBack}><Icon name="back" size={16}/>Back to menu</button>}
      <h1 id={heading}>{title}</h1>
    </header>
    <div className="flow-content">{children}</div>
    <footer>
      {status && <span role="status">{status}</span>}
      <span className="footer-brand">{appName}</span>
    </footer>
  </section>;
}

export function MainMenu({onNew, onLoad, onGuide, onConnection, status}: {
  status?: string;
  onNew: () => void;
  onLoad: () => void;
  onGuide: () => void;
  onConnection: () => void;
}) {
  return <FlowPage title="Main menu" status={status}>
    <nav className="main-menu-grid" aria-label="Main menu">
      <button className="primary menu-session" onClick={onNew}><Icon name="plus"/>New Session</button>
      <button className="primary menu-session" onClick={onLoad}><Icon name="folder"/>Load Session</button>
      <button className="menu-secondary" onClick={onGuide}><Icon name="info"/>How to Use</button>
      <button className="menu-secondary" onClick={onConnection}><Icon name="music"/>Change Music Connection</button>
    </nav>
  </FlowPage>;
}

type Topic = {title: string; summary: string; steps: {title: string; text: string}[]};

// Each topic is a short tutorial. Keep the text in step with the controls it names.
export const guideTopics: Topic[] = [
  {title:"Getting started", summary:"Connect Apple Music and start your first session.", steps:[
    {title:"Connect Apple Music", text:"Choose Change Music Connection on the main menu and sign in with Apple Music. Playing full songs needs an Apple Music subscription."},
    {title:"Start a session", text:"Choose New Session. Pick where songs come from, describe what you want to hear, then choose Create new session. The first song starts playing right away."},
    {title:"Find your way around", text:"A session has three panels: Player, Configuration and Management. On a phone, switch between them with the tabs. On a larger screen they sit side by side."},
  ]},
  {title:"Writing a direction", summary:"How to describe what you want to hear.", steps:[
    {title:"Say what you want", text:"The Listening direction box in Configuration → Direction is where you describe the music. Name genres, artists, eras, moods or a scene, in up to 1,000 characters."},
    {title:"Describe the feel", text:"Specific directions work best: “warm jazz piano for a late night”, “upbeat 2000s pop-punk for a run”, or “bittersweet songs from a slice-of-life anime”. With Smart recommendations on, you can describe moods, scenes and things to avoid."},
    {title:"Change course", text:"To change direction mid-session, edit the text and choose Refresh session. Your history, ratings and requests stay with the session."},
  ]},
  {title:"Recommendation models", summary:"The on-device engine and Smart recommendations.", steps:[
    {title:"The on-device engine", text:"Distillate always has an engine running on your device. It works offline and has no limits. It matches your direction against song titles, artists, albums, genres and years, and learns from your ratings and skips."},
    {title:"Smart recommendations", text:"Smart recommendations use Claude to understand descriptive directions and judge which songs fit. Claude also writes rules for the session, and the on-device engine keeps following them, even offline. Turn it on or off in Configuration → Settings. It’s on by default."},
    {title:"Daily smart picks", text:"Everyone gets a number of free smart picks each day, and Settings shows how many are left. A session uses at most one per song. Ratings, notes and setting changes never use one, and each new Smart search in Queue uses one. When they run out, picks continue on your device and Smart search becomes regular search until the next day."},
  ]},
  {title:"Session configuration", summary:"Choose where songs come from and what to build around.", steps:[
    {title:"My pool", text:"In Configuration → Direction, My pool plays from sources you choose. Choose Select music sources to search your library or the Apple Music catalog for playlists, artists, albums and songs."},
    {title:"No source", text:"No source skips the pool. Distillate finds songs in the Apple Music catalog from your description alone."},
    {title:"Staple songs", text:"Choose Staple songs in Configuration → Direction and pick up to 5 songs that capture the sound you want. Picks lean toward songs like them, outside searches start from their artists, and Smart recommendations read them with your direction. They can play during the session too. Changes apply from the next pick, without a refresh."},
    {title:"Refresh session", text:"After changing sources or the description, choose Refresh session to rebuild the pool. Changes in Settings and Staple songs don’t need a refresh."},
  ]},
  {title:"Session settings", summary:"Tune variety, energy and replays.", steps:[
    {title:"Variety", text:"In Configuration → Settings, Artist Variability limits how often one artist plays: no limit at 0, 3 songs in any 12 at 0.5, and no repeats while other artists remain at 1. Genre Variability works the same way, more loosely."},
    {title:"Your direction comes first", text:"When your direction asks for one artist, repeats or a genre, it overrides the matching limit, and Settings says so. Smart recommendations and ratings only choose among songs inside the limits, so they never override a setting."},
    {title:"Energy", text:"Energy sets how calm or intense songs are. 0 aims for the calmest songs on offer, 1 for the most intense, and 0.5 explores the whole range. With Smart recommendations on, Claude judges each song’s energy."},
    {title:"Outside the pool and replays", text:"Outside the pool sets the share of picks from beyond your sources, and Replay frequency the share that replays songs you starred or rated highly. At 0.5, every other pick is one of them. Replays wait at least 8 songs."},
    {title:"Shuffle starred", text:"Turn on Shuffle starred, next to Smart recommendations in Configuration → Settings, to play only the songs you’ve starred, shuffled. Each one plays once before any repeats. It uses no smart picks, and the sliders and Smart recommendations are locked while it’s on. You can start a session with only Shuffle starred on, without sources or a direction, and turn it off at any time to go back to recommendations."},
    {title:"When changes apply", text:"Changes apply from the next pick. The song already chosen as Up next stays until you open Queue and choose Refresh. The info button in Settings explains each setting."},
  ]},
  {title:"Playing and rating", summary:"Skips, ratings, notes and stars.", steps:[
    {title:"Play and skip", text:"Use Play, Skip and Previous in Player. Skipping early tells Distillate you didn’t want that song. Letting it finish, or skipping in its last 30 seconds, counts as listening to it."},
    {title:"Rate songs", text:"Rate the playing song from 1 to 10. High ratings bring more like it and low ratings steer away. Choose Rating note to say why, such as “too slow” or “love the vocals”."},
    {title:"Star favorites", text:"Star songs you love. Stars count toward recommendations, and Replay frequency can bring starred songs back later."},
  ]},
  {title:"Queue and requests", summary:"See what’s next, add songs and make requests.", steps:[
    {title:"Up next", text:"Choose Queue in Player to see what plays next. The automatic pick is chosen after 15 seconds of the current song, so it’s ready in time. A dot on Queue means it was chosen before your latest changes."},
    {title:"Add your own songs", text:"Search in Queue to add songs. Each song you add goes to the top of the queue and plays next. Choose Remove to take one out."},
    {title:"Smart search", text:"In Queue, switch to Smart search and describe a song, such as “the intro to Tokyo Ghoul season 2” or “the song from the pool scene in Stranger Things”. Claude lists the songs that fit best, with why, and you choose which to add. Each new search uses one smart pick; repeating one is free."},
    {title:"Change the order", text:"Hold any song in Up next for a moment, then drag it up or down. Songs play in the order shown, including your request and the song chosen for you. With a keyboard, use the arrow keys on a song’s handle."},
    {title:"Request a song", text:"Choose Request and describe what you want next, such as “something with piano”. Distillate finds it right away and plays it next."},
    {title:"Refresh", text:"Refresh in Queue picks a different automatic song, or another match for your request. It also applies your latest ratings and settings."},
  ]},
  {title:"Adding to playlists", summary:"Keep songs in an Apple Music playlist.", steps:[
    {title:"Choose a destination", text:"Choose a destination playlist with the playlist button at the top of the session, or in Management on a phone."},
    {title:"Add songs", text:"Choose Add to playlist in Player to add the playing song. It shows when the song is already in the playlist."},
  ]},
  {title:"Saving sessions", summary:"Name, load and delete sessions.", steps:[
    {title:"Saved automatically", text:"Every session saves itself as you go: its history, ratings, queue, settings, smart rules and where you were in the song. There’s no Save button, and Exit returns to the main menu without losing anything."},
    {title:"Name a session", text:"Type a name in Session name, in Configuration → Direction, when you create a session or at any time during it. Until you name it, a session is named after its direction."},
    {title:"Load and delete", text:"Load Session on the main menu lists your sessions, most recent first, with a search box. Press and hold, or right-click, a session to delete it. Sessions are saved on this device."},
  ]},
  {title:"iPhone and offline", summary:"Background playback and downloaded music.", steps:[
    {title:"Locked phone", text:"On iPhone, music keeps playing when you lock the phone or leave the app. Distillate lines up about an hour of picks ahead. When you come back, it catches up and shows how many songs played."},
    {title:"Offline", text:"Without internet, the iPhone app picks from songs and playlists downloaded to your phone. Catalog search and adding to playlists wait for a connection."},
  ]},
];

export function SessionGuide({onBack}: {onBack: () => void}) {
  const [topic, setTopic] = useState<number>();
  const [step, setStep] = useState(0);
  const open = (index?: number) => { setTopic(index); setStep(0); };
  if (topic === undefined) return <FlowPage title="How to Use" onBack={onBack}>
    <ul className="guide-topics" aria-label="Guide topics">{guideTopics.map((item, index) => <li key={item.title}>
      <button className="panel guide-topic" onClick={() => open(index)}>
        <strong>{item.title}</strong><span>{item.summary}</span>
      </button>
    </li>)}</ul>
  </FlowPage>;
  const {title, steps} = guideTopics[topic];
  const last = step === steps.length - 1;
  return <FlowPage title="How to Use" onBack={onBack}>
    <article className="panel guide-card" aria-labelledby="guide-step">
      <div className="guide-meta"><span className="micro">{title}</span><span className="micro">Step {step + 1} of {steps.length}</span></div>
      <div aria-live="polite"><h2 id="guide-step">{steps[step].title}</h2><p>{steps[step].text}</p></div>
      <div className="guide-actions">
        <button className="secondary" onClick={step === 0 ? () => open() : () => setStep(step - 1)}>{step === 0 ? "All topics" : "Previous"}</button>
        <button className="primary" onClick={last ? () => open() : () => setStep(step + 1)}>{last ? "Done" : "Next"}</button>
      </div>
    </article>
  </FlowPage>;
}
