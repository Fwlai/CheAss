import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Chess, type Square, type Move } from 'chess.js'
import { ChessEngine, type EngineLine } from './lib/engine'
import { boardToFen, fenToBoard, PIECES, type PieceCode, squareAt } from './lib/positions'

type Mode = 'board' | 'edit' | 'pgn'
const GLYPHS: Record<string, string> = {
  K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙',
  k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟'
}
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

function formatScore(line: EngineLine | null) {
  if (!line) return '—'
  if (line.mate !== null) return `M${line.mate}`
  return `${line.score > 0 ? '+' : ''}${line.score.toFixed(2)}`
}

export default function App() {
  const [mode, setMode] = useState<Mode>('board')
  const [game, setGame] = useState(() => new Chess())
  const [fen, setFen] = useState(START)
  const [flipped, setFlipped] = useState(false)
  const [selected, setSelected] = useState<Square | null>(null)
  const [legalTargets, setLegalTargets] = useState<Square[]>([])
  const [lastMove, setLastMove] = useState<Move | null>(null)
  const [line, setLine] = useState<EngineLine | null>(null)
  const [bestMove, setBestMove] = useState('')
  const [engineStatus, setEngineStatus] = useState('Starting engine')
  const [depth, setDepth] = useState(14)
  const [pgnText, setPgnText] = useState('')
  const [pgnError, setPgnError] = useState('')
  const [editBoard, setEditBoard] = useState<(PieceCode | null)[][]>(() => fenToBoard(START))
  const [editTurn, setEditTurn] = useState<'w' | 'b'>('w')
  const [editPiece, setEditPiece] = useState<PieceCode | null>('P')
  const [editFen, setEditFen] = useState(START)
  const [historyIndex, setHistoryIndex] = useState(-1)
  const [historyMoves, setHistoryMoves] = useState<Move[]>([])
  const engineRef = useRef<ChessEngine | null>(null)

  const engine = useMemo(() => new ChessEngine(), [])
  const moves = game.history({ verbose: true })
  const board = game.board()

  useEffect(() => {
    engineRef.current = engine
    const offReady = engine.onReady(() => {
      setEngineStatus('Engine ready')
      engine.analyze(game.fen(), depth)
    })
    const offLine = engine.onLine((next) => setLine(next))
    const offBest = engine.onBestMove((move) => setBestMove(move))
    engine.start()
    return () => {
      offReady()
      offLine()
      offBest()
      engine.dispose()
      engineRef.current = null
    }
  }, [engine])

  useEffect(() => {
    if (mode === 'edit') return
    setFen(game.fen())
    setSelected(null)
    setLegalTargets([])
    setLine(null)
    setBestMove('')
    if (engineRef.current) {
      setEngineStatus('Analyzing')
      const timer = window.setTimeout(() => engineRef.current?.analyze(game.fen(), depth), 180)
      return () => window.clearTimeout(timer)
    }
  }, [game, depth, mode])

  const updateGame = useCallback((next: Chess) => {
    setGame(next)
    const history = next.history({ verbose: true })
    setHistoryMoves(history)
    setHistoryIndex(history.length - 1)
    setLastMove(history.at(-1) ?? null)
  }, [])

  const tryMove = (from: Square, to: Square) => {
    const next = new Chess(game.fen())
    try {
      const move = next.move({ from, to, promotion: 'q' })
      updateGame(next)
      setLastMove(move)
    } catch {
      const targets = game.moves({ square: to, verbose: true }).map((move) => move.to)
      if (targets.length) {
        setSelected(to)
        setLegalTargets(targets)
      } else {
        setSelected(null)
        setLegalTargets([])
      }
    }
  }

  const onSquare = (square: Square) => {
    if (mode === 'edit') {
      const row = 8 - Number(square[1])
      const col = square.charCodeAt(0) - 97
      setEditBoard((current) => current.map((rank, r) =>
        rank.map((piece, c) => r === row && c === col ? editPiece : piece)
      ))
      return
    }
    if (selected && legalTargets.includes(square)) {
      tryMove(selected, square)
      setSelected(null)
      setLegalTargets([])
      return
    }
    const piece = game.get(square)
    if (piece && piece.color === game.turn()) {
      setSelected(square)
      setLegalTargets(game.moves({ square, verbose: true }).map((move) => move.to))
    } else {
      setSelected(null)
      setLegalTargets([])
    }
  }

  const importFen = () => {
    try {
      const next = new Chess(editFen)
      updateGame(next)
      setMode('board')
      setPgnError('')
    } catch {
      setPgnError('Invalid FEN position')
    }
  }

  const applyEdit = () => {
    const position = boardToFen(editBoard, editTurn)
    setEditFen(position)
    try {
      const next = new Chess(position)
      updateGame(next)
      setMode('board')
      setPgnError('')
    } catch {
      setPgnError('This position is not accepted by chess.js. Adjust the pieces and try again.')
    }
  }

  const importPgn = () => {
    const next = new Chess()
    try {
      next.loadPgn(pgnText, { strict: false })
      updateGame(next)
      setMode('pgn')
      setPgnError('')
    } catch {
      setPgnError('Could not read this PGN. Check its syntax and try again.')
    }
  }

  const exportPgn = async () => {
    try { await navigator.clipboard.writeText(game.pgn()) } catch { setPgnError('Clipboard unavailable') }
  }

  const exportFen = async () => {
    try { await navigator.clipboard.writeText(game.fen()) } catch { setPgnError('Clipboard unavailable') }
  }

  const undo = () => {
    const next = new Chess(game.fen())
    next.undo()
    updateGame(next)
  }

  const reset = () => updateGame(new Chess())

  const displayRows = flipped ? [...board].reverse().map((row) => [...row].reverse()) : board
  const files = flipped ? 'hgfedcba' : 'abcdefgh'
  const ranks = flipped ? '12345678' : '87654321'

  const boardCells = displayRows.flatMap((rank, row) => rank.map((piece, col) => {
    const square = `${files[col]}${ranks[row]}` as Square
    const isLight = (square.charCodeAt(0) - 97 + Number(square[1])) % 2 === 0
    const isLast = lastMove?.from === square || lastMove?.to === square
    const isSelected = selected === square
    const isTarget = legalTargets.includes(square)
    return (
      <button
        key={square}
        className={`square ${isLight ? 'light' : 'dark'} ${isLast ? 'last' : ''} ${isSelected ? 'selected' : ''} ${isTarget ? 'target' : ''}`}
        onClick={() => onSquare(square)}
        aria-label={`${square} ${piece ? `${piece.color} ${piece.type}` : 'empty'}`}
      >
        {piece && <span className={piece.color === 'w' ? 'white-piece' : 'black-piece'}>{GLYPHS[piece.color === 'w' ? piece.type.toUpperCase() : piece.type]}</span>}
        {col === 0 && <small className="rank-label">{square[1]}</small>}
        {row === 7 && <small className="file-label">{square[0]}</small>}
        {isTarget && <i className={piece ? 'capture-dot' : 'move-dot'} />}
      </button>
    )
  }))

  const displayedMoves = historyMoves.length ? historyMoves : moves
  const movePairs: Move[][] = []
  for (let i = 0; i < displayedMoves.length; i += 2) movePairs.push(displayedMoves.slice(i, i + 2))

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">cheass<span>.</span></div>
        <nav className="mode-tabs">
          {(['board', 'edit', 'pgn'] as Mode[]).map((item) => (
            <button key={item} className={mode === item ? 'active' : ''} onClick={() => setMode(item)}>
              {item === 'board' ? 'Board' : item === 'edit' ? 'Edit' : 'PGN'}
            </button>
          ))}
        </nav>
        <div className="top-actions">
          <button title="Flip board" onClick={() => setFlipped((value) => !value)}>⇅</button>
          <button title="Copy FEN" onClick={exportFen}>FEN</button>
          <button title="Copy PGN" onClick={exportPgn}>PGN</button>
        </div>
      </header>

      <section className="workspace">
        <div className="board-zone">
          <div className="eval-track"><div className="eval-black" style={{ height: `${Math.max(4, Math.min(96, 50 - (line?.score ?? 0) * 8))}%` }} /></div>
          <div className="board-wrap">
            <div className="chessboard">{boardCells}</div>
            {bestMove && <div className="engine-hint">{bestMove.slice(0, 2)} → {bestMove.slice(2, 4)}</div>}
          </div>
        </div>

        <aside className="side-panel">
          <div className="panel-heading">
            <span>{mode === 'edit' ? 'Position editor' : mode === 'pgn' ? 'Game review' : 'Analysis'}</span>
            <span className={engineStatus === 'Engine ready' ? 'status ready' : 'status'}>{engineStatus}</span>
          </div>

          {mode === 'edit' ? (
            <div className="panel-content">
              <p className="muted">Choose a piece, then tap squares to place or remove it.</p>
              <div className="piece-palette">
                {PIECES.map((piece) => (
                  <button key={piece} className={editPiece === piece ? 'chosen' : ''} onClick={() => setEditPiece(piece)}>{GLYPHS[piece]}</button>
                ))}
                <button className={!editPiece ? 'chosen' : ''} onClick={() => setEditPiece(null)}>×</button>
              </div>
              <label className="field-label">Side to move</label>
              <select value={editTurn} onChange={(event) => setEditTurn(event.target.value as 'w' | 'b')}>
                <option value="w">White</option><option value="b">Black</option>
              </select>
              <button className="primary full" onClick={applyEdit}>Analyze position</button>
              <label className="field-label">FEN</label>
              <textarea value={editFen} onChange={(event) => setEditFen(event.target.value)} rows={3} />
              <button className="subtle full" onClick={importFen}>Load FEN</button>
            </div>
          ) : mode === 'pgn' ? (
            <div className="panel-content">
              <p className="muted">Paste a PGN game to load its moves and review the final position.</p>
              <textarea className="pgn-input" value={pgnText} onChange={(event) => setPgnText(event.target.value)} placeholder={'[Event "Casual Game"]\n\n1. e4 e5 2. Nf3 Nc6'} rows={8} />
              <button className="primary full" onClick={importPgn}>Load PGN</button>
              <div className="move-list">
                {movePairs.map((pair, index) => (
                  <div className="move-row" key={index}>
                    <span>{index + 1}.</span><button onClick={() => setPgnError('Move-by-move replay is coming in the next review pass.')}>{pair[0]?.san}</button><button onClick={() => setPgnError('Move-by-move replay is coming in the next review pass.')}>{pair[1]?.san ?? ''}</button>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="panel-content">
              <div className="eval-number">{formatScore(line)}</div>
              <div className="analysis-meta"><span>Depth {line?.depth ?? '—'}</span><span>Stockfish 19 · lite</span></div>
              <div className="best-line">
                <label>BEST LINE</label>
                <p>{line?.pv.slice(0, 7).join(' ') || 'Waiting for analysis…'}</p>
              </div>
              <label className="field-label">Engine depth</label>
              <input type="range" min="8" max="22" value={depth} onChange={(event) => setDepth(Number(event.target.value))} />
              <div className="action-grid">
                <button onClick={undo} disabled={!game.history().length}>Undo</button>
                <button onClick={reset}>New game</button>
              </div>
              <div className="move-list">
                <label className="field-label">MOVES</label>
                {movePairs.map((pair, index) => (
                  <div className="move-row" key={index}><span>{index + 1}.</span><span>{pair[0]?.san}</span><span>{pair[1]?.san ?? ''}</span></div>
                ))}
                {!movePairs.length && <p className="muted">No moves yet</p>}
              </div>
            </div>
          )}
          {pgnError && <p className="error">{pgnError}</p>}
          <footer className="panel-footer">LOCAL ANALYSIS · NO ACCOUNT REQUIRED</footer>
        </aside>
      </section>
    </main>
  )
}
