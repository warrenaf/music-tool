# Session flow progress

## Scope

- Replace the initial dashboard with a music connection screen, then a four-action menu.
- Add full-page New Session, searchable Load Session, and How to Use screens.
- Share Direction and Settings controls between setup and the active dashboard. New Session offers Create. Active Direction offers Refresh. Settings offers explanations behind Info.
- Add Save and Exit to the active dashboard. Confirm before discarding unsaved work.
- Support session deletion through touch hold, right click, and the keyboard context-menu action, followed by confirmation.

## Implementation decisions

Keep navigation in React inside the shared web and Tauri dashboard. Reuse the existing session engine, IndexedDB data, player hooks, dialogs, and styling. Keep access and credential cleanup at the dashboard boundary. New Session reuses the most recent configuration as an editable starting point. Exit checks saved session state and configuration, excluding normal playhead movement. Native Apple Music account selection is controlled by iOS. Reconnecting in Distillate resets its own connection.

## Checkpoint

- [x] Inspected dashboard, player, session storage, and current smoke coverage.
- [x] Implement menu, connection, and session navigation.
- [x] Implement searchable saved sessions, gesture deletion, guide, and settings help.
- [x] Verified with `npm run check`, `npm run build`, `npm test`, and `node tests/native-smoke.mjs` after the iOS build. Coverage includes menu navigation, search, right-click and touch-hold deletion, save and exit, playback, responsive layout, and simulated native reauthorization.
- [x] Built, signed, installed, and launched the update on the paired iPhone. The smoke tests use simulated Apple Music and do not establish audible playback.

Implementation is in `app/dashboard.tsx`, `app/curator.tsx`, `app/configuration-panel.tsx`, `app/session-flow.tsx`, and `app/saved-sessions.tsx`. Both smoke tests now use the menu and standalone pages. Run the packaged frontend test after the Tauri CLI bundles the iOS assets. This checkpoint is complete. The workspace is on `integration/shared-platforms`. Run commands from `playlist-sorter` and preserve the existing changes in the worktree.
