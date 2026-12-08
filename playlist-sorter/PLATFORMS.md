# Distillate platform builds

Run commands from `playlist-sorter` in the shared repository. Use Node.js 24 and the npm lockfile. The integration branch contains the Next.js website, a Vite entry point that packages the same dashboard into Tauri 2, and a Swift MusicKit plugin under `src-tauri/plugins/apple-music`. Temporary branches are for integration work. All three targets share the recommendation logic and UI.

## Local recommendation model

All three targets run recommendation inference on the device. `lib/embeddings.ts` is the shared interface used by `lib/curator.ts`. It starts one module Web Worker (`inference/worker.ts`, built to `inference/worker.js`) that owns the only model instance. Inference uses Transformers.js 4.3.2 and ONNX Runtime Web on single-threaded WebAssembly, so it needs no SharedArrayBuffer, cross-origin isolation headers or native code.

| Item | Value |
| --- | --- |
| Model | `Xenova/all-MiniLM-L6-v2` at revision `751bff37182d3f1213fa05d7196b954e230abad9`, `onnx/model_quantized.onnx` (q8, SHA-256 `afdb6f1a…48bdb1`) |
| Output | Mean pooling, L2-normalized, 384 dimensions. These match the removed server route. |
| Runtime | ONNX Runtime Web WASM-only build (`ort.wasm.min.mjs`, `ort-wasm-simd-threaded.wasm`) at the version pinned in `package-lock.json`. The asyncify/WebGPU build is not used. Transformers.js itself avoids it on Safari below 26 without WebGPU, which includes current iPhone WKWebView. |
| Size | About 37 MB: 23 MB model, 14 MB runtime, 0.8 MB worker and tokenizer. |
| Licenses | `inference/MODEL-NOTICE`, `MODEL-LICENSE` and `TRANSFORMERS-LICENSE` (Apache-2.0), `ONNX-LICENSE` (MIT). They ship with every build. |

`npm run inference:prepare` creates the ignored `public/inference` folder. It downloads the four pinned model files from Hugging Face once, verifies the model checksum, copies the runtime from `node_modules` and builds the worker. `npm run dev`, `npm run native:dev`, `npm run build` and `npm run native:build` run it automatically. The first preparation on a new checkout needs internet access. Later runs reuse the downloaded files. If you launch Next.js or Vite directly instead of through npm, run `npm run inference:prepare` first. Missing worker files cause "The recommendation model stopped. Try again." To refresh the assets, delete `public/inference` and run the command again.

- **Installed apps** bundle the folder through Vite's public directory into `dist-native/inference`. Tauri serves it from `tauri://localhost` on iOS and `https://tauri.localhost` on Windows. The model loads with no network access.
- **Website** serves the same files from `/inference`. The browser downloads them on the first recommendation and keeps them in the Cache API. A failed download is not cached. The worker is replaced and the next recommendation retries.

Requests are queued in one worker so the WASM session never runs concurrently. Each request returns vectors in input order. Duplicate texts are embedded once. Up to 4,000 recent vectors (about 6 MB) are kept in an LRU cache, so unchanged songs and directions are not embedded again in a session. Cancelling a request through its `AbortSignal` rejects it immediately and the worker drops its result, so stale results never reach the session. While the model loads, the busy status reads "Loading the recommendation model…". A load error shows "The recommendation model could not load. Try again." and details go to the console.

Settings → Energy is unchanged. It still estimates tempo from song metadata with the same model and scoring.

## Offline mode with downloaded music

| Target | With internet | Without internet |
| --- | --- | --- |
| iPhone app | Apple Music catalog and cloud library | Songs and playlists downloaded to the iPhone |
| Mac | Planned native app with the same behavior. Not built yet. | Planned |
| Windows app, website | Apple Music catalog and cloud library | Not available. MusicKit JS only streams, and Apple Music downloads on Windows are not accessible to other apps. |

The app switches when the system reports no network (`navigator.onLine`) and shows "Offline. Distillate is using music downloaded to this device." `lib/downloads.ts` holds the logic. The native player supplies `downloadedLibrary()`, which calls the Swift `downloads` command. That command reads `MusicLibraryRequest` with `includeOnlyDownloadedContent` for songs and playlists and needs no network.

