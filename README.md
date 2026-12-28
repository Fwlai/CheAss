# cheass

A responsive chess analysis workspace, designed for Android phones and installable as a PWA. The regular app follows device orientation; fullscreen board mode can request landscape.

## Design goals

- The chessboard is the main interface. No dashboard, feeds or decorative panels.
- Touch, tap and drag are handled by Chessground; legal chess rules are handled by chess.js.
- Stockfish runs in a dedicated single-thread Web Worker, away from the UI thread.
- The app works offline after the first successful installation and engine asset cache.
- Board, Edit and PGN stay in one compact workspace.

## Development

```sh
npm install
npm run dev
```

The development and production scripts fetch the two upstream Stockfish 19 Lite single-thread files into `public/engine`. This avoids checking generated engine binaries into the source tree.

```sh
npm run check
npm run build
```

## Current functionality

- Legal moves, drag-and-drop and tap-to-move, check state and promotion selection.
- Undo/redo by move navigation, restart, board flip, FEN and PGN copy.
- Free-position editor: place, erase and move pieces, set side to move, castling rights, en-passant square and move counters.
- PGN import from text or file, ply-by-ply navigation, sequential game review and an evaluation graph.
- Move labels for Book (database match), Best, Excellent, Good, Inaccuracy, Mistake, Blunder and a conservative Missed Win heuristic.
- Expected-Points-based accuracy estimate, with the formula explicitly marked as an approximation rather than Chess.com CAPS2.
- Annotated PGN export with move grades and evaluation comments.
- Stockfish evaluation, MultiPV lines, best/alternative move arrows, depth and node display.
- Manual Lichess Opening Explorer lookup with W/D/L and popular continuations; it does not poll the API while moves are played.
- Installable PWA with an offline cache for the app, Stockfish and local opening names.

## Planned

See [docs/ROADMAP.md](docs/ROADMAP.md) for tactical motifs, deeper move-quality heuristics, local game storage, preferences and the future Telegram bot/Mini App.

## Third-party licenses

The application is licensed under GPL-3.0-only. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Offline openings

A compact set of Lichess opening names is prepared during build and precached with the app. It identifies the deepest known ECO/opening line for the current move sequence without a network request at runtime. The underlying opening-name dataset is CC0.
