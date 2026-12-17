# Upstream attribution and source map

This embedded scenario player and offline export engine builds on:
- **STARY (`AsaHikari`)** — original author of [`AsaHikari/ShinyScenarioViewer`](https://github.com/AsaHikari/ShinyScenarioViewer) (AGPL-3.0-only) and co-author of the `ShinyScenarioUpdateMonitor` listening approach.
- **ミナカゼ** — author of **闪耀色彩剧情工坊 (Shiny Scenario Workshop)**, contributing adaptive high-DPI `RenderQuality`, `CharacterFadeOrderFix`, `SelectListHitFix`, `PixiPointerCompat`, `SupportStillFallback`, audio/still stability fixes, the deterministic offline export architecture, and the game-update monitoring approach.
- **煉金術式** — maintainer of [`1Lianjinshushi/ShinyScenarioWorkshop`](https://github.com/1Lianjinshushi/ShinyScenarioWorkshop) and proposer of adopting the **GNU AGPL-3.0-only** open-source licensing model for community sharing and attribution.

Shiny Scenario Workshop is a modified distribution of
[`AsaHikari/ShinyScenarioViewer`](https://github.com/AsaHikari/ShinyScenarioViewer),
which is licensed under the GNU Affero General Public License version 3 only.
The upstream project provides the browser-based ADV player foundation used by
this project. The original project documentation is available
at [the upstream repository](https://github.com/AsaHikari/ShinyScenarioViewer).
The AGPLv3 license is included as `LICENSE`.

## Code derived from or built on ShinyScenarioViewer

The following areas originate in the upstream player or are modified versions
of upstream code. They must not be described as original work of this fork:

- `index.html`, `main.js`, and `main.css`: player entry point, startup flow,
  loading screen, canvas setup, scenario loading, and player UI styling.
- `scripts/`: the ADV playback engine, track scheduling, layers, text and log
  UI, audio playback, choices, effects, resource conversion, and related
  player modules. Many of these files have been modified in this fork.
- `lib/`: the browser libraries shipped by the upstream player. Their own
  licenses and preserved headers continue to apply; see
  `THIRD-PARTY-NOTICES.md`.
- Root player images such as the language selector, popup examples, screenshots,
  and tap-effect examples where retained from upstream.
- `remote-main.js` and `index.local-only.html`: fork-specific variants derived
  from the upstream player entry flow.

## Major additions in Shiny Scenario Workshop

The following areas were added for this fork, although they operate together
with and sometimes patch the upstream player:

- `app.html`, `app.js`, `app.css`, and `app-related.css`: the Chinese workshop
  UI for loading scenarios, translation/editing, resource management, the
  catalogue, and update logs.
- `serve-viewer.py`, `serve-viewer.ps1`, and `start-viewer.cmd`: the local application server, resource proxy/cache,
  launcher, and portable startup flow.
- CSV import, translation merge, autosave/edit mode, speaker-name archiving,
  related-story discovery, grouped CSV export, and title/classification logic.
- Local/remote asset fallback, cache inspection, missing-card-image handling,
  Produce-card movie replacement, and the portable runtime manifest.
- Catalogue metadata and the optional game-update listener. Only the listener
  program is included. Each user supplies their own session.
- `obs_controller.py` and `obs_export.py`: experimental video-export support.

This is a source-area map, not a claim that every line inside an “addition” is
independent of the upstream player. Integration code that calls or patches the
player remains part of a combined AGPLv3 work.

## Other projects and assets

- The optional local update listener uses a rewritten interception approach
  informed by [`biuuu/ShinyColors`](https://github.com/biuuu/ShinyColors), an
  MIT-licensed project. See `THIRD-PARTY-NOTICES.md`.
- JavaScript libraries under `lib/` retain their own license notices.
- Game names, graphics, audio, scenario data, and other game resources belong
  to their respective rights holders. They are not licensed by the AGPLv3 code
  license.
- Portable builds may contain a small fixed runtime set listed in
  `portable-runtime-assets.json`. Its inclusion does not grant redistribution
  rights; see `DISTRIBUTION-NOTICE.md` and `THIRD-PARTY-NOTICES.md`.

This project is unofficial and is not affiliated with or endorsed by
AsaHikari, Bandai Namco Entertainment, THE IDOLM@STER, or the game service.
