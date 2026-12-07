import type { Metadata, Viewport } from "next";
import { appName } from "../lib/branding";
import "./style.css";

export const viewport: Viewport = {width:"device-width", initialScale:1, viewportFit:"cover"};

export const metadata: Metadata = {
  title: `${appName} • Playlist curator`,
  applicationName: appName,
  description: "Curate an adaptive listening session from your Apple Music library and catalog.",
  appleWebApp: { capable: true, title: appName }
};
export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
