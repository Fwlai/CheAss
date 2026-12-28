import { useEffect, useRef, useState } from 'react'
import { Chess, type PieceSymbol, type Square } from 'chess.js'
import { Chessground } from '@lichess-org/chessground'
import { ChessEngine } from '../lib/engine'
import type { BotProfile } from './lib/bots'

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

function legalDestinations(game: Chess) {
  const destinations = new Map<string, string[]>()
  for (const move of game.moves({ verbose: true })) {
    const current = destinations.get(move.from) ?? []
    current.push(move.to)
    destinations.set(move.from, current)
  }
  return destinations
}

function gameStatus(game: Chess) {
  if (game.isCheckmate()) return game.turn() === 'w' ? 'You are checkmated' : 'You win'
  if (game.isStalemate()) return 'Draw by stalemate'
  if (game.isThreefoldRepetition()) return 'Draw by repetition'
  if (game.isInsufficientMaterial()) return 'Draw by insufficient material'
  if (game.isDraw()) return 'Draw'
  if (game.isCheck()) return game.turn() === 'w' ? 'Your king is in check' : 'Bot is in check'
  return game.turn() === 'w' ? 'Your move' : 'Bot to move'
}

type Props = { bot: BotProfile; onExit: () => void }

export default function BotGame({ bot, onExit }: Props) {
  const [game, setGame] = useState(() => new Chess())
  const [engineReady, setEngineReady] = useState(false)
  const [thinking, setThinking] = useState(false)
  const [engineError, setEngineError] = useState(false)
  const boardRef = useRef<HTMLDivElement>(null)
  const groundRef = useRef<ReturnType<typeof Chessground> | null>(null)
  const engineRef = useRef<ChessEngine | null>(null)
  const gameRef = useRef(game)
  const thinkingRef = useRef(false)
  const engineReadyRef = useRef(false)
  const humanMoveRef = useRef<(from: string, to: string) => void>(() => undefined)

  gameRef.current = game
  engineReadyRef.current = engineReady

  useEffect(() => {
    const element = boardRef.current
    if (!element) return
    const api = Chessground(element, {
      fen: START_FEN,
      orientation: 'white',
      coordinates: true,
      animation: { enabled: true, duration: 130 },
      highlight: { lastMove: true, check: true },
      movable: {
        color: undefined,
        dests: new Map(),
        showDests: true,
        events: { after: (from: string, to: string) => humanMoveRef.current(from, to) },
      },
      selectable: { enabled: false },
      drawable: { enabled: false, visible: true },
    } as never)
    groundRef.current = api
    return () => {
      api.destroy()
      groundRef.current = null
    }
  }, [])

  useEffect(() => {
    const engine = new ChessEngine()
    engineRef.current = engine
    const offReady = engine.onReady(() => {
      setEngineReady(true)
      setEngineError(false)
    })
    const offBestMove = engine.onBestMove((uci) => {
      if (!thinkingRef.current) return
      if (!uci || uci === '(none)') {
        thinkingRef.current = false
        setThinking(false)
        return
      }
      const current = gameRef.current
      const next = new Chess(current.fen())
      try {
        next.move({
          from: uci.slice(0, 2) as Square,
          to: uci.slice(2, 4) as Square,
          ...(uci.length > 4 ? { promotion: uci[4] as PieceSymbol } : {}),
        })
        gameRef.current = next
        setGame(next)
      } catch {
        setEngineError(true)
      } finally {
        thinkingRef.current = false
        setThinking(false)
      }
    })
    const offError = engine.onError(() => {
      setEngineError(true)
      thinkingRef.current = false
      setThinking(false)
    })
    engine.start()
    return () => {
      offReady()
      offBestMove()
      offError()
      engine.dispose()
      engineRef.current = null
    }
  }, [])

  humanMoveRef.current = (from, to) => {
    const current = gameRef.current
    if (!engineReadyRef.current || thinkingRef.current || current.turn() !== 'w' || current.isGameOver()) return
    const next = new Chess(current.fen())
    try {
      next.move({ from: from as Square, to: to as Square, promotion: 'q' })
    } catch {
      return
    }
    gameRef.current = next
    setGame(next)
    if (!next.isGameOver()) {
      thinkingRef.current = true
      setThinking(true)
      engineRef.current?.analyze(next.fen(), bot.depth, 1)
    }
  }

  useEffect(() => {
    const api = groundRef.current
    if (!api) return
    const last = game.history({ verbose: true }).at(-1)
    const canMove = engineReady && !thinking && game.turn() === 'w' && !game.isGameOver()
    api.set({
      fen: game.fen(),
      orientation: 'white',
      turnColor: game.turn() === 'b' ? 'black' : 'white',
      check: game.isCheck() ? (game.turn() === 'b' ? 'black' : 'white') : false,
      lastMove: last ? [last.from, last.to] : [],
      highlight: { lastMove: true, check: true },
      movable: {
        color: canMove ? 'white' : undefined,
        dests: canMove ? legalDestinations(game) : new Map(),
        showDests: true,
        events: { after: (from: string, to: string) => humanMoveRef.current(from, to) },
      },
      selectable: { enabled: canMove },
    } as never)
  }, [game, engineReady, thinking])

  const startNewGame = () => {
    engineRef.current?.stop()
    thinkingRef.current = false
    setThinking(false)
    const next = new Chess()
    gameRef.current = next
    setGame(next)
    setEngineError(false)
  }

  const moves = game.history()
  const pairedMoves: { number: number; white: string; black: string }[] = []
  for (let index = 0; index < moves.length; index += 2) {
    pairedMoves.push({
      number: Math.floor(index / 2) + 1,
      white: moves[index],
      black: moves[index + 1] || '',
    })
  }
  const status = thinking ? bot.name + ' is thinking…' : !engineReady ? 'Starting Stockfish…' : gameStatus(game)
  const finished = game.isGameOver()

  return (
    <main className="bot-game-screen">
      <header className="bot-game-topbar">
        <button className="bot-back-button" onClick={onExit} aria-label="Back to bots">‹</button>
        <div className="bot-game-heading">
          <span className="bot-avatar large">{bot.name.slice(0, 1).toUpperCase()}</span>
          <div><strong>{bot.name}</strong><small>BOT · {bot.rating} EST.</small></div>
        </div>
        <button className="bot-restart-icon" onClick={startNewGame} aria-label="New game">↻</button>
      </header>
      <div className="bot-game-content">
        <div className="bot-game-board-column">
          <div className="bot-opponent-strip">
            <span className="bot-avatar">{bot.name.slice(0, 1).toUpperCase()}</span>
            <div><strong>{bot.name}</strong><small>Computer · {bot.rating}</small></div>
            <span className="bot-player-turn">{thinking ? 'Thinking' : game.turn() === 'b' && !finished ? 'To move' : ''}</span>
          </div>
          <div className="bot-game-board-frame"><div className="chessboard" ref={boardRef} /></div>
          <div className="bot-opponent-strip user-strip">
            <span className="bot-avatar user-avatar">Y</span>
            <div><strong>You</strong><small>White</small></div>
            <span className="bot-player-turn">{game.turn() === 'w' && !finished ? 'To move' : ''}</span>
          </div>
          <div className="bot-game-status">{status}</div>
          {engineError && <p className="bot-engine-error">Stockfish could not finish this move. Start a new game or return to the bot list.</p>}
        </div>
        <aside className="bot-game-side">
          <div className="bot-game-section-title">Game moves</div>
          {pairedMoves.length ? (
            <div className="bot-game-moves">
              {pairedMoves.map((pair) => (
                <div className="bot-game-move-row" key={pair.number}>
                  <span>{pair.number}.</span><strong>{pair.white}</strong><strong>{pair.black}</strong>
                </div>
              ))}
            </div>
          ) : <p className="bot-game-empty">Your game starts with the first move.</p>}
          <div className="bot-game-actions">
            <button className="bot-primary-action" onClick={startNewGame}>New game</button>
            <button className="bot-secondary-action" onClick={onExit}>Choose another bot</button>
          </div>
          {finished && <div className="bot-result">{game.isCheckmate() ? (game.turn() === 'b' ? 'You won this game.' : bot.name + ' won this game.') : 'The game is a draw.'}</div>}
        </aside>
      </div>
    </main>
  )
}
