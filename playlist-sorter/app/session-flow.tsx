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

const guide = [
  {
    title: "Choose a direction",
    text: "In New Session, pick music sources from your library or the catalog. Choose No source to start with a description alone. Write what you want to hear, then create your session."
  },
  {
    title: "Shape the next song",
    text: "Play, skip, queue, request, rate, or star songs in Player. Changes in Settings apply to the next recommendation. In Direction, use Refresh session to apply a new pool or description."
  },
  {
    title: "Keep what you like",
    text: "Choose a destination playlist in Management or the desktop header. Add songs from Player. Use Save to keep your listening session and Load Session to open it later."
  }
];

export function SessionGuide({onBack}: {onBack: () => void}) {
  const [step, setStep] = useState(0);
  const {title, text} = guide[step];
  const last = step === guide.length - 1;
  return <FlowPage title="How to Use" onBack={onBack}>
    <article className="panel guide-card" aria-live="polite">
      <h2>{title}</h2>
      <p>{text}</p>
      <div className="guide-actions">
        <button className="secondary" disabled={step === 0} onClick={()=>setStep(step - 1)}>Previous</button>
        <button className="primary" onClick={last ? onBack : ()=>setStep(step + 1)}>{last ? "Done" : "Next"}</button>
      </div>
    </article>
  </FlowPage>;
}
