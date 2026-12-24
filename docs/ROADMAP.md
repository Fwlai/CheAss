# cheass roadmap

## Product direction
- Minimal dark chess workspace, landscape-first and Android-installable.
- Board, Edit and PGN modes share one compact interface.
- Offline-capable after the first successful load and engine download.
- Future Telegram bot and Mini App integration should reuse the analysis core.

## Implemented in the first scaffold
- Legal chess moves using chess.js.
- Board interaction by tap/click, move list, undo and new game.
- FEN copy/load and a basic manual piece-placement editor.
- PGN text import and PGN copy.
- Stockfish 19 lite single-threaded WASM worker wiring.
- PWA manifest/service worker setup, GitHub Actions build and Render static-site blueprint.

## Next implementation passes
1. Validate build and engine loading on Android browsers; improve promotion UX, drag-and-drop and orientation handling.
2. Add move navigation, PGN file picker, variations/comments, and robust editor castling/en-passant/counters.
3. Add MultiPV, arrows, configurable engine resources, and cancellable analysis sessions.
4. Add per-move engine review, classifications and accuracy. Chess.com CAPS2 is proprietary, so any local accuracy score must be labelled as an approximation.
5. Add opening names and explorer data, tactical motif detection, evaluation graph and annotated PGN export.
6. Add IndexedDB game storage, settings, board/piece themes and sound controls.
7. Design a secure Telegram bot integration for public Chess.com game data and an optional quick-play Mini App.

## Notes
- Stockfish.js is GPL-3.0. Keep its license and source attribution available when distributing builds.
- The lite single-thread build is selected for mobile compatibility and does not require cross-origin isolation. It trades strength/speed for smaller download size.
- The PWA requests landscape orientation, but browser support for locking orientation varies.
