# Sleevenote

A personal Apple Music playlist sorter built with the Next.js App Router and TypeScript. Find a random song, listen, and add it to your existing playlists.

## Build a song pool

1. Connect and expand **Output playlists**. Click **Load my playlists** and include the editable playlists you want as possible destinations. Fold the settings closed when ready.
2. Expand **Song criteria** and choose whether to **Include songs outside my library**. Library mode includes saved songs regardless of download status. Catalog mode uses your storefront. Changing scope clears the criteria.
3. Choose **Artist**, **Genre**, **Playlist**, or **Album**, search, and add multiple results. Remove an item by tapping its chip. Search again to add more. Source playlist criteria are independent of output playlists.
4. Click **Find Song**. Items within a category combine with OR, and categories combine with AND. With no criteria in library mode, the app draws from your saved library. Loading large pools can take time. Repeated draws reuse the pool until its criteria change.
5. Tap **Play song** to listen through MusicKit. Use **Volume**, or use the device volume buttons if the slider has no effect on iPhone. **Previous song** goes back through your finds. **Next song** goes forward in history or draws another match at the end. Select one or more destinations below the song and tap **Add**. The app checks each playlist for the track before adding and reports the result for each. If a write cannot be confirmed, check that playlist in Apple Music.

Catalog artist pools traverse the artist’s albums and tracks, checking the track artist relationship. Library artist filters match the credited artist name, so joint artist credits may be listed separately. Genre filtering uses Apple’s genre metadata. Missing genre metadata cannot match a genre filter. Library genres are read from saved songs. Catalog genres come from Apple’s chart genre list.

A genre-only catalog pool reads the genre’s paginated song charts. It represents chart results, rather than every song in that genre. When an artist, album, or playlist criterion is also present, genre filtering applies to that source pool. Source playlists in catalog mode can come from your library or catalog search. Search returns up to 25 matches per source, so refine a query to find a specific result. [Apple library search](https://developer.apple.com/documentation/applemusicapi/search-for-library-resources) · [Apple charts](https://developer.apple.com/documentation/applemusicapi/charts)

Your output pool and criteria are cleared when you refresh the page.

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

Open **http://127.0.0.1:3000** in Edge. Tap **Connect Apple Music**, allow Apple's sign-in window, and use the **subscriber account** whose library you want to sort. Ctrl+C stops the server.

## Test on iPhone over private Wi-Fi

Keep the PC awake and both devices on your own Wi-Fi with internet access. Use a recent Safari on iPhone. Apple documents its hosted v3 script, a valid developer token at configuration time, subscriber authorization for library access, and an optional origin restriction recommended for web clients. The cited v3 guides do not specify a minimum Safari or Edge version or promise sign-in from a plain HTTP LAN address. This app requires a secure browser context and issues one-hour tokens restricted to the requesting origin, including scheme and port. HTTP loopback works on the PC. Use trusted HTTPS for the phone. [MusicKit JS setup](https://js-cdn.music.apple.com/musickit/v3/docs/?path=/docs/get-started--page) · [Authorization](https://js-cdn.music.apple.com/musickit/v3/docs/iframe.html?id=user-authorization--page) · [Developer tokens](https://developer.apple.com/documentation/applemusicapi/generating-developer-tokens)

1. Stop the PC-only dev server. Run `ipconfig` and find the **Wi-Fi adapter's IPv4 address**. Use its private address (10.x, 192.168.x, or 172.16–31.x). In PowerShell install mkcert once with `winget install --id FiloSottile.mkcert --exact`. Reopen PowerShell in the app folder if needed.
2. Replace the example IP below. Generate a certificate for that IP and bind Next to that interface only.

```powershell
$lanIP = '192.168.1.42'
$tlsDir = Join-Path $env:LOCALAPPDATA 'SleevenoteTLS'
New-Item -ItemType Directory -Force $tlsDir | Out-Null
mkcert -install
mkcert -cert-file "$tlsDir\lan.pem" -key-file "$tlsDir\lan-key.pem" $lanIP
& .\node_modules\.bin\next.cmd dev --hostname $lanIP --port 3000 --experimental-https --experimental-https-key "$tlsDir\lan-key.pem" --experimental-https-cert "$tlsDir\lan.pem"
```

3. In another PowerShell window, run `mkcert -CAROOT`. Privately transfer **only the public rootCA.pem** from that directory to your own iPhone and open it to install the profile. In Settings choose **Profile Downloaded → Install**, then **General → About → Certificate Trust Settings** and enable full trust for that root. Keep all private keys on the PC. Remove the profile when finished with development. [mkcert mobile instructions](https://github.com/FiloSottile/mkcert#mobile-devices)
4. Open **https://192.168.1.42:3000** in Safari, substituting your IP. Use that same URL on the PC while the LAN server runs. If Safari reports a certificate warning, check the IP and root trust before signing in. If the connection times out, check for guest Wi-Fi isolation and Windows Firewall. If needed, allow inbound TCP 3000 on the **Private** profile scoped to the iPhone's Wi-Fi IP. Keep router port forwarding and public tunnels off. Stop the server with Ctrl+C.
5. In Safari choose **Share → Add to Home Screen → Add** (select **Open as Web App** if offered). Launch the icon and connect there if prompted. Keep the same PC IP and port for that shortcut. [Apple's Home Screen instructions](https://support.apple.com/guide/iphone/iph42ab2f3a7/ios)

## Check the flow

- Cancel sign-in once, then reconnect. Set your filters and verify **Find Song** returns a match. Test Play and Pause on both Windows and iPhone.
- Include multiple outputs and check that only included playlists appear below the song. To test saving, select multiple destinations and tap **Add**. **Added and verified in Apple Music** means the app found the track in that playlist after saving. If Apple accepted the add but the track is still missing, use **Check again** to read the playlist without resending the add. Apple app clients can take time to sync. [Apple’s add-tracks documentation](https://developer.apple.com/documentation/applemusicapi/add-tracks-to-a-library-playlist)
- Repeat the read and selection steps in iPhone Safari and from its Home Screen icon. Each tab starts a new draft.

For repeatable checks from the app folder, run:

```powershell
npm.cmd run check
npm.cmd run build
npm.cmd test
```

The smoke test uses installed Windows Edge, port 31874 on loopback, a temporary P-256 key, and intercepted Apple requests. It checks token signing, collapsed settings, chart pagination, random song selection, playback controls, multi-playlist writes, duplicate detection, and an unconfirmed write. Live playback and saves require the manual checks above.
