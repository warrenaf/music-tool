# Distillate

Distillate builds adaptive Apple Music listening sessions.

## Start an adaptive session

Connect Apple Music and open **Select music sources** in Session configuration. Search **My library** or the **Apple Music catalog** for playlists, artists, albums, and individual songs. Select your sources, choose **Done**, describe the sound you want under **Listening direction**, then choose **Create new session**.

To start without choosing a music source, set **Session source** to **No source**, describe what you want to hear in **Listening direction**, and choose **Create new session**. Distillate searches Apple Music for songs using your description and ranks the results against it. Use **Refresh session** to search again with an updated direction.

In **Session setup**, use **Refresh session** to apply source and direction edits while keeping your playback history, ratings, and manual queue. **Session settings** applies Variability, Energy, Outside the pool, and Replay frequency to the next automatic recommendation. Energy uses tempo cues in song metadata. Star tracks to make them stronger vibe references and more likely to replay. Stars are stored in this browser.

**Add to playlist** writes the current track to the destination Apple Music playlist. Use **Change** beside its name to choose another destination. **Save session** prompts for a title on the first save and updates that snapshot on later saves. Double-click the title to rename the session. In **Load session**, choose a snapshot to load it at its saved position or use **Delete** to remove it. Narrow windows offer Player, Configuration, and Management tabs with playback controls available on each.

The model downloads on first use and is cached in `.next/cache/curator`. Prompts and listening feedback are processed by your local server. Mystery track discovery sends search terms to Apple Music. Saved sessions include their queue and feedback.

## Tempo-driven discs

Tempo data provided by [GetSongBPM](https://getsongbpm.com/).

Set `GETSONGBPM_API_KEY` in `.env.local` and restart the server to enable tempo lookup. Distillate sends each current track’s title and artist to GetSongBPM. A confident match displays the BPM beside the provider credit and pulses both discs once per beat interval using the playback position. BPM supplies an average tempo, so the pulse can be offset from the recording’s downbeat. Missing or conflicting tempos leave the ambient animation active. [GetSongBPM API and key registration](https://getsongbpm.com/api)

## Run on Windows

Use Node.js 24 and PowerShell. From the workspace containing your token generator, run:

```powershell
cd .\playlist-sorter
npm.cmd ci
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
```

This workspace already has a configured `.env.local`. On a fresh checkout, edit it locally. Set `MUSICKIT_TEAM_ID` and `MUSICKIT_KEY_ID` from your developer account. Set `MUSICKIT_KEY_PATH` to the full drive-qualified path of the external key, using forward slashes and quotes as in the example. Restart Next after changing these settings. The application repository belongs in this `playlist-sorter` folder. The original generator and key directory are its siblings.

```powershell
npm.cmd run dev
```

Open **http://127.0.0.1:3000** in Edge. Tap **Connect music**, allow Apple's sign-in window, and use the **subscriber account** whose library you want to sort. Ctrl+C stops the server.

## Test on iPhone over private Wi-Fi

Keep the PC awake and both devices on your own Wi-Fi with internet access. Use a recent Safari on iPhone. Apple documents its hosted v3 script, a valid developer token at configuration time, subscriber authorization for library access, and an optional origin restriction recommended for web clients. The cited v3 guides do not specify a minimum Safari or Edge version or promise sign-in from a plain HTTP LAN address. This app requires a secure browser context and issues one-hour tokens restricted to the requesting origin, including scheme and port. HTTP loopback works on the PC. Use trusted HTTPS for the phone. [MusicKit JS setup](https://js-cdn.music.apple.com/musickit/v3/docs/?path=/docs/get-started--page) · [Authorization](https://js-cdn.music.apple.com/musickit/v3/docs/iframe.html?id=user-authorization--page) · [Developer tokens](https://developer.apple.com/documentation/applemusicapi/generating-developer-tokens)

1. Stop the PC-only dev server. Run `ipconfig` and find the **Wi-Fi adapter's IPv4 address**. Use its private address (10.x, 192.168.x, or 172.16–31.x). In PowerShell install mkcert once with `winget install --id FiloSottile.mkcert --exact`. Reopen PowerShell in the app folder if needed.
2. Replace the example IP below. Generate a certificate for that IP and bind Next to that interface only.

```powershell
$lanIP = '192.168.1.42'
$tlsDir = Join-Path $env:LOCALAPPDATA 'DistillateTLS'
New-Item -ItemType Directory -Force $tlsDir | Out-Null
mkcert -install
mkcert -cert-file "$tlsDir\lan.pem" -key-file "$tlsDir\lan-key.pem" $lanIP
& .\node_modules\.bin\next.cmd dev --hostname $lanIP --port 3000 --experimental-https --experimental-https-key "$tlsDir\lan-key.pem" --experimental-https-cert "$tlsDir\lan.pem"
```

3. In another PowerShell window, run `mkcert -CAROOT`. Privately transfer **only the public rootCA.pem** from that directory to your own iPhone and open it to install the profile. In Settings choose **Profile Downloaded → Install**, then **General → About → Certificate Trust Settings** and enable full trust for that root. Keep all private keys on the PC. Remove the profile when finished with development. [mkcert mobile instructions](https://github.com/FiloSottile/mkcert#mobile-devices)
4. Open **https://192.168.1.42:3000** in Safari, substituting your IP. Use that same URL on the PC while the LAN server runs. If Safari reports a certificate warning, check the IP and root trust before signing in. If the connection times out, check for guest Wi-Fi isolation and Windows Firewall. If needed, allow inbound TCP 3000 on the **Private** profile scoped to the iPhone's Wi-Fi IP. Keep router port forwarding and public tunnels off. Stop the server with Ctrl+C.
5. In Safari choose **Share → Add to Home Screen → Add** (select **Open as Web App** if offered). Launch the icon and connect there if prompted. Keep the same PC IP and port for that shortcut. [Apple's Home Screen instructions](https://support.apple.com/guide/iphone/iph42ab2f3a7/ios)

## Check the flow

Connect Apple Music, select sources from more than one type, and start a session. Test Play and Pause, rate a track, skip it, and enable **Outside the pool**. Let a song finish to check that playback advances on its own.

From the app folder, run:

```sh
npm run check
npm run build
npm test
```

The smoke test uses Chrome on macOS or Edge on Windows, a temporary signing key, and simulated Apple Music responses. It covers sign-in, pool selection, playback, ratings, and mystery tracks.
