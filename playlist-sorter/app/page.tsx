"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { prepare } from "../lib/music";
import Console from "./console";
import Curator from "./curator";

export default function Home() {
  const kit = useRef<Awaited<ReturnType<typeof prepare>> | null>(null);
  const connecting = useRef(false);
  const [token, setToken] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [setupError, setSetupError] = useState(false);
  const connected = !!token;

  useEffect(() => {
    let active = true;
    async function setup() {
      try {
        const instance = await prepare();
        if (active) {
          kit.current = instance;
          setReady(true); setSetupError(false); setNotice("");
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
    if (window.MusicKit) void setup();
    return () => { active = false; document.removeEventListener("musickitloaded", setup); };
  }, []);

  async function connect() {
    if (!kit.current || connecting.current) return;
    connecting.current = true;
    setBusy(true);
    setNotice("");
    try {
      // Keep authorize directly in the tap handler's call stack for Safari.
      const userToken = await kit.current.authorize();
      if (!userToken) throw Error();
      setToken(userToken);
    } catch {
      setNotice("Sign-in did not finish. If you closed or cancelled it, tap Connect again. Allow the Apple sign-in window to open.");
    } finally {
      connecting.current = false;
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setToken("");
    setNotice("Apple Music authorization expired or access was denied. Connect again with your subscriber account. If this persists, reload and check your MusicKit settings.");
    try { await kit.current?.unauthorize(); }
    catch { /* Reconnect on the next user gesture. */ }
    finally { setBusy(false); }
  }

  return <main>
    <Script src="https://js-cdn.music.apple.com/musickit/v3/musickit.js" strategy="afterInteractive"
      onError={() => { setSetupError(true); setNotice("MusicKit could not load. Check your internet connection, then reload."); }} />
    <Console>{connected && kit.current ? <Curator player={kit.current} token={token} onAuthorizationError={disconnect} /> :
      <div className="connection-screen">
        <div className="standby-display" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /><i /><i /></div>
        {setupError ? <button onClick={() => location.reload()}>Reload connection</button> :
          <button onClick={connect} disabled={!ready || busy}>
            {busy ? "Connecting…" : !ready ? "Preparing Apple Music…" : "Connect Apple Music"}
          </button>}
        <p className="notice" role="status">{notice}</p>
      </div>}</Console>
  </main>;
}