- **No source (prompt only):** every downloaded song is a candidate, and the local model ranks them against the direction.
- **Selected sources:** playlists match by ID or name, artists and albums by name, and songs by ID or artist and title. Sources picked online, and saved sessions, keep working offline with whatever is downloaded.
- **Outside the pool:** draws from downloaded songs outside the selected sources.
- **Source search and Request:** search downloaded playlists, artists, albums and songs.
- **Playback:** library songs load by ID. If a catalog or cloud-library song can't be loaded without a network, the Swift `load` command plays the downloaded copy with the same title and artist.
- **Needs a connection:** catalog search, adding to Apple Music playlists, and sign-in the first time. If permission was already granted, connecting offline succeeds and uses downloaded music. Song artwork is not shown offline.

The downloaded-library snapshot refreshes whenever the network state changes. To see newly downloaded songs while staying offline, reconnect Apple Music in Distillate.

## Backend and credentials

| Target | Recommendations | Apple Music | Distillate server |
| --- | --- | --- | --- |
| iPhone app | Local | Native MusicKit with the automatic developer token | **Not needed for music.** The app opens directly to Connect music. Smart recommendations use the server when the build sets `VITE_DISTILLATE_BACKEND`; without it Smart mode shows "Not available". |
| Windows app | Local | MusicKit JS | Needed only for `/api/developer-token`; address built in |
| Website | Local | MusicKit JS | Serves the site and `/api/developer-token` |

MusicKit JS requires a developer token signed with the `.p8` key. That signing stays on the Next.js server. For the website and Windows, supply the MusicKit team and key IDs and the absolute path to a `.p8` file stored outside the app directory. Next signs a one-hour, origin-bound token and reuses it for that origin until ten minutes before expiry. The server no longer runs a model, so a small Node host is enough. A static host alone cannot sign tokens.

The server runs in one of two modes:

- **Public (release):** leave `DISTILLATE_ACCESS_CODE` unset. Any listed origin gets a token without a code, limited per client address. Build the Windows app with `VITE_DISTILLATE_BACKEND` set to the server's HTTPS address; it then opens straight to Connect music. The website shows no access-code screen.
- **Private (testing):** set `DISTILLATE_ACCESS_CODE`. Callers must present it. The website shows the access-code screen when `DISTILLATE_WEB_ORIGIN` is also set, and a Windows build made without `VITE_DISTILLATE_BACKEND` asks for the server address and code.

| Setting | Scope | Purpose |
| --- | --- | --- |
| `DISTILLATE_WEB_ORIGIN` | Server | Set to the exact public HTTPS origin **before** exposing the server publicly. Setting it disables the development-only allowance for same-origin loopback and private LAN requests. |
| `DISTILLATE_NATIVE_ORIGINS` | Server | Set to `https://tauri.localhost` for packaged Windows builds. For live development, add the exact Vite origin such as `http://localhost:1420`. The iPhone app calls the server only for Smart recommendations; add `tauri://localhost` when its build sets `VITE_DISTILLATE_BACKEND`. |
| `DISTILLATE_ACCESS_CODE` | Server, optional | Private mode only. Generate a value with `openssl rand -hex 32`. Leave unset for a public release. |
| `DISTILLATE_TOKEN_RATE_LIMIT` | Server, optional | Token requests per client address per 10 minutes. Default 30. |
| `VITE_DISTILLATE_BACKEND` | Windows and iPhone builds | Public HTTPS token-service URL built into the app. Leave unset only for private testing builds. On iPhone it is used only for Smart recommendations. |
| `ANTHROPIC_API_KEY` | Server | Enables Smart recommendations. Without it Smart mode reports "Not available" and recommendations stay on the device. |
| `DISTILLATE_SMART_MODEL` | Server | Claude model for Smart plans and rankings. Default `claude-haiku-5-5`. |
| `DISTILLATE_SMART_DAILY_LIMIT` / `DISTILLATE_SMART_GLOBAL_DAILY_LIMIT` | Server | Free Smart calls per client address per UTC day (default 100) and across all clients (default 20000). |
| `APPLE_DEVELOPMENT_TEAM` | iOS build | Apple signing team selection. May also be configured in Xcode. |

The origin check only stops other websites from using the service from a browser; any program can send an `Origin` header. Tokens are limited to the origin they were requested for, last one hour, and are rate-limited per client address. The rate limit is in memory, so it protects one server process. On a host that runs several instances, also turn on the host's own rate limiting. A leaked developer token lets someone use Distillate's Apple developer identity for catalog requests until it expires; it gives no access to anyone's Apple Music account. If abuse occurs, revoke the key in Apple Developer and set a new `.p8` on the server; no app update is needed. Keep the `.p8`, TLS keys and all server secrets out of Vite variables and application archives.

Local inference does not make Distillate work offline. Apple Music sign-in, catalog and library search, playlist writes and playback all need a network connection on every platform.

## Website

