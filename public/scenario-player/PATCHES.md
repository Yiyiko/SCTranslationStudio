# Embedded ShinyScenarioViewer Patches

- **Upstream**: [AsaHikari/ShinyScenarioViewer](https://github.com/AsaHikari/ShinyScenarioViewer)
- **Pinned Commit**: `66e8d7607eb4380762420bc64a593f7898d586c1` (Release V1.1)
- **License**: GNU Affero General Public License v3.0 only (`./LICENSE`)

## Summary of Modifications for SC Translation Studio iframe Embedding
1. `scripts/Constants.js`: Allow `?assetBase=` URL query parameter to override `ASSET_PATH` and `DOWNLOADS_PATH` (defaults to `./assets` when run standalone).
2. `main.css` & `main.js`: Inject `@font-face` rules dynamically against `${ASSET_PATH}/fonts/...` and configure `PIXI.Loader` `crossOrigin = 'anonymous'` middleware for remote CORS asset mirrors.
3. `main.js`: Add `?embed=1` `postMessage` bridge (`sczh:ready`, `sczh:load`, `sczh:progress`, `sczh:awaitStart`, `sczh:started`, `sczh:track`, `sczh:ended`, `sczh:error`, `sczh:seek`, `sczh:patchText`, `sczh:control`, `sczh:volume`).
4. `scripts/TextPlayer.js` & `scripts/ScenarioPlayer.js`: Add `replaceContent()` / `replaceDisplayedText()` so live translation edits update the active dialogue box immediately without restarting playback.
5. `scripts/AdvPlayer.js`: Emit `'track'` events (including `hasVoice`), add `seekToTrack()`, `patchLineText()`, `applyControlPreset()`, `setMasterVolume()`, and `replayCurrentVoice()`.
6. `scripts/DebugController.js`: Add `getState()` and optional `onStateChange` callback to sync `F1`–`F4` recording toggles with the Studio host UI.
