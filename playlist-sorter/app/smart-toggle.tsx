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

export function SmartToggle({disabled}: {disabled?: boolean}) {
  const status = useSmartStatus();
  useEffect(() => { void refreshSmartStatus(); }, []);
  return <div className="smart-mode" title={smartHint}>
    <button type="button" aria-pressed={status.enabled} disabled={disabled}
      onClick={() => setSmartEnabled(!status.enabled)}>Smart recommendations</button>
    <span aria-live="polite">{detail(status)}</span>
  </div>;
}
