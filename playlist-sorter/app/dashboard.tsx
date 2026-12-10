"use client";

import { useEffect, useRef, useState } from "react";
import { prepare, type MusicPlayer, type MusicAccess } from "../lib/music";
import { isOffline, refreshDownloads, setDownloadedLibrary } from "../lib/downloads";
import { MusicConnection } from "./console";
import Curator from "./curator";
import { FlowPage } from "./session-flow";

export default function Dashboard({nativePlayer, privacyHref}: {nativePlayer?: MusicPlayer; privacyHref?: string}) {
  const kit = useRef<MusicPlayer | null>(null);
  const connecting = useRef(false);
  const [access, setAccess] = useState<MusicAccess | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [setupError, setSetupError] = useState(false);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const update = () => { refreshDownloads(); setOffline(isOffline()); };
    update();
    addEventListener("online", update);
    addEventListener("offline", update);
    return () => { removeEventListener("online", update); removeEventListener("offline", update); };
  }, []);
  const networkNotice = !offline ? "" : nativePlayer?.downloadedLibrary
    ? "Offline. Distillate is using music downloaded to this device."
    : "You're offline. Apple Music needs an internet connection.";

  useEffect(() => {
    let active = true;
    async function setup() {
      try {
        const instance = nativePlayer ?? await prepare();
        if (active) {
          kit.current = instance;
          setDownloadedLibrary(instance.downloadedLibrary?.bind(instance));
          setReady(true); setSetupError(false); setNotice("");
          await restore(instance, () => active);
        }
      } catch (error) {
        if (active) {
          setSetupError(true);
          setNotice(error instanceof Error && /^(Check the three|Open this app|Use localhost)/.test(error.message)
            ? error.message : "Could not prepare Apple Music. Check your connection and MusicKit settings, then reload.");
        }
      }
    }
    document.addEventListener("musickitloaded", setup);
    let script: HTMLScriptElement | undefined;
    if (nativePlayer || window.MusicKit) void setup();
    else {
      script = document.createElement("script");
      script.src = "https://js-cdn.music.apple.com/musickit/v3/musickit.js";
      script.onerror = () => { setSetupError(true); setNotice("MusicKit could not load. Reload to retry."); };
      document.head.appendChild(script);
    }
    return () => { active = false; script?.remove(); document.removeEventListener("musickitloaded", setup); };
  }, [nativePlayer]);

  // A listener who connected on an earlier visit, and hasn't disconnected, goes straight to the menu.
  async function restore(instance: MusicPlayer, active: () => boolean) {
    if (!instance.restore || connecting.current) return;
    connecting.current = true;
    setBusy(true);
    try {
      const sessionAccess = await instance.restore();
      if (sessionAccess && active()) setAccess(() => sessionAccess);
    } catch {
      // Not signed in any more: the listener connects as usual.
    } finally {
      connecting.current = false;
      if (active()) setBusy(false);
    }
  }

  async function connect() {
    if (!kit.current || connecting.current) return;
    connecting.current = true;
    setBusy(true);
    setNotice("");
    try {
      // Keep authorize directly in the tap handler's call stack for Safari.
      const sessionAccess = await kit.current.authorize();

      setAccess(() => sessionAccess);
    } catch (error) {
      setNotice(nativePlayer ? (error instanceof Error ? error.message : String(error)) : "Sign-in did not finish. If you closed or cancelled it, tap Connect again. Allow the Apple sign-in window to open.");
    } finally {
      connecting.current = false;
      setBusy(false);
    }
  }

  async function disconnect(voluntary = false) {
    if (connecting.current) return;
    connecting.current = true;
    setBusy(true);
    setNotice("");
    try {
      await kit.current?.unauthorize();
    } catch {
      if (voluntary) {
        setNotice("Could not disconnect your music service. Try again.");
        return;
      }
    } finally {
      connecting.current = false;
      setBusy(false);
    }
    setAccess(null);
    if (!voluntary) setNotice("Apple Music access expired or was denied. Connect again with your subscriber account.");
  }

  const connection = <MusicConnection connected={!!access} ready={ready} busy={busy} retry={setupError}
    connect={setupError ? () => location.reload() : connect}/>;

  return <main>
    {access ? <Curator player={kit.current} access={access} connection={connection} connectionNotice={notice || networkNotice}
      onAuthorizationError={()=>void disconnect()} onDisconnect={()=>void disconnect(true)}
      connectionBusy={busy} nativeConnection={!!nativePlayer}/>
    : <FlowPage title="Connect your music" status={notice || networkNotice}>
      <div className="flow-connection">{connection}{privacyHref && <a className="privacy-link" href={privacyHref}>Privacy</a>}</div>
    </FlowPage>}
  </main>;
}
