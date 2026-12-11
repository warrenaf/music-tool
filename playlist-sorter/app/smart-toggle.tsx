import { useEffect, useSyncExternalStore } from "react";
import { onSmartStatus, refreshSmartStatus, setSmartEnabled, smartStatus, type SmartStatus } from "../lib/smart";

const serverStatus: SmartStatus = {enabled: true, state: "ready"};
export const useSmartStatus = () => useSyncExternalStore(onSmartStatus, smartStatus, () => serverStatus);

export const smartHint = "Uses Claude to understand descriptive directions, such as a mood or a scene, and to judge which songs fit. "
  + "Everyone gets a free number of smart picks each day. After that, or when it’s off or offline, recommendations run on your device as usual.";

function detail(status: SmartStatus) {
  if (!status.enabled) return "Off. Recommendations run on your device.";
  if (status.state === "unavailable") return "Not available here. Recommendations run on your device.";
  if (status.state === "used-up") return "Today’s smart picks are used up. Recommendations run on your device until tomorrow.";
  if (status.remaining !== undefined && status.limit) return `${status.remaining} of ${status.limit} smart picks left today.`;
  return "On.";
}

export const shuffleHint = "Plays only the songs you’ve starred, shuffled. Each one plays once before any plays again. The other settings and Smart recommendations are locked while it’s on, and your direction and staple songs are set aside. It uses no smart picks.";

/**
 * The play modes: Smart recommendations and Shuffle starred, side by side, with one status line.
 * While shuffling, the line describes the shuffle, since Smart recommendations are paused.
 */
export function ModeToggles({disabled, shuffle, starredCount, onShuffle}: {
  disabled?: boolean; shuffle: boolean; starredCount: number; onShuffle: (on: boolean) => void;
}) {
  const status = useSmartStatus();
  useEffect(() => { void refreshSmartStatus(); }, []);
  const line = !shuffle ? detail(status) : starredCount
    ? `Shuffling your ${starredCount} starred ${starredCount === 1 ? "song" : "songs"}. The other settings are locked until you turn it off.`
    : "Shuffle starred is on, but you haven’t starred any songs yet. The other settings are locked until you turn it off.";
  return <div className="smart-mode">
    <div className="mode-keys">
      <button type="button" title={shuffle ? "Locked while Shuffle starred is on" : smartHint} aria-pressed={status.enabled && !shuffle} disabled={disabled || shuffle}
        onClick={() => setSmartEnabled(!status.enabled)}>Smart recommendations</button>
      <button type="button" title={shuffleHint} aria-pressed={shuffle} disabled={disabled}
        onClick={() => onShuffle(!shuffle)}>Shuffle starred</button>
    </div>
    <span aria-live="polite">{line}</span>
  </div>;
}
