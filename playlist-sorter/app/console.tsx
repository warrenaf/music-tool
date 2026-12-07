import type { ReactNode } from "react";
import { appName } from "../lib/branding";
import { Icon } from "./instruments";

export function MusicConnection({connected, connect, ready, busy, retry}: {
  connected: boolean; connect: () => void; ready: boolean; busy: boolean; retry: boolean;
}) {
  if (connected) return <span className="connected"><i className="status-dot" data-on="true"/>Connected</span>;
  return <button className="connect" disabled={!retry && (!ready || busy)} onClick={connect}>
    <Icon name="music" size={16}/>{retry ? "Reload connection" : busy ? "Connecting…" : "Connect music"}
  </button>;
}

export function Workspace({title, canSave, onSave, onExit, onRename, connection, destination, tabs, children, status, playing}: {
  title: string; canSave: boolean; onSave: () => void; onExit: () => void; onRename?: () => void;
  connection: ReactNode; destination: ReactNode; tabs: ReactNode; children: ReactNode; status: string; playing: boolean;
}) {
  return <>
    <header className="workspace-head"><h1 title={title}>{onRename ?
      <button className="session-title" title={`${title} · Double-click to rename`} disabled={!canSave} onDoubleClick={onRename}
        onClick={event=>{if (event.detail === 0 || (event.nativeEvent instanceof PointerEvent && event.nativeEvent.pointerType === "touch")) onRename();}}>
        <span>{title}</span>
      </button> : title}</h1>
      <div className="workspace-actions">
        <div className="desktop-connection">{connection}{destination}</div>
        <button onClick={onSave} disabled={!canSave}><Icon name="save" size={16}/>Save</button>
        <button onClick={onExit} disabled={!canSave}><Icon name="exit" size={16}/>Exit</button>
      </div>
    </header>
    {tabs}
    <div className="panels">{children}</div>
    <footer data-message={!!status}>
      <span role="status"><i className="status-dot" data-on={playing}/>{status || (playing ? "Playback active" : "Playback idle")}</span>
      <span className="footer-brand">{appName}</span>
      <span className="footer-mark"><Icon name="folder" size={14}/>Sessions stored on this device</span>
    </footer>
  </>;
}
