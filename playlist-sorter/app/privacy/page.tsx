import type { Metadata } from "next";
import { appName } from "../../lib/branding";

// Fill these in before publishing.
const owner = "[your name]";
const contact = "[your email]";
const host = "[hosting provider]";
const effective = "[effective date]";

export const metadata: Metadata = { title: `Privacy • ${appName}` };

export default function Privacy() {
  return <main className="privacy">
    <article>
      <h1>Distillate Privacy Policy</h1>
      <p className="effective">Effective {effective}</p>
      <p>Distillate is made by {owner}. This policy explains what information Distillate uses and where it goes.</p>

      <h2>Information on your device</h2>
      <p>Your sessions, ratings, favorites and settings are stored only on your device. Song recommendations are calculated on your device. We don&rsquo;t receive this information.</p>

      <h2>Apple Music</h2>
      <p>When you connect Apple Music, Distillate uses Apple&rsquo;s MusicKit to read your library and the Apple Music catalog, play music, and create or add to playlists you choose. These requests go directly between your device and Apple and are covered by <a href="https://www.apple.com/legal/privacy/">Apple&rsquo;s Privacy Policy</a>. We don&rsquo;t receive your Apple ID, password, listening history or library.</p>

      <h2>Our server</h2>
      <p>The website and the Windows and Mac apps contact our server to get a short-lived access token for Apple Music. To prevent abuse, the server uses your IP address to limit how many requests you can make. Our hosting provider, {host}, may keep standard server logs, including IP addresses, for a short time. The iPhone app doesn&rsquo;t contact our server.</p>

      <h2>What we don&rsquo;t do</h2>
      <p>Distillate has no ads, analytics or tracking, and we don&rsquo;t sell or share personal information.</p>

      <h2>Deleting your data</h2>
      <p>To delete your sessions, ratings, favorites and settings, delete the app or clear this site&rsquo;s data in your browser. To remove Distillate&rsquo;s access to Apple Music, change it in your iPhone&rsquo;s Settings or in your Apple account settings.</p>

      <h2>Children</h2>
      <p>Distillate isn&rsquo;t directed at children under 13.</p>

      <h2>Changes</h2>
      <p>If this policy changes, we&rsquo;ll update this page and its effective date.</p>

      <h2>Contact</h2>
      <p>{contact}</p>

      <p style={{marginTop:32}}><a href="/">Back to {appName}</a></p>
    </article>
  </main>;
}