```sh
npm ci
npm run check
npm run build
npm test
npm start
```

Open `http://127.0.0.1:3000` for local use. Run `npm run dev` for development. For hosted testing behind an HTTPS reverse proxy, configure the web origin and forward requests to Next.js. Use an active Apple Music subscriber account and allow Apple's sign-in window.

## iPhone

1. In Apple Developer **Certificates, Identifiers & Profiles → Identifiers**, create or open the explicit App ID `com.warrenaf.distillate`. Enable **MusicKit** under **App Services**. The playback sample has a separate App ID. [Apple's MusicKit App Service instructions](https://developer.apple.com/help/account/services/musickit/)
2. Install Xcode, stable Rust and the physical-device target with `rustup target add aarch64-apple-ios`. Tauri's iOS tooling also requires XcodeGen and CocoaPods. The generated Xcode project is checked in. Pair and unlock the iPhone and enable Developer Mode. [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)
3. *Optional, website on iPhone Safari only.* The iPhone app does not need this step. To test the website from the phone, run the backend on a trusted HTTPS URL reachable from the phone. To use a private Wi-Fi network, issue a certificate for the Mac's private IP and trust its development CA on the iPhone. Stop any other Next development server in this checkout before running the command below. The command uses a certificate and key under the local Distillate TLS directory. Install only the CA's public `rootCA.pem` on the phone. In Settings, install the downloaded profile and enable full trust in **General → About → Certificate Trust Settings**. [mkcert iOS instructions](https://github.com/FiloSottile/mkcert#mobile-devices)

   ```sh
   lan_ip=$(ipconfig getifaddr en0)
   tls_dir="$HOME/Library/Application Support/DistillateTLS"
   # Issue once or when the LAN IP changes
   mkdir -p "$tls_dir"
   mkcert -cert-file "$tls_dir/lan.pem" -key-file "$tls_dir/lan-key.pem" "$lan_ip" localhost 127.0.0.1
   mkcert -CAROOT
   ./node_modules/.bin/next dev --hostname "$lan_ip" --port 3000 --experimental-https \
     --experimental-https-key "$tls_dir/lan-key.pem" --experimental-https-cert "$tls_dir/lan.pem"
   ```

4. On the Mac, use the team with the MusicKit-enabled App ID to build for the paired phone. Use Xcode's Devices and Simulators window to install the resulting debugging IPA. The build requires a development signing identity and a provisioning profile for the app and device.

   ```sh
   APPLE_DEVELOPMENT_TEAM=YOUR_TEAM_ID npm run tauri -- ios build --debug --target aarch64 --export-method debugging
   ```

   To compile and archive without signing, use `npm run tauri -- ios build --ci --debug --target aarch64 --no-sign --archive-only`. The archive appears under `src-tauri/gen/apple/build`. Start the build in the Tauri CLI. Opening the project and pressing Run directly does not start the Tauri options server that Xcode’s Build Rust Code phase needs. If the log mentions `cli-options-server.json`, use the Tauri build command above.

5. Open Distillate and connect Apple Music. No backend URL or access code is requested. Start a session and confirm the first recommendation loads. It reads the bundled model, so it also works with Wi-Fi off once Apple Music search results are available. Apple Music itself needs a connection. Try a catalog track and a library-only track. Listen through a track beyond its preview and to completion. Check pause, resume, seek, next track, tab changes, playlist selection, duplicate prevention, and persistence after force-closing and relaunching. Lock the phone during a track and confirm by listening that audio continues. Let the track finish while locked, then verify what happens on unlock. Confirm the system Music app still plays afterward.

Playback uses a native `ApplicationMusicPlayer`, with position and state sampled by the WebView. Recommendations run in a WebView worker, so playback continues while they are calculated. They do not run while iOS has suspended the app (phone locked or app in the background), so the app hands the native player the songs that follow before that happens: a request, queued songs, Up next, then local picks continuing the session, up to 15 songs (about an hour). The `upcoming` plugin command replaces everything after the current queue entry, and the queue is refreshed shortly after any change to Up next, the queue, settings or feedback. iOS plays through them by itself. When the app is active again, `snapshot` reports the key of the song playing; the app records the songs that played meanwhile as completed and makes the playing song current without restarting it. Songs skipped from the lock screen are recorded as completed, because the app can't observe them. After the queued songs run out, playback stops until the app is opened.

## Windows

Install Node.js 24, stable Rust with the MSVC target, Visual Studio Build Tools with **Desktop development with C++**, and the Microsoft Edge WebView2 runtime. Run the packaged installer for the compatibility test so the app uses its permanent `https://tauri.localhost` origin. [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) · [Windows installer types](https://v2.tauri.app/distribute/windows-installer/)

```powershell
npm.cmd ci
npm.cmd run tauri -- build --bundles nsis
```

The installer is under `src-tauri/target/release/bundle/nsis`. For a local debugging build use `--debug` and the corresponding `target/debug` path. For a Mac cross-build, install cargo-xwin, LLVM, LLD, NSIS and the `x86_64-pc-windows-msvc` Rust target, add the tool directories to PATH and run `npm run tauri -- build --runner cargo-xwin --target x86_64-pc-windows-msvc --bundles nsis`. The Mac cross-build writes the installer under `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis`. Run the installer on the Windows test machine. For a private LAN certificate, import only the public development CA into the test user’s **Trusted Root Certification Authorities** store before entering the server URL.

1. For a public build (`VITE_DISTILLATE_BACKEND` set) the app opens directly. For a private build, enter the trusted HTTPS backend and access code. Connect to Apple Music and verify the sign-in window opens, completes and returns to Distillate. Try your library, a catalog search and a playlist write.
2. Play a known subscription track past its preview length. Listen for audio, seek beyond the preview boundary, minimize the app, and confirm the next track starts at the end. An advancing playhead or successful sign-in alone cannot confirm protected playback.
3. Quit and relaunch to verify saved sessions, settings and favorites. Repeat the protected playback test in the website in Edge to distinguish an account or backend issue from a WebView2 issue.

Tauri uses the installed WebView2 runtime. Apple's web documentation covers MusicKit JS and developer tokens. It gives no compatibility guarantee for authentication and full protected playback in this embedded runtime. If the installed shell fails while Edge succeeds, capture the WebView2 version, Apple SDK error and failure stage before evaluating Electron against the same playback test. [Tauri WebView versions](https://tauri.app/reference/webview-versions/) · [MusicKit JS setup](https://js-cdn.music.apple.com/musickit/v3/docs/?path=/docs/get-started--page)

## Data and distribution

The shared storage boundary uses the existing IndexedDB database and preference keys. Installed apps use each WebView's persistent storage. Keep bundle identifiers and packaged origins stable across updates. Website and app data are per origin and installation. Cross-device sync or importing the existing browser's sessions would require a separate migration feature.

Before distributing, verify playback and persistence on the supported operating systems. Confirm lock-screen and hardware media controls on iOS and design any missing media command integration. Sign and provision the iOS app through the Apple developer team and test a TestFlight build before store submission. Sign the Windows installer and executable for public download or complete the Microsoft Store packaging checks. Replace the Tauri placeholder application icons with Distillate release icons.

The automated web suite mocks Apple Music, the inference worker and the Smart recommendations route. `node tests/smart-service.mjs` (part of `npm test`) runs the real route against a stand-in Anthropic API to check plans, updates, rule validation, the daily allowance, refunds after failures and input limits. `tests/smart-rules.mjs` checks how the local engine scores songs against session rules. The web smoke test covers the call policy: one plan per new direction, no calls for ratings, sliders or quick skips, Refresh up next with and without changes, and Up next surviving save and load. `node tests/local-inference.mjs` loads the real model in a Chrome or Edge worker. It compares vectors with the Node reference implementation and tests order, duplicates, caching, concurrent requests, cancellation, recovery after a failed download, and reload from the browser cache. After an iOS build, `node tests/native-smoke.mjs` checks the packaged frontend's authorization and playback flow using a mock Tauri bridge and the real bundled model. It fails if the app makes any request outside its own origin. For a standalone frontend test without rebuilding the archive, run `TAURI_ENV_PLATFORM=ios npm run native:build` first. The actual MusicKit service requires the signed app on an iPhone.

## Troubleshooting local recommendations

- **"The recommendation model could not load."** Check the console for the worker error. In a browser, confirm `/inference/worker.js`, `/inference/ort-wasm-simd-threaded.wasm` and `/inference/models/minilm/onnx/model_quantized.onnx` return 200. Then try again; a new worker starts. In an app, rebuild after `npm run inference:prepare` and confirm `dist-native/inference` exists.
- **Checksum mismatch during the build.** Delete `public/inference` and run `npm run inference:prepare` again.
- **Content Security Policy.** Tauri's CSP is currently `null`. If you add one, allow `worker-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'` and `connect-src 'self'` for the inference files, plus the Apple Music hosts. Apply the same rules to any website CSP.
- **Slow first recommendation on the website.** The first use downloads about 37 MB. Later visits load from the browser cache. Clearing site data removes it.
