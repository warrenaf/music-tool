import { createRoot } from "react-dom/client";
import Dashboard from "../app/dashboard";
import { BackendLogin } from "../app/backend-login";
import { configureBackend, disableBackend } from "../lib/backend";
import { iosPlayer } from "./ios-player";
import "../app/style.css";

const player = import.meta.env.VITE_NATIVE_PLATFORM === "ios" ? iosPlayer() : undefined;
// A public desktop build has its token server built in and opens straight to the app.
// Without VITE_DISTILLATE_BACKEND (private testing), the server address and access-code screen appear.
// The iPhone app needs no backend for music. With VITE_DISTILLATE_BACKEND set it uses the server
// for Smart mode only; without it Smart mode stays off and recommendations run on the device.
const server = import.meta.env.VITE_DISTILLATE_BACKEND;
if (server) configureBackend(server, "");
else if (player) disableBackend();
createRoot(document.getElementById("root")!).render(
  player || server ? <Dashboard nativePlayer={player}/> :
    <BackendLogin native><Dashboard/></BackendLogin>
);
