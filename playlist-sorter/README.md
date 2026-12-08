# Distillate

Distillate builds adaptive Apple Music listening sessions. See [platform setup and builds](PLATFORMS.md) for the website, iPhone app, and Windows app.

## Start an adaptive session

Connect Apple Music, then choose **New Session** and open **Select music sources** in Direction. Search **My library** or the **Apple Music catalog** for playlists, artists, albums, and individual songs. Select your sources, choose **Done**, describe the sound you want under **Listening direction**, then choose **Create new session**.

To start without choosing a music source, set **Session source** to **No source**, describe what you want to hear in **Listening direction**, and choose **Create new session**. Distillate searches Apple Music for songs using your description and ranks the results against it. Use **Refresh session** to search again with an updated direction.

In a session, open **Direction** and use **Refresh session** to apply source and direction edits while keeping your playback history, ratings, and manual queue. **Settings** applies Artist Variability, Genre Variability, Energy, Outside the pool, and Replay frequency to the next automatic recommendation. Higher variability favors artists or genres you haven’t heard in the session. Energy uses tempo cues in song metadata and explores the full tempo range at the midpoint. Star tracks to make them stronger vibe references and more likely to replay. Stars are stored in this browser.

**Add to playlist** writes the current track to the destination Apple Music playlist. Use **Change** beside its name to choose another destination. **Save** prompts for a title on the first save and updates that snapshot on later saves. Double-click the title to rename the session. **Exit** returns to the main menu and prompts if the session has unsaved changes. In **Load Session**, search by title and choose a session to resume it. Press and hold or right-click a saved session to open the delete confirmation. Narrow windows offer Player, Configuration, and Management tabs with playback controls available on each.

The recommendation model runs on your device, in a background worker in the browser or app. Installed apps include the model. The website downloads it from the same server on first use (about 37 MB) and keeps it in the browser cache. With Smart recommendations off, prompts, song descriptions and listening feedback are not sent to a server for scoring. Apple Music search, library access and playback still need a network connection, and mystery track discovery sends search terms to Apple Music. Saved sessions include their queue and feedback.

### Smart recommendations

Descriptive directions such as "bittersweet songs from a slice of life anime about how life is beautiful but sad" contain no words that Apple Music search can match. Smart recommendations, on by default under **Settings**, use Claude (`claude-haiku-5-5` unless `DISTILLATE_SMART_MODEL` says otherwise) through the server to write **session rules** that the on-device engine follows: artists, genres, eras and title or album words with weights, descriptions of songs that fit and don't fit, and a backlog of Apple Music searches. Claude also rates songs from 0 to 10, and ratings are kept for the session. Rules and ratings are saved with the session, cost nothing to follow, and keep steering picks offline and after the daily allowance runs out.

**Up next.** The player shows the song that plays next. It's chosen in the background once the current song has played 15 seconds, so it's ready when the song ends. Ratings, notes, stars and settings never change Up next by themselves; they apply to the song after it, and Up next shows "Chosen before your latest changes" until you choose **Refresh**. Refresh with no changes takes the next best candidate without calling Claude. A next-song request is resolved as soon as you send it and appears as Up next, ahead of songs you queued yourself.

**When Claude is called** (at most once per song for automatic work):

| Event | Claude calls |
|---|---|
| New session, or Refresh session with a new direction | 1 plan, unless the direction's plan is cached on this device |
| Up next chosen (15 seconds into a song) | 1 update only if you gave feedback (rating, note, skip, star) since the last update or fewer than 8 well-rated songs are left; otherwise 0 |
| Skipping within 15 seconds | 0 (the next song is picked locally) |
| Ratings, notes, stars, settings | 0 |
| Refresh up next | 0 without changes; with changes, at most 1 |
| Style request ("something hyperpop") | 1 plan for that style, cached; specific song requests 0 |

An update rates up to 24 songs the local engine likes but Claude hasn't rated, and returns revised rules. In sessions without fixed sources it also runs the next searches from the rules' backlog. Each plan or update uses one unit of a free daily allowance per IP address (`DISTILLATE_SMART_DAILY_LIMIT`, 100 by default); `DISTILLATE_SMART_GLOBAL_DAILY_LIMIT` caps the total. The allowance is counted in server memory and resets at UTC midnight and when the server restarts. Failed calls don't count. When Smart mode is off, used up, offline, not set up (no `ANTHROPIC_API_KEY`), or a call fails or times out, recommendations continue on the device with the rules the session already has.

In the iPhone app, Distillate keeps working without an internet connection by choosing from songs and playlists downloaded to the phone. Catalog search and playlist writes wait for a connection. The website and Windows app need internet for Apple Music. See [offline mode](PLATFORMS.md#offline-mode-with-downloaded-music).

`npm run build` and `npm run native:build` first run `npm run inference:prepare`. It downloads the pinned model revision into the ignored `public/inference` folder once, checks its SHA-256, copies the ONNX Runtime WebAssembly files and builds the worker. See [PLATFORMS.md](PLATFORMS.md#local-recommendation-model).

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

The smoke test uses Chrome on macOS or Edge on Windows, a temporary signing key, and simulated Apple Music responses. It covers sign-in, pool selection, playback, ratings, and mystery tracks. Run `node tests/local-inference.mjs` to test the real model in the browser worker against the Node reference implementation.
