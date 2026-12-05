import { useEffect, useRef, type RefObject } from "react";
import { audioFrame, bandCount, playbackMotion, waveformPoints, type AudioFrame, type AudioVisualizationSource } from "../lib/audio-visualization";

function directions(count: number) {
  return Array.from({length:count}, (_, index) => {
    const angle = 2 * Math.PI * index / count - Math.PI / 2;
    return [Math.cos(angle), Math.sin(angle)] as const;
  });
}

const barDirections = directions(bandCount);
const waveDirections = directions(waveformPoints);
const waveWindow = waveDirections.map((_, index) => Math.sin(Math.PI * index / (waveformPoints - 1)));
const point = (x: number, y: number, radius: number) => `${(120 + x * radius).toFixed(1)},${(120 + y * radius).toFixed(1)}`;

function paint(discs: SVGGElement[], frame: AudioFrame, strength: number) {
  const level = frame.level * strength;
  const bars = barDirections.map(([x, y], index) =>
    `M${point(x,y,96)}L${point(x,y,98 + frame.bands[index] * 14 * strength)}`).join("");
  const wave = waveDirections.map(([x,y], index) => {
    const offset = frame.waveform[index] * waveWindow[index] * 10 * strength;
    return point(x,y,73 + offset);
  }).join("L");

  for (const disc of discs) {
    disc.setAttribute("opacity", (strength * 0.9).toFixed(3));
    disc.style.setProperty("--ring-expansion", String(1 + 0.075 * level));
    disc.style.setProperty("--ring-light", String(0.16 + level * 0.7));
    disc.children[0].setAttribute("d", bars);
    disc.children[1].setAttribute("d", `M${wave}Z`);
  }
}

export function useDiscVisualization(display: RefObject<HTMLDivElement | null>, playing: boolean, source?: AudioVisualizationSource, bpm?: number, clock?: {readonly currentPlaybackTime:number} | null) {
  const animation = useRef<{phase:number; strength:number; frame:AudioFrame} | null>(null);

  useEffect(() => {
    const element = display.current;
    if (!element) return;
    const discs = Array.from(element.querySelectorAll<SVGGElement>(".disc-signal"));
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const state = animation.current ??= {phase:0, strength:0, frame:audioFrame()};
    let visible = false;
    let request = 0;
    let last = 0;

    function schedule() {
      cancelAnimationFrame(request);
      last = 0;
      const enabled = visible && !document.hidden && !motion.matches;
      if (!enabled) {
        state.strength = 0;
        for (const disc of discs) disc.setAttribute("opacity", "0");
      }
      if (enabled && (playing || state.strength > 0)) request = requestAnimationFrame(tick);
    }

    function tick(now: number) {
      if (!last || now - last >= 1000 / 30) {
        const delta = last ? Math.min((now - last) / 1000, 0.1) : 1 / 30;
        last = now;
        state.strength = playing ? Math.min(1, state.strength + delta / 0.42) : Math.max(0, state.strength - delta / 0.42);
        if (playing) {
          state.phase += delta;
          if (source) source.sample(state.frame);
          else {
            const position = clock?.currentPlaybackTime;
            const seconds = bpm && typeof position === "number" && Number.isFinite(position) && position >= 0 ? position : state.phase;
            playbackMotion(seconds, state.frame, bpm);
          }
        }
        const eased = state.strength ** 2 * (3 - 2 * state.strength);
        paint(discs, state.frame, eased);
      }
      if (playing || state.strength > 0) request = requestAnimationFrame(tick);
    }

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      schedule();
    });
    observer.observe(element);
    motion.addEventListener("change", schedule);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      cancelAnimationFrame(request);
      observer.disconnect();
      motion.removeEventListener("change", schedule);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [display, playing, source, bpm, clock]);
}

export function DiscSignal() {
  return <g className="disc-signal" opacity="0">
    <path className="disc-spectrum"/>
    <path className="disc-wave"/>
    <g className="disc-pulse">
      <circle cx="120" cy="120" r="53"/>
      <circle cx="120" cy="120" r="87"/>
    </g>
  </g>;
}
