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
- PGN: text/file import and navigation through every parsed mainline ply.
- Full-game sequential Stockfish review using one worker, EP-loss move labels, a white-perspective evaluation graph and annotated PGN export.
- Book tags for prefixes found in the local opening database; conservative Missed Win heuristic for a large lost winning edge.
- Lichess Opening Explorer loaded only on demand, with aggregate results and popular moves.
- Live evaluation, MultiPV 1-3, engine depth, nodes and best/alternative move arrows.
- PWA app shell with Home, Analysis, Games, Bots, More and Settings pages; navigation uses page-level Back controls rather than a persistent bottom bar.
- Local Stockfish bot opponents, custom bot profiles and a dedicated game screen.
- Guest game saves in local storage and authenticated cloud saves in Supabase `public.saved_games`, protected by per-user RLS policies; guest saves are copied to the account after sign-in.
- Supabase email/password sign-in and sign-up, with guest mode available when not signed in.
- Saved board theme, engine depth and MultiPV settings.
- Player-owned multi-premove queue with up to five queued moves, executed sequentially when legal.
- PWA app shell, engine and local opening data are included in the offline precache.

## Next implementation passes

1. **Move-quality depth:** implement carefully tested Brilliant/Great/Tricky criteria using candidate lines and material context; improve Missed Win confidence and opening-book coverage.
2. **Tactical layer:** engine-backed candidate threats plus clearly marked motifs (forks, pins, skewers, hanging pieces and mate threats).
3. **PGN fidelity:** preserve variations, comments and NAGs through import, review and export.
4. **Telegram:** a separate bot service that accepts a Chess.com username, fetches public games through supported interfaces, reviews selected games and sends concise reports. Keep the core analysis reusable and do not store Chess.com passwords or session cookies.
5. **Telegram Mini App:** a small quick-play board that shares the chess rules and game format with the PWA.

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
- PGN mainline review is implemented; complete variation/NAG/comment round-tripping still needs a dedicated pass.
- Bot opponents run locally against Stockfish; there is no live multiplayer matchmaking.
- Guest game saves are device-local. Cross-device sync requires signing in.
- Opening Explorer uses Lichess aggregate data and requires a connection; the local opening labels work offline.
- Book labels mean the played prefix matches the bundled opening dataset, not that every move is objectively best.
- Missed Win is a conservative in-house heuristic and not an official Chess.com label implementation.
