import { useRef, type ReactNode } from "react";
import type { AudioVisualizationSource } from "../lib/audio-visualization";
import { DiscSignal, useDiscVisualization } from "./disc-visualizer";

const paths = {
  player: "M2 10v4m4-8v12m4-15v18m4-16v14m4-11v8m4-6v4",
  sliders: "M3 7h7m4 0h7M3 17h11m4 0h3M10 4v6m6 4v6",
  info: "M12 7v1m0 3v5m9-4a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
  exit: "M10 4H4v16h6m4-12 4 4-4 4m-5-4h9",
  save: "M4 4h13l3 3v13H4z M8 4v6h8V4 M8 20v-6h8v6",
  music: "M9 17V6l11-2v11M9 9l11-2 M9 17a3 2.5 0 1 1-3-2.5h3 M20 15a3 2.5 0 1 1-3-2.5h3",
  layers: "m3 8 9-5 9 5-9 5z M3 12l9 5 9-5 M3 16l9 5 9-5",
  previous: "M6 5v14 M18 5l-10 7 10 7z", next: "M18 5v14 M6 5l10 7-10 7z",
  play: "m8 5 11 7-11 7z", pause: "M7 5h3v14H7z M14 5h3v14h-3z",
  plus: "M12 5v14M5 12h14", grip: "M5 9h14M5 15h14", check: "m4 12 5 5L20 6",
  queue: "M3 6h17M3 11h12M3 16h8m6-2 5 3-5 3z",
  folder: "M3 6h7l2 3h9v11H3z", refresh: "M20 10a8 8 0 1 0-.8 7M20 4v6h-6",
  chevron: "m9 5 7 7-7 7", back: "m15 5-7 7 7 7", note: "M4 4h16v12H9l-5 4z M8 8h8m-8 4h5",
  playlist: "M3 5h17M3 10h12M3 15h7m8 4V12l4-1m-4 8a2.5 2 0 1 1-2.5-2H18",
  outside: "M4 6h3c5 0 5 12 10 12h3m-4-4 4 4-4 4 M4 18h3c2 0 3-2 4-4m2-5c1-2 2-3 4-3h3m-4-4 4 4-4 4",
  power: "M12 3v8 M7 5.5a8 8 0 1 0 10 0", star: "m12 3 2.8 5.8 6.4.9-4.6 4.5 1.1 6.4-5.7-3-5.7 3 1.1-6.4L2.8 9.7l6.4-.9z",
  edit: "m4 16 11-11 4 4L8 20H4z M13 7l4 4",
  fullscreen: "M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5",
  exitFullscreen: "M4 9h5V4m11 5h-5V4M9 20v-5H4m11 5v-5h5",
};
export function Icon({name, size = 18}: {name: keyof typeof paths; size?: number}) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill={name === "play" || name === "pause" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

export function PanelTitle({icon, children, end}: {icon: keyof typeof paths; children: ReactNode; end?: ReactNode}) {
  return <div className="panel-title"><Icon name={icon}/><h2>{children}</h2>{end}</div>;
}

function Disc({id}: {id: string}) {
  const tint = "var(--disc-light)";
  return <div className="deck">
    <svg className="disc" viewBox="0 0 240 240" aria-hidden="true">
      <defs>
        <linearGradient id={'rim'+id} x2=".95" y2=".7" gradientUnits="objectBoundingBox">
          <stop stopColor={tint}/><stop offset=".27" stopColor="#264159"/><stop offset=".52" stopColor="#91b8d8"/><stop offset=".78" stopColor={tint}/><stop offset="1" stopColor="#2e5876"/>
        </linearGradient>
        <linearGradient id={'face'+id} x1="0" y1="1" x2="1" y2="0"><stop stopColor="#0b192a"/><stop offset=".33" stopColor="#183653"/><stop offset=".5" stopColor="#0d1c2e"/><stop offset=".77" stopColor="#164866"/><stop offset="1" stopColor="#102338"/></linearGradient>
        <radialGradient id={'hub'+id} cx=".3" cy=".25" r="1"><stop stopColor="#377292"/><stop offset="1" stopColor="#102c42"/></radialGradient>
      </defs>
      <circle cx="120" cy="120" r="115" fill="none" stroke={tint} strokeOpacity=".28" strokeDasharray="2 5"/>
      <circle cx="120" cy="120" r="110" fill="#101c2b" stroke={'url(#rim'+id+')'} strokeWidth="1.8"/>
      <circle cx="120" cy="120" r="105.5" fill={'url(#face'+id+')'} stroke={tint} strokeOpacity=".7"/>
      <g className="disc-motion">
        <path d="M78 24a104 104 0 0 1 63-6l-12 63a40 40 0 0 0-24 2z M162 216a104 104 0 0 1-59 7l10-64a40 40 0 0 0 23-2z" fill={tint} opacity=".065"/>
        {Array.from({length:16}, (_, i) => <circle key={i} cx="120" cy="120" r={40+i*4} fill="none" stroke={i%4===0 ? tint : "#a5c6df"} strokeOpacity={i%4===0 ? ".44" : ".19"} strokeWidth={i%4===0 ? ".9" : ".7"}/>)}
        <circle cx="120" cy="120" r="107.8" fill="none" stroke={tint} strokeWidth="2" strokeDasharray="130 220 60 270" transform="rotate(200 120 120)"/>
        <circle cx="120" cy="120" r="85" fill="none" stroke={tint} strokeWidth="1.2" strokeOpacity=".7" strokeDasharray="31 503" transform="rotate(-67 120 120)"/>
      </g>
      <DiscSignal/>
      <circle cx="120" cy="120" r="35" fill={'url(#hub'+id+')'} stroke={tint} strokeOpacity=".65"/>
      <circle cx="120" cy="120" r="31" fill="none" stroke={tint} strokeOpacity=".2"/>
      <circle cx="120" cy="120" r="5" fill="none" stroke={tint} strokeOpacity=".8"/>
    </svg>
  </div>;
}

export function Decks({playing, source}: {playing: boolean; source?: AudioVisualizationSource}) {
  const display = useRef<HTMLDivElement>(null);
  useDiscVisualization(display, playing, source);
  return <div ref={display} className="deck-display" aria-hidden="true">
    <Disc id="left"/>
    <div className="bridge" aria-hidden="true"><i/><i/><i/><i/><i/><i/><i/></div>
    <Disc id="right"/>
  </div>;
}
