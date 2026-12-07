"use client";

import { useEffect, useState } from "react";
import type { MusicPlayer } from "../lib/music";

function clock(seconds: number) {
  const whole = Math.floor(seconds);
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}

export default function SeekBar({player, active, initialPosition, disabled, onSeek}: {
  player: MusicPlayer | null;
  active: boolean;
  initialPosition: number;
  disabled: boolean;
  onSeek: (seconds: number) => void;
}) {
  const [timing, setTiming] = useState({time: 0, duration: 0});
  const [scrub, setScrub] = useState<number>();

  useEffect(() => {
    if (!active || !player) return;
    const kit = player;
    function update() {
      const {currentPlaybackTime, currentPlaybackDuration} = kit;
      const duration = Number.isFinite(currentPlaybackDuration) ? Math.max(0, currentPlaybackDuration) : 0;
      const time = Number.isFinite(currentPlaybackTime) ? Math.max(0, Math.min(currentPlaybackTime, duration)) : 0;
      setTiming({time, duration});
    }
    update();
    const interval = window.setInterval(update, 250);
    return () => window.clearInterval(interval);
  }, [active, player]);

  const duration = active ? timing.duration : 0;
  const position = duration ? Math.min(scrub ?? timing.time, duration) : initialPosition;
  return <div className="seek-bar">
    <input type="range" aria-label="Playback position" aria-valuetext={clock(position) + " of " + clock(duration)}
      min={0} max={duration || 1} step="any" value={duration ? position : 0} disabled={disabled || !duration}
      onPointerDown={event => {
        event.currentTarget.setPointerCapture(event.pointerId);
        setScrub(position);
      }}
      onChange={event => {
        const value = event.currentTarget.valueAsNumber;
        if (scrub !== undefined) setScrub(value);
        else onSeek(value);
      }}
      onPointerUp={event => {
        if (scrub !== undefined) {
          const value = event.currentTarget.valueAsNumber;
          setTiming(previous => ({...previous, time:value}));
          setScrub(undefined);
          onSeek(value);
        }
      }}
      onPointerCancel={() => setScrub(undefined)} />
    <div className="seek-times" aria-hidden="true"><span>{clock(position)}</span><span>{duration ? clock(duration) : "–:––"}</span></div>
  </div>;
}
