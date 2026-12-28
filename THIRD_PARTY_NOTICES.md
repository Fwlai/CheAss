# Third-party notices

## Stockfish.js 19
The browser engine uses the unmodified Stockfish.js 19.0.2 Lite single-threaded JavaScript and WebAssembly build.
- Project: https://github.com/nmrugg/stockfish.js
- License: GNU GPL version 3.0
- npm package: https://www.npmjs.com/package/stockfish
- The build downloads only the small `stockfish-19-lite-single.js` and matching `.wasm` file. It does not install or bundle the large full engine builds.

## Chessground
The chessboard interaction layer uses `@lichess-org/chessground` 10.5.0.
- Project: https://github.com/lichess-org/chessground
- License: GNU GPL version 3.0 or later
- It provides touch-friendly drag-and-drop, move animation, arrows and a small DOM-diffing board renderer.

## chess.js
- Project: https://github.com/jhlywa/chess.js
- License: BSD 2-Clause

## Lichess chess-openings dataset
The offline opening labels are derived from the Lichess chess-openings dataset (`a.tsv` through `e.tsv`).
- Project: https://github.com/lichess-org/chess-openings
- Data license: CC0 1.0 Public Domain Dedication
- The dataset is prepared into a compact JSON file during build and precached for offline use.

## Lichess Opening Explorer
The optional live opening lookup uses the public Lichess Opening Explorer API.
- API documentation: https://github.com/lichess-org/api
- The request is made only when the user explicitly opens the Explorer; responses are cached in memory to avoid repeated queries.

## Chess.com move-classification badges
The move-review interface uses Chess.com's published classification SVG artwork, mirrored from https://www.chess.com/bundles/web/images/color-icons/.
- Mirror repository: https://github.com/T145/chess-mcp/tree/main/web/public/badges
- Artwork remains the property of Chess.com; it is not covered by this project's license.
- The custom "Ingenious" badge in the mirror is intentionally not used because it is not official Chess.com artwork.
