import type { Metadata } from "next";
import "./style.css";

export const metadata: Metadata = {
  title: "Sleevenote • Playlist sorter",
  description: "Select saved songs and make a playlist in your Apple Music library.",
  appleWebApp: { capable: true, title: "Sleevenote" }
};
export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
