# cheass roadmap

## Product direction

A quiet, fast chess workspace for Android. Landscape is the primary layout; portrait remains usable but intentionally secondary. The board should dominate the screen and secondary tools stay in one compact panel.

## Working in the current build

- React + TypeScript + Vite PWA.
- Chessground board UI for low-DOM-diff rendering, touch interaction, drag-and-drop, arrows and editor placement.
- chess.js for legal chess, FEN and PGN parsing.
- Stockfish 19 Lite single-threaded WASM inside a Web Worker. The lighter model is chosen for small downloads and broad device compatibility; it does not require SharedArrayBuffer.
- Board: legal moves, tap/drag movement, promotion chooser, check/draw status, flip, undo/redo by move navigation and new game.
- Edit: free piece movement, place/erase tools, side to move, castling, en-passant and move counters, FEN load and analysis for valid positions.
- PGN: text/file import and navigation through every parsed ply.
- Live evaluation, MultiPV 1-3, engine depth and best/alternative move arrows.
- PWA app shell and engine files are included in the offline precache.

## Next implementation passes

1. **Game review:** analyze every position in a PGN, cache the result, add an evaluation graph and export annotated PGN.
2. **Move quality:** public Expected Points-loss classifications where possible; Brilliant/Great/Missed Win/Tricky require separate criteria. Accuracy remains explicitly an approximation because Chess.com's full CAPS2 formula is proprietary.
3. **Opening layer:** opening names and variation lookup, followed by a network-backed explorer with results/popularity and a small local cache.
4. **Tactical layer:** engine-backed candidate threats plus clearly marked heuristic motifs (forks, pins, skewers, hanging pieces and mate threats).
5. **Persistence and settings:** local IndexedDB game library, configurable board/pieces, sounds, engine resources and saved preferences.
6. **Telegram:** a separate bot service that accepts a Chess.com username, fetches public games through supported interfaces, reviews selected games and sends concise reports. Keep the core analysis reusable and do not store Chess.com passwords or session cookies.
7. **Telegram Mini App:** a small quick-play board that shares the chess rules and game format with the PWA.

## Performance guardrails

- Never run Stockfish on the main thread.
- Keep the default engine single-threaded on phones; do not require cross-origin isolation for the default build.
- Debounce position changes and cancel the previous search before starting another.
- Avoid rendering state for every animation frame or every raw UCI message.
- Keep optional opening/game databases out of the initial app bundle.

## Known boundaries

- PWA orientation is requested as landscape, but browsers can ignore the manifest hint.
- The lite Stockfish network is intentionally weaker than the full large network.
- Arbitrary editor positions can be arranged, but Stockfish/chess.js analysis requires a position they can parse.
- Chess.com accuracy is not reproduced exactly; CAPS2 is not fully public.
- PGN variations and comments need a later dedicated preservation pass.
