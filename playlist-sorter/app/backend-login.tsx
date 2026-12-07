"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { appName } from "../lib/branding";
import { configureBackend } from "../lib/backend";

export function BackendLogin({url, native, children}: {url?: string; native?: boolean; children: ReactNode}) {
  const [ready, setReady] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (connecting) return;
    setConnecting(true);
    setError("");
    const data = new FormData(event.currentTarget);
    try {
      const base = new URL(native ? String(data.get("server")) : location.origin);
      const localHttp = base.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
      if (base.protocol !== "https:" && !localHttp) throw Error("Use an HTTPS backend.");
      const code = String(data.get("code"));
      const result = await fetch(new URL("/api/access", base), {
        method: "POST",
        redirect: "error",
        headers: {Authorization: "Bearer " + code},
        signal: AbortSignal.timeout(15000)
      });
      if (result.status !== 204) throw Error("Check the backend address and access code.");
      configureBackend(base.origin, code);
      setReady(true);
    } catch (error) {
      setError(error instanceof TypeError ? "Could not reach the server. Check the address and HTTPS certificate." :
        error instanceof Error ? error.message : "Backend unavailable.");
    } finally {
      setConnecting(false);
    }
  }

  if (ready) return children;
  return <main className="backend-login">
    <form className="panel" onSubmit={connect}>
      <h1>{appName}</h1>
      {native && <label>Backend URL <input name="server" type="url" required defaultValue={url} placeholder="https://…"/></label>}
      <label>Distillate access code <input required name="code" type="password" autoComplete="current-password"/></label>
      <button className="primary" disabled={connecting}>{connecting ? "Connecting…" : "Connect to server"}</button>
      {error && <p role="alert">{error}</p>}
    </form>
  </main>;
}
