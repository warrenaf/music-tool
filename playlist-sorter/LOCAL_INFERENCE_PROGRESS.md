# Local inference progress

The existing worktree is preserved on integration/shared-platforms. Run commands from `playlist-sorter`.

## Status

- [x] Inspected Transformers.js 4.3.2, ONNX Runtime Web 1.31.0-dev (pinned by Transformers.js), the model cache, native entry, server inference route and platform notes.
- [x] Shared interface `lib/embeddings.ts` + single module worker `inference/worker.ts`. `lib/curator.ts` calls `embedTexts`. `/api/curate` and the empty `app/api/curate`, `app/api/tempo` folders are removed.
- [x] `scripts/prepare-inference.mjs` downloads the pinned model revision, verifies SHA-256, copies the WASM-only ORT runtime and license files, and builds the worker into ignored `public/inference`. It runs before `build` and `native:build`.
- [x] iOS opens without the backend login. Windows and website keep server token signing (`/api/developer-token`).
- [x] Public release mode (2026-12-06): with `DISTILLATE_ACCESS_CODE` unset the token service needs no code, reuses tokens per origin and rate-limits per client address; Windows builds with `VITE_DISTILLATE_BACKEND` skip the login screen. Covered by `tests/token-service.mjs` (part of `npm test`).
- [x] UI shows "Loading the recommendation model…" while the model loads (`onModelLoading`).
- [x] Tests: `npm run check`, `npm run build`, `npm test`, `node tests/local-inference.mjs`, `TAURI_ENV_PLATFORM=ios npm run native:build && node tests/native-smoke.mjs` all pass.
- [x] README, PLATFORMS.md and .env.example updated.
- [x] Signed iOS debug build (`src-tauri/gen/apple/build/arm64/Distillate.ipa`, 35 MB). Model, WASM runtime, worker and notices confirmed embedded in the app binary. Installed on "Andrews Phone" on 2026-12-06. Remote launch refused because the phone was locked.
- [ ] Windows installer build. `cargo-xwin` is not installed on this Mac (NSIS, LLD and the MSVC Rust target are).
- [ ] Manual on-device checks (below).

## Offline downloaded-music mode (goal set 2026-12-06)

Goal from the user: publish for others. Online, use the Apple Music catalog. Offline, use only the downloaded library, on iPhone and on Mac if possible. Windows and website stay online-only, because MusicKit JS only streams. They keep the hosted token server, because the `.p8` can't ship.

- [x] Swift `downloads` command (`MusicLibraryRequest`, `includeOnlyDownloadedContent`, songs + playlists with tracks). `authorize` succeeds offline when permission is granted. `load` falls back to a downloaded copy by title and artist.
- [x] `lib/downloads.ts`, plus offline branches in `lib/pool.ts` (`searchSources`, `searchCatalogSongs`, `sessionPool`). Playlist output reports that it needs a connection. Offline notice on the menu, New Session and the session screen.
- [x] `tests/native-smoke.mjs` offline scenario passes (prompt-only session, auto-advance, no `request` commands). Web smoke passes.
- [x] Swift changes compile. The signed debug build was installed on "Andrews Phone" on 2026-12-06. Remote launch was refused because the phone was locked.
- [ ] Real-device test: Airplane Mode with downloaded songs. Confirm `includeOnlyDownloadedContent`, playlist tracks, and offline playback of protected downloads.
- [ ] Mac native app. A new Tauri macOS target needs a Swift MusicKit bridge (Tauri desktop plugins are Rust, so it needs swift-rs or a similar binding). Not started.

## Decisions

- WASM, one thread, no proxy, in a dedicated module worker. No SharedArrayBuffer or COOP/COEP needed. No native iOS inference: no compatibility or performance problem was demonstrated.
- Use the WASM-only ORT bundle (`ort.wasm.min.mjs` + `ort-wasm-simd-threaded.wasm`, 14 MB) instead of the WebGPU/asyncify bundle (27 MB). Transformers.js itself avoids asyncify on Safari < 26 without WebGPU, which covers iPhone WKWebView.
- `env.localModelPath` must be a path (`/inference/models/`), not an absolute URL. An absolute URL breaks tokenizer loading ("this.tokenizer is not a function").
- Transformers.js keeps broken state after a failed model download. The worker flags load failures as fatal and the client terminates and replaces the worker, so the next request retries cleanly.
- Requests run one at a time in the worker. Cancellation rejects the caller immediately and the worker drops the result. Cancel IDs are only recorded for queued requests (no leak).
- Vector cache: LRU of 4,000 Float32Array entries (~6 MB). Batches of 12 are cached as they finish.
- `embedTexts` returns a rejected promise (not a sync throw) for an already-aborted signal.
- Settings → Energy unchanged (metadata tempo cues through the same model).

## Verification results (this Mac, Chrome, real model)

`node tests/local-inference.mjs`:
`{"coldMs":404,"warmCachedMs":1.6,"batch80Ms":550,"cachedReloadMs":292,"uiTicks":95,"maximumDifference":3.73e-8}`

- coldMs: new worker + model load + 5 texts, after a forced failed download (earlier Codex run measured 1041 ms for a fully cold 4-text batch).
- batch80Ms: 80 distinct song descriptions. cachedReloadMs: page reload, new worker, model downloads blocked, loaded from Cache API.
- uiTicks: a 10 ms UI timer kept firing (~95 of ~100 expected) during inference.
- Max difference vs Node CPU reference (the removed `/api/curate` implementation): 3.7e-8. Tolerance 1e-4.
- Covered: order, duplicates, normalization, cache repeat, parallel requests, abort, pre-aborted signal, failure recovery, no requests outside the app origin.
- Next production server serves `.wasm` as `application/wasm` and `.mjs` as JavaScript. Tauri 2.11 utils map `.mjs` to JavaScript and detect `.wasm` by content. Tauri CSP is `null`.
- `dist-native` scanned: no private keys, `.p8`, `.env` or signing code.

## Resume steps

Steps 1–3 are done. Continue at step 4.

1. Put cargo on PATH: `export PATH="$HOME/.rustup/toolchains/stable-aarch64-apple-darwin/bin:$PATH"`.
2. `APPLE_DEVELOPMENT_TEAM=4W5RS2V68W npm run tauri -- ios build --debug --target aarch64 --export-method debugging`
3. Confirm the inference assets exist in the built app, then install on "Andrews Phone" with `xcrun devicectl device install app --device 00008120-001C60A411EB401E <path to .ipa>`.
4. On the phone: launch (no backend screen expected), connect Apple Music, start a session, time the first recommendation, then turn on Airplane Mode with a track playing and request another song to confirm the bundled model still loads (catalog search will fail without network; that is expected). Confirm audio continues while recommendations compute.
5. Windows: install cargo-xwin (`cargo install cargo-xwin`) or build on Windows, then follow PLATFORMS.md.
