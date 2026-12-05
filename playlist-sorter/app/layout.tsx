import type { Metadata } from "next";
import "./style.css";

export const metadata: Metadata = {
  title: "Sleevenote • Playlist curator",
  description: "Curate an adaptive listening session from your Apple Music library and catalog.",
  appleWebApp: { capable: true, title: "Sleevenote" }
};
export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
