import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Chess, type Move, type PieceSymbol, type Square } from 'chess.js'
import { Chessground } from '@lichess-org/chessground'
import { ChessEngine, type EngineLine } from './lib/engine'
import { buildGameReview, classifyExpectedPointsLoss, type GameReview, type MoveGrade, type MoveReview } from './lib/review'
import { cachedExplorer, explorerKey, fetchExplorer, formatGameCount, outcomePercentages, type ExplorerData } from './lib/explorer'
import BotsDirectory from './BotsDirectory'
import BotGame from './src/BotGame'
import { createCustomBot, loadBotProfiles, persistBotProfiles, type BotProfile } from './src/lib/bots'
import { supabase } from './src/lib/supabase'
import '@lichess-org/chessground/assets/chessground.base.css'
import '@lichess-org/chessground/assets/chessground.cburnett.css'

type AppPage = 'welcome' | 'signin' | 'home' | 'analysis' | 'games' | 'bots' | 'settings' | 'profile' | 'play' | 'more' | 'bot-game'
type Mode = 'board' | 'edit' | 'pgn'
type EditorRole = 'king' | 'queen' | 'rook' | 'bishop' | 'knight' | 'pawn'
type PieceColor = 'white' | 'black'
type PendingPromotion = { from: string; to: string; color: PieceColor }
type OpeningInfo = { eco: string; name: string }
type OpeningRow = [string, string, string]
type ReviewPosition = { fen: string; turn: 'w' | 'b'; terminalWdl: [number, number, number] | null }
type ReviewSession = { active: boolean; positions: ReviewPosition[]; results: (EngineLine | null)[]; moves: Move[]; bookFlags: boolean[]; index: number; depth: number }
type PendingLiveReview = { ply: number; move: Move; afterFen: string; beforeLine: EngineLine }
type QueuedPremove = { from: string; to: string; promotion?: PieceSymbol }
type PremoveAdvice = { uci: string; san: string; score: number; legalCount: number; rankedCount: number; total: number }
type PremoveSearchScenario = { fen: string; legalUci: string[]; lines: EngineLine[] }
type PremoveSearchSession = { active: boolean; color: 'w' | 'b'; rootFen: string; scenarios: PremoveSearchScenario[]; index: number; lastLines: EngineLine[]; depth: number; multiPv: number; queueableUci: string[] }
type SavedGame = { id: string; title: string; pgn: string; created_at: string; moveCount: number }
type BoardTheme = 'green' | 'wood' | 'blue'

function readLocalSavedGames(): SavedGame[] {
  try {
    const parsed = JSON.parse(localStorage.getItem('cheass:saved-games:v1') || '[]') as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is SavedGame => Boolean(item) && typeof item === 'object' && typeof item.id === 'string' && typeof item.title === 'string' && typeof item.pgn === 'string').map((item) => ({ ...item, created_at: typeof item.created_at === 'string' ? item.created_at : new Date().toISOString(), moveCount: typeof item.moveCount === 'number' ? item.moveCount : 0 }))
  } catch { return [] }
}

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const GLYPHS: Record<string, string> = {
  K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙',
  k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟',
}
const ROLES: EditorRole[] = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn']
const ROLE_LETTERS: Record<EditorRole, string> = {
  king: 'K', queen: 'Q', rook: 'R', bishop: 'B', knight: 'N', pawn: 'P',
}

function replay(rootFen: string, moves: Move[], ply: number) {
  const next = new Chess(rootFen)
  for (const move of moves.slice(0, ply)) {
    next.move({ from: move.from, to: move.to, promotion: move.promotion })
  }
  return next
}

function legalDestinations(game: Chess) {
  const result = new Map<string, string[]>()
  for (const move of game.moves({ verbose: true })) {
    const current = result.get(move.from) ?? []
    current.push(move.to)
    result.set(move.from, current)
  }
  return result
}

function premovePosition(game: Chess, queue: QueuedPremove[], color: 'w' | 'b') {
  const withTurn = (fen: string) => {
    const fields = fen.split(' ')
    fields[1] = color
    fields[3] = '-'
    return new Chess(fields.join(' '))
  }
  let position = withTurn(game.fen())
  for (const premove of queue) {
    position.move({ from: premove.from as Square, to: premove.to as Square, promotion: premove.promotion ?? 'q' })
    position = withTurn(position.fen())
  }
  return position
}

function moveToUci(move: Move) {
  return move.from + move.to + (move.promotion ?? '')
}

function scoreForPremove(line: EngineLine, fen: string, color: 'w' | 'b') {
  const sideToMove = fen.split(' ')[1] === 'b' ? 'b' : 'w'
  const perspective = sideToMove === color ? 1 : -1
  if (line.mate !== null) return line.mate * perspective > 0 ? 20 : -20
  return Math.max(-20, Math.min(20, line.score * perspective))
}

function rankPremoveScenarios(
  scenarios: PremoveSearchScenario[],
  color: 'w' | 'b',
  rootFen: string,
  queueableUci: string[],
): PremoveAdvice[] {
  const root = new Chess(rootFen)
  const usableScenarios = scenarios.filter((scenario) => {
    try { return new Chess(scenario.fen).turn() === color } catch { return false }
  })
  if (!usableScenarios.length || root.turn() === color) return []

  // Only recommend moves that the board can actually accept as a premove now.
  const queueable = new Set(queueableUci)
  const candidates = new Set<string>()
  for (const scenario of usableScenarios) {
    for (const line of scenario.lines) {
      const uci = line.pv[0]?.slice(0, 5)
      if (uci && queueable.has(uci)) candidates.add(uci)
    }
  }

  const ranked: PremoveAdvice[] = []
  for (const uci of candidates) {
    const scores: number[] = []
    let legalCount = 0
    let rankedCount = 0
    let san = ''

    for (const scenario of usableScenarios) {
      const legal = scenario.legalUci.includes(uci)
      if (legal) legalCount += 1

      const candidateLine = scenario.lines.find((line) => line.pv[0]?.slice(0, 5) === uci)

      if (legal && candidateLine) {
        rankedCount += 1
        scores.push(scoreForPremove(candidateLine, scenario.fen, color))
      } else if (legal) {
        const discoveredScores = scenario.lines.map((line) => scoreForPremove(line, scenario.fen, color))
        scores.push(discoveredScores.length ? Math.min(...discoveredScores) - 0.8 : -4)
      } else {
        // If a move becomes illegal after the reply, it is cancelled and the player keeps their turn.
        const fallback = scenario.lines.find((line) => line.multipv === 1) ?? scenario.lines[0]
        scores.push(fallback ? scoreForPremove(fallback, scenario.fen, color) : -4)
      }

      if (!san && legal) {
        try {
          const position = new Chess(scenario.fen)
          const move = position.move({
            from: uci.slice(0, 2) as Square,
            to: uci.slice(2, 4) as Square,
            ...(uci.length > 4 ? { promotion: uci[4] as PieceSymbol } : {}),
          })
          if (move.color === color) san = move.san
        } catch { /* Another opponent reply may make this premove legal. */ }
      }
    }

    if (!san || !scores.length) continue
    const average = scores.reduce((sum, score) => sum + score, 0) / scores.length
    const worst = Math.min(...scores)
    const legalCoverage = legalCount / usableScenarios.length
    const robustScore = average * 0.58 + worst * 0.42 + (legalCoverage - 0.7) * 0.35
    ranked.push({ uci, san, score: robustScore, legalCount, rankedCount, total: usableScenarios.length })
  }

  return ranked
    .sort((a, b) => b.score - a.score || b.legalCount - a.legalCount || b.rankedCount - a.rankedCount)
    .slice(0, 3)
}

function lineToSan(fen: string, pv: string[]) {
  const position = new Chess(fen)
  const san: string[] = []
  for (const uci of pv) {
    try {
      const move = position.move({
        from: uci.slice(0, 2) as Square,
        to: uci.slice(2, 4) as Square,
        ...(uci.length > 4 ? { promotion: uci[4] as PieceSymbol } : {}),
      })
      san.push(move.san)
    } catch {
      break
    }
  }
  return san.join(' ')
}

function compactNodes(value = 0) {
  if (value >= 1_000_000) return (value / 1_000_000).toFixed(1) + 'M'
  if (value >= 10_000) return Math.round(value / 1_000) + 'k'
  return String(value)
}

function scoreLabel(line: EngineLine | undefined, turn: 'w' | 'b') {
  if (!line) return '—'
  const perspective = turn === 'b' ? -1 : 1
  if (line.mate !== null) {
    const mate = line.mate * perspective
    return (mate > 0 ? '+' : '−') + 'M' + Math.abs(mate)
  }
  const score = line.score * perspective
  return (score > 0 ? '+' : '') + score.toFixed(2)
}

function engineArrow(line: EngineLine, brush: 'blue' | 'red' | 'green' | 'paleGrey' | 'orange') {
  const uci = line.pv[0]
  if (!uci || uci.length < 4) return null
  return { orig: uci.slice(0, 2), dest: uci.slice(2, 4), brush }
}

function threatenedSquares(game: Chess) {
  const threats: string[] = []
  const files = 'abcdefgh'
  game.board().forEach((row, rowIndex) => row.forEach((piece, fileIndex) => {
    if (!piece || piece.type === 'k') return
    const square = (files[fileIndex] + (8 - rowIndex)) as Square
    const attackers = game.attackers(square, piece.color === 'w' ? 'b' : 'w').length
    const defenders = game.attackers(square, piece.color).length
    if (attackers > defenders) threats.push(square)
  }))
  return threats
}

function expectedPoints(line: EngineLine, result: 'win' | 'loss') {
  if (line.wdl) {
    const [win, draw, loss] = line.wdl
    return (result === 'win' ? win : loss) / 1000 + draw / 2000
  }
  const sideToMoveExpected = line.mate !== null
    ? (line.mate > 0 ? 0.99 : line.mate < 0 ? 0.01 : 0.5)
    : 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, line.score)) / 1.65))
  return result === 'win' ? sideToMoveExpected : 1 - sideToMoveExpected
}

function accuracyFromMoves(moves: (MoveReview | null)[], color: 'w' | 'b') {
  const losses = moves.filter((move) => move?.color === color && move.expectedPointsLoss !== null).map((move) => move!.expectedPointsLoss as number)
  if (!losses.length) return null
  return Math.round(Math.max(0, Math.min(1, 1 - losses.reduce((sum, loss) => sum + loss, 0) / losses.length)) * 100)
}

function estimateGameElo(accuracy: number | null, ratedMoves: number) {
  if (accuracy === null || ratedMoves < 4) return null
  const anchors = [[0, 100], [40, 400], [50, 600], [60, 850], [70, 1150], [80, 1550], [90, 2050], [95, 2350], [98, 2650], [100, 2850]]
  for (let index = 1; index < anchors.length; index += 1) {
    const [lowAccuracy, lowElo] = anchors[index - 1]
    const [highAccuracy, highElo] = anchors[index]
    if (accuracy <= highAccuracy) return Math.round(lowElo + (accuracy - lowAccuracy) / (highAccuracy - lowAccuracy) * (highElo - lowElo))
  }
  return 2850
}

function terminalWdl(game: Chess): [number, number, number] | null {
  if (game.isCheckmate()) return [0, 0, 1000]
  if (game.isDraw()) return [0, 1000, 0]
  return null
}

function gradeBadgePath(grade: MoveGrade): string | null {
  const files: Partial<Record<MoveGrade, string>> = {
    Best: 'best', Brilliant: 'brilliant', Excellent: 'excellent', Good: 'good',
    Inaccuracy: 'inaccuracy', Mistake: 'mistake', Blunder: 'blunder',
    Book: 'book', 'Missed Win': 'missed-win',
  }
  const file = files[grade]
  return file ? `/badges/classification-${file}.svg` : null
}

function GradeBadge({ grade, className = '' }: { grade: MoveGrade; className?: string }) {
  const src = gradeBadgePath(grade)
  return src ? <img className={className} src={src} alt={grade} title={grade} /> : null
}

function statusFor(game: Chess) {
  if (game.isCheckmate()) return 'Checkmate'
  if (game.isStalemate()) return 'Stalemate'
  if (game.isThreefoldRepetition()) return 'Threefold repetition'
  if (game.isInsufficientMaterial()) return 'Draw by insufficient material'
  if (game.isDraw()) return 'Draw'
  if (game.isCheck()) return game.turn() === 'w' ? 'White in check' : 'Black in check'
  return game.turn() === 'w' ? 'White to move' : 'Black to move'
}


function PlayerModeControl({
  kind,
  label,
  enabled,
  expanded,
  selectedColor,
  count,
  onToggle,
  onSelect,
}: {
  kind: 'premove-action' | 'autoplay-player-control'
  label: string
  enabled: boolean
  expanded: boolean
  selectedColor: 'w' | 'b'
  count?: number
  onToggle: () => void
  onSelect: (color: 'w' | 'b') => void
}) {
  return (
    <div className={`player-mode-control ${kind} ${enabled ? 'active' : ''} ${expanded ? 'expanded' : ''} ${count ? 'has-queue' : ''}`}>
      <button type="button" className="player-mode-trigger" aria-expanded={expanded} aria-pressed={enabled} onClick={onToggle}>
        <span>{label}</span>
        {(enabled || Boolean(count)) && <small className="player-mode-selected">{selectedColor === 'w' ? 'W' : 'B'}</small>}
        {Boolean(count) && <small className="player-mode-count">{count}</small>}
      </button>
      <div className="player-mode-choices" aria-hidden={!expanded}>
        <button type="button" className={`player-side-choice white ${selectedColor === 'w' ? 'selected' : ''}`} aria-label={`Choose White for ${label}`} disabled={!expanded} onClick={() => onSelect('w')}>♙</button>
        <button type="button" className={`player-side-choice black ${selectedColor === 'b' ? 'selected' : ''}`} aria-label={`Choose Black for ${label}`} disabled={!expanded} onClick={() => onSelect('b')}>♟</button>
      </div>
    </div>
  )
}

function NavIcon({ name }: { name: string }) {
  const common = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true as const }
  if (name === 'home') return <svg {...common}><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /></svg>
  if (name === 'analysis') return <svg {...common}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M3 15h18M9 3v18M15 3v18" /></svg>
  if (name === 'games') return <svg {...common}><path d="M4 5h16M4 12h16M4 19h16M7 3 4 5l3 2M17 10l3 2-3 2" /></svg>
  if (name === 'bots') return <svg {...common}><rect x="4" y="7" width="16" height="14" rx="3" /><path d="M12 3v4M9 13h.01M15 13h.01M9 17h6M2 12h2M20 12h2" /></svg>
  return <svg {...common}><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></svg>
}


function BoardActionIcon({ name }: { name: 'undo' | 'redo' | 'restart' | 'flip' | 'fullscreen' | 'panel' }) {
  const paths: Record<typeof name, ReactNode> = {
    undo: <><path d="M9 14 4 9l5-5" /><path d="M4 9h9a7 7 0 0 1 0 14h-2" /></>,
    redo: <><path d="m15 4 5 5-5 5" /><path d="M20 9h-9a7 7 0 0 0 0 14h2" /></>,
    restart: <><path d="M20 7v5h-5" /><path d="M20 12a8 8 0 1 0 1 4" /></>,
    flip: <><path d="M4 8h16M4 8l3-3M4 8l3 3" /><path d="M20 16H4m16 0-3-3m3 3-3 3" /></>,
    fullscreen: <><path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5" /></>,
    panel: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M14 4v16" /></>,
  }
  return <svg className="board-action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}

export default function App() {
  const [page, setPageState] = useState<AppPage>('welcome')
  const setPage = (nextPage: AppPage) => {
    if (nextPage === page) return
    window.history.pushState({ cheassPage: nextPage }, '', window.location.href)
    setPageState(nextPage)
  }
  const [authNotice, setAuthNotice] = useState('')
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin')
  const [authEmail, setAuthEmail] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [authLoading, setAuthLoading] = useState(false)
  const [authUser, setAuthUser] = useState<{ id: string; email?: string } | null>(null)
  const [bots, setBots] = useState<BotProfile[]>(() => loadBotProfiles())
  const [selectedBot, setSelectedBot] = useState<BotProfile | null>(null)
  const [savedGames, setSavedGames] = useState<SavedGame[]>(() => readLocalSavedGames())
  const [boardTheme, setBoardTheme] = useState<BoardTheme>(() => {
    try { const saved = localStorage.getItem('cheass:board-theme'); return saved === 'wood' || saved === 'blue' ? saved : 'green' } catch { return 'green' }
  })
  const [mode, setMode] = useState<Mode>('board')
  const [panelOpen, setPanelOpen] = useState(() => !window.matchMedia('(orientation: landscape) and (hover: none) and (pointer: coarse)').matches)
  const [game, setGame] = useState(() => new Chess())
  const [rootFen, setRootFen] = useState(START_FEN)
  const [moveHistory, setMoveHistory] = useState<Move[]>([])
  const [cursor, setCursor] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [depth, setDepth] = useState(() => { try { const saved = Number(localStorage.getItem('cheass:engine-depth')); return Number.isFinite(saved) && saved >= 8 && saved <= 20 ? saved : 14 } catch { return 14 } })
  const [toolsOpen, setToolsOpen] = useState(false)
  const [autoPlay, setAutoPlay] = useState(false)
  const [autoElo, setAutoElo] = useState(1200)
  const [autoPlayColor, setAutoPlayColor] = useState<'w' | 'b'>('b')
  const [autoPlayPickerOpen, setAutoPlayPickerOpen] = useState(false)
  const [premoveEnabled, setPremoveEnabled] = useState(false)
  const [premoveColor, setPremoveColor] = useState<'w' | 'b'>('w')
  const [premovePickerOpen, setPremovePickerOpen] = useState(false)
  const [premoveQueue, setPremoveQueue] = useState<QueuedPremove[]>([])
  const [premoveAdvice, setPremoveAdvice] = useState<PremoveAdvice[]>([])
  const [premoveSearchProgress, setPremoveSearchProgress] = useState<{ done: number; total: number } | null>(null)
  const [botThinking, setBotThinking] = useState(false)
  const [threatSquares, setThreatSquares] = useState<string[]>([])
  const [multiPv, setMultiPv] = useState(() => { try { const saved = Number(localStorage.getItem('cheass:engine-lines')); return Number.isInteger(saved) && saved >= 1 && saved <= 3 ? saved : 2 } catch { return 2 } })
  const [engineLines, setEngineLines] = useState<EngineLine[]>([])
  const [engineStatus, setEngineStatus] = useState('Loading engine')
  const [pgnText, setPgnText] = useState('')
  const [error, setError] = useState('')
  const [pendingPromotion, setPendingPromotion] = useState<PendingPromotion | null>(null)
  const [opening, setOpening] = useState<OpeningInfo | null>(null)
  const [gameReview, setGameReview] = useState<GameReview | null>(null)
  const [liveMoveGrades, setLiveMoveGrades] = useState<(MoveReview | null)[]>([])
  const [reviewing, setReviewing] = useState(false)
  const [reviewProgress, setReviewProgress] = useState<{ done: number; total: number } | null>(null)
  const [explorerOpen, setExplorerOpen] = useState(false)
  const [explorerData, setExplorerData] = useState<ExplorerData | null>(null)
  const [explorerDataKey, setExplorerDataKey] = useState('')
  const [explorerLoading, setExplorerLoading] = useState(false)
  const [explorerError, setExplorerError] = useState('')
  const [pgnHeaders, setPgnHeaders] = useState<Record<string, string>>({})
  const [pgnComments, setPgnComments] = useState<{ fen: string; comment: string }[]>([])
  const [editorFen, setEditorFen] = useState(START_FEN)
  const [editorRole, setEditorRole] = useState<EditorRole>('queen')
  const [editorColor, setEditorColor] = useState<PieceColor>('white')
  const [deleteMode, setDeleteMode] = useState(false)
  const [placeMode, setPlaceMode] = useState(false)

  const boardRef = useRef<HTMLDivElement>(null)
  const groundRef = useRef<ReturnType<typeof Chessground> | null>(null)
  const engineRef = useRef<ChessEngine | null>(null)
  const engineLinesRef = useRef<EngineLine[]>([])
  const engineLinesFenRef = useRef('')
  const pendingLiveReviewRef = useRef<PendingLiveReview | null>(null)
  const botEngineRef = useRef<ChessEngine | null>(null)
  const autoPlayRef = useRef(autoPlay)
  const autoEloRef = useRef(autoElo)
  const autoPlayColorRef = useRef<'w' | 'b'>(autoPlayColor)
  const botThinkingRef = useRef(false)
  const humanColorRef = useRef<'w' | 'b' | null>('w')
  const botSuggestionModeRef = useRef(false)
  const premoveEnabledRef = useRef(premoveEnabled)
  const premoveQueueRef = useRef<QueuedPremove[]>([])
  const premoveColorRef = useRef<'w' | 'b'>(premoveColor)
  const premoveAnalysisRef = useRef<PremoveSearchSession | null>(null)
  const premoveScenarioCacheRef = useRef<Map<string, EngineLine[]>>(new Map())
  const premoveAdviceFenRef = useRef('')
  const premoveExecutionTimerRef = useRef<ReturnType<typeof window.setTimeout> | null>(null)
  const makeMoveRef = useRef<(from: string, to: string, promotion?: PieceSymbol, preserveBestArrow?: boolean, fromPremove?: boolean, beforeLineOverride?: EngineLine) => void>(() => undefined)
  const mainShapesRef = useRef<unknown[]>([])
  const botArrowRef = useRef<unknown | null>(null)
  const lastBotMoveRef = useRef<{ from: string; to: string } | null>(null)
  const gameRef = useRef(game)
  const rootFenRef = useRef(rootFen)
  const movesRef = useRef(moveHistory)
  const cursorRef = useRef(cursor)
  const modeRef = useRef(mode)
  const flippedRef = useRef(flipped)
  const editorFenRef = useRef(editorFen)
  const fenRef = useRef(game.fen())
  const depthRef = useRef(depth)
  const multiPvRef = useRef(multiPv)
  const openingsRef = useRef<Map<string, OpeningInfo> | null>(null)
  const openingsPromiseRef = useRef<Promise<Map<string, OpeningInfo>> | null>(null)
  const reviewSessionRef = useRef<ReviewSession | null>(null)
  const explorerAbortRef = useRef<AbortController | null>(null)
  const onGroundMoveRef = useRef<(from: string, to: string) => void>(() => undefined)

  useEffect(() => {
    if (!supabase) return
    let active = true
    void supabase.auth.getSession().then(({ data }) => {
      if (!active) return
      const user = data.session?.user
      setAuthUser(user ? { id: user.id, email: user.email } : null)
      if (user) setPageState('home')
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const user = session?.user
      setAuthUser(user ? { id: user.id, email: user.email } : null)
      if (event === 'SIGNED_IN') setPageState('home')
    })
    return () => { active = false; subscription.unsubscribe() }
  }, [])

  useEffect(() => { persistBotProfiles(bots) }, [bots])

  useEffect(() => {
    const themes: Record<BoardTheme, { light: string; dark: string }> = {
      green: { light: '#dce2d2', dark: '#7e957d' },
      wood: { light: '#e5c7a2', dark: '#a06b44' },
      blue: { light: '#dce5ee', dark: '#7894b4' },
    }
    document.documentElement.style.setProperty('--light-square', themes[boardTheme].light)
    document.documentElement.style.setProperty('--dark-square', themes[boardTheme].dark)
    try { localStorage.setItem('cheass:board-theme', boardTheme) } catch { /* settings remain active for this session */ }
  }, [boardTheme])

  useEffect(() => {
    try {
      localStorage.setItem('cheass:engine-depth', String(depth))
      localStorage.setItem('cheass:engine-lines', String(multiPv))
    } catch { /* settings remain active for this session */ }
  }, [depth, multiPv])

  useEffect(() => {
    if (!authUser || !supabase) {
      setSavedGames(readLocalSavedGames())
      return
    }
    let active = true
    void (async () => {
      const localGames = readLocalSavedGames()
      let unsyncedLocalGames: SavedGame[] = []
      if (localGames.length) {
        const { data: existing, error: existingError } = await supabase.from('saved_games').select('pgn')
        if (!active) return
        if (existingError) {
          unsyncedLocalGames = localGames
        } else {
          const known = new Set((existing ?? []).map((item) => item.pgn))
          const pending = localGames.filter((item) => !known.has(item.pgn))
          if (pending.length) {
            const { error: syncError } = await supabase.from('saved_games').insert(pending.map((item) => ({ user_id: authUser.id, title: item.title, pgn: item.pgn })))
            if (syncError) unsyncedLocalGames = pending
            else { try { localStorage.removeItem('cheass:saved-games:v1') } catch { /* local copy can remain */ } }
          } else {
            try { localStorage.removeItem('cheass:saved-games:v1') } catch { /* local copy can remain */ }
          }
        }
      }
      const { data, error: loadError } = await supabase.from('saved_games').select('id,title,pgn,created_at').order('created_at', { ascending: false })
      if (!active) return
      if (loadError || !data) { if (unsyncedLocalGames.length) setSavedGames(unsyncedLocalGames); return }
      const rows: SavedGame[] = data.map((item) => {
        let moveCount = 0
        try { const parsed = new Chess(); parsed.loadPgn(item.pgn); moveCount = parsed.history().length } catch { /* keep malformed legacy entries visible */ }
        return { id: item.id, title: item.title, pgn: item.pgn, created_at: item.created_at, moveCount }
      })
      const cloudPgns = new Set(rows.map((item) => item.pgn))
      setSavedGames([...rows, ...unsyncedLocalGames.filter((item) => !cloudPgns.has(item.pgn))])
    })()
    return () => { active = false }
  }, [authUser?.id])

  useEffect(() => {
    if (authUser) return
    try { localStorage.setItem('cheass:saved-games:v1', JSON.stringify(savedGames)) } catch { /* browser storage may be full */ }
  }, [savedGames, authUser])

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const previous = (event.state as { cheassPage?: AppPage } | null)?.cheassPage
      setPageState(previous ?? 'home')
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  useEffect(() => {
    const telegram = (window as Window & {
      Telegram?: { WebApp?: {
        ready?: () => void
        expand?: () => void
        disableVerticalSwipes?: () => void
        viewportHeight?: number
        viewportStableHeight?: number
        onEvent?: (event: string, callback: () => void) => void
        offEvent?: (event: string, callback: () => void) => void
        BackButton?: {
          show: () => void
          hide: () => void
          onClick: (callback: () => void) => void
          offClick: (callback: () => void) => void
        }
      } }
    }).Telegram?.WebApp
    if (!telegram) return
    telegram.ready?.()
    telegram.expand?.()
    telegram.disableVerticalSwipes?.()
    const backButton = telegram.BackButton
    const syncViewport = () => {
      const height = telegram.viewportStableHeight ?? telegram.viewportHeight ?? window.innerHeight
      document.documentElement.style.setProperty('--tg-viewport-height', height + 'px')
    }
    syncViewport()
    telegram.onEvent?.('viewportChanged', syncViewport)
    const handleTelegramBack = () => {
      if (window.history.state?.cheassPage) window.history.back()
      else setPageState('home')
    }
    if (page === 'home' || page === 'welcome') backButton?.hide()
    else backButton?.show()
    backButton?.onClick(handleTelegramBack)
    return () => {
      backButton?.offClick(handleTelegramBack)
      telegram.offEvent?.('viewportChanged', syncViewport)
    }
  }, [page])

  gameRef.current = game
  rootFenRef.current = rootFen
  movesRef.current = moveHistory
  cursorRef.current = cursor
  modeRef.current = mode
  autoPlayRef.current = autoPlay
  autoEloRef.current = autoElo
  autoPlayColorRef.current = autoPlayColor
  premoveEnabledRef.current = premoveEnabled
  premoveColorRef.current = premoveColor
  premoveQueueRef.current = premoveQueue
  botThinkingRef.current = botThinking
  flippedRef.current = flipped

  useEffect(() => {
    const phoneLandscape = window.matchMedia('(orientation: landscape) and (hover: none) and (pointer: coarse)')
    const syncPanel = () => setPanelOpen(modeRef.current === 'board' ? !phoneLandscape.matches : true)
    phoneLandscape.addEventListener('change', syncPanel)
    return () => phoneLandscape.removeEventListener('change', syncPanel)
  }, [])
  editorFenRef.current = editorFen
  fenRef.current = mode === 'edit' ? editorFen : game.fen()
  depthRef.current = depth
  multiPvRef.current = multiPv

  const gameFen = game.fen()
  const premovePlanningActive = premoveEnabled || premoveQueue.length > 0
  const previousMoveSquares = cursor > 0 ? [moveHistory[cursor - 1].from, moveHistory[cursor - 1].to] : []
  const nextMoveSquares = cursor < moveHistory.length ? [moveHistory[cursor].from, moveHistory[cursor].to] : []
  useEffect(() => {
    setThreatSquares(threatenedSquares(game))
  }, [gameFen, game])

  useEffect(() => {
    if (page !== 'analysis' || mode === 'edit') return
    const shapes = !premoveEnabled && premoveQueue.length === 0 ? engineLines
      .filter((line) => line.multipv < 3)
      .map((line) => engineArrow(line, line.multipv === 1 ? 'blue' : 'red'))
      .filter((shape): shape is NonNullable<typeof shape> => shape !== null)
      : []
    const bestPremoveLine = premoveEnabled
      ? game.turn() === premoveColor
        ? engineLines.find((line) => line.multipv === 1) ?? engineLines[0]
        : premoveAdvice[0]
          ? { pv: [premoveAdvice[0].uci] } as EngineLine
          : undefined
      : undefined
    const adviceShapes = bestPremoveLine
      ? [engineArrow(bestPremoveLine, 'orange')].filter((shape): shape is NonNullable<typeof shape> => shape !== null)
      : []
    mainShapesRef.current = [...shapes, ...adviceShapes]
    groundRef.current?.setAutoShapes([
      ...mainShapesRef.current,
      ...(botArrowRef.current ? [botArrowRef.current] : []),
      ...(lastBotMoveRef.current ? [{ orig: lastBotMoveRef.current.from, dest: lastBotMoveRef.current.to, brush: 'paleGrey' }] : []),
    ] as never)
  }, [engineLines, gameFen, autoPlay, autoPlayColor, premoveEnabled, premoveColor, premoveQueue, premoveAdvice, page, mode])
  const primaryLine = engineLines.find((line) => line.multipv === 1) ?? engineLines[0]
  const whiteScore = primaryLine
    ? primaryLine.mate !== null
      ? (primaryLine.mate * (game.turn() === 'b' ? -1 : 1) > 0 ? 99 : 1)
      : 50 + primaryLine.score * (game.turn() === 'b' ? -1 : 1) * 9
    : 50
  const evalHeight = Math.max(0, Math.min(100, whiteScore))
  const scoreText = scoreLabel(primaryLine, game.turn())
  const explorerMoves = moveHistory.slice(0, cursor).map((move) => move.from + move.to + (move.promotion ?? ''))
  const currentExplorerKey = explorerKey(rootFen, explorerMoves)
  const explorerStale = explorerDataKey !== currentExplorerKey

  const updatePremoveQueue = (queue: QueuedPremove[]) => {
    premoveQueueRef.current = queue
    setPremoveQueue(queue)
  }
  const clearPremoveQueue = () => {
    if (premoveExecutionTimerRef.current !== null) {
      window.clearTimeout(premoveExecutionTimerRef.current)
      premoveExecutionTimerRef.current = null
    }
    if (premoveAnalysisRef.current) premoveAnalysisRef.current.active = false
    premoveAnalysisRef.current = null
    premoveScenarioCacheRef.current.clear()
    premoveAdviceFenRef.current = ''
    updatePremoveQueue([])
    setPremoveAdvice([])
    setPremoveSearchProgress(null)
  }
  const queuePremove = (from: string, to: string) => {
    if (!premoveEnabledRef.current) return
    const preview = premovePosition(gameRef.current, premoveQueueRef.current, premoveColorRef.current)
    if (premoveQueueRef.current.length >= 5) {
      groundRef.current?.set({ fen: preview.fen() } as never)
      setError('You can queue up to five premoves.')
      return
    }
    try {
      const move = preview.move({ from: from as Square, to: to as Square, promotion: 'q' })
      updatePremoveQueue([...premoveQueueRef.current, { from, to, promotion: move.promotion }])
      setError('')
    } catch {
      groundRef.current?.set({ fen: preview.fen() } as never)
      setError('That move is not legal in the queued position.')
    }
  }
  const consumePremove = (position: Chess, opponentMove: Move) => {
    const queue = premoveQueueRef.current
    if (!queue.length || opponentMove.color === premoveColorRef.current) return false
    const first = queue[0]
    try {
      new Chess(position.fen()).move({ from: first.from as Square, to: first.to as Square, promotion: first.promotion ?? 'q' })
    } catch {
      clearPremoveQueue()
      return false
    }
    const cachedBeforeLine = premoveScenarioCacheRef.current.get(position.fen())
      ?.find((line) => line.multipv === 1) ?? null
    premoveScenarioCacheRef.current.clear()
    updatePremoveQueue(queue.slice(1))
    setPremoveAdvice([])
    if (premoveExecutionTimerRef.current !== null) window.clearTimeout(premoveExecutionTimerRef.current)
    premoveExecutionTimerRef.current = window.setTimeout(() => {
      premoveExecutionTimerRef.current = null
      try {
        new Chess(gameRef.current.fen()).move({
          from: first.from as Square,
          to: first.to as Square,
          promotion: first.promotion ?? 'q',
        })
        makeMoveRef.current(first.from, first.to, first.promotion, true, true, cachedBeforeLine ?? undefined)
      } catch {
        clearPremoveQueue()
        setError('A queued premove became illegal after the opponent replied. The remaining queue was cleared.')
      }
    }, 0)
    return true
  }

  const startPremoveAnalysis = () => {
    const engine = engineRef.current
    if (!engine || (!premoveEnabledRef.current && !premoveQueueRef.current.length) || modeRef.current !== 'board' || page !== 'analysis') return
    premoveAdviceFenRef.current = ''
    const color = premoveColorRef.current
    const current = gameRef.current
    if (current.turn() === color || current.isGameOver()) return

    // A recommendation must be a move the user can queue on the current board.
    // The reply scenarios below then test whether it still works after the opponent moves.
    const queueableUci = premovePosition(current, [], color).moves({ verbose: true }).map(moveToUci)
    const opponentPosition = new Chess(current.fen())
    const scenarios: PremoveSearchScenario[] = opponentPosition.moves({ verbose: true })
      .map((move) => {
        const afterReply = new Chess(opponentPosition.fen())
        afterReply.move({ from: move.from, to: move.to, promotion: move.promotion ?? 'q' })
        const priority = (move.promotion ? 6 : 0) + (move.captured ? 4 : 0) + (afterReply.isCheck() ? 3 : 0)
        return { afterReply, priority }
      })
      .filter(({ afterReply }) => !afterReply.isGameOver() && afterReply.turn() === color)
      .sort((a, b) => b.priority - a.priority)
      .map(({ afterReply }) => ({
        fen: afterReply.fen(),
        legalUci: afterReply.moves({ verbose: true }).map(moveToUci),
        lines: [],
      }))

    setPremoveAdvice([])
    premoveScenarioCacheRef.current.clear()
    if (!scenarios.length) {
      premoveAnalysisRef.current = null
      premoveAdviceFenRef.current = current.fen()
      setPremoveSearchProgress(null)
      setEngineStatus('No opponent replies')
      return
    }

    // Every legal opponent reply is included. Larger reply trees use a shallower,
    // wider first pass so the mobile engine remains responsive.
    const selectedElo = autoEloRef.current
    const baseDepth = Math.max(7, Math.min(10, depthRef.current - 4))
    const eloDepthScale = selectedElo < 1320 ? 0.4 + 0.6 * ((selectedElo - 100) / 1220) : 1
    const volumePenalty = scenarios.length > 72 ? 3 : scenarios.length > 40 ? 2 : scenarios.length > 24 ? 1 : 0
    const searchDepth = Math.max(4, Math.round(baseDepth * eloDepthScale) - volumePenalty)
    const searchMultiPv = scenarios.length > 60 ? 4 : scenarios.length > 32 ? 5 : 6

    const session: PremoveSearchSession = {
      active: true,
      color,
      rootFen: current.fen(),
      scenarios,
      index: 0,
      lastLines: [],
      depth: searchDepth,
      multiPv: searchMultiPv,
      queueableUci,
    }
    premoveAnalysisRef.current = session
    setPremoveSearchProgress({ done: 0, total: scenarios.length })
    setEngineStatus(`Checking opponent replies 0/${scenarios.length}`)
    engine.setPremoveStrength(autoEloRef.current)
    engine.analyze(scenarios[0].fen, session.depth, session.multiPv)
  }

  const finishPremoveAnalysis = (session: PremoveSearchSession) => {
    if (premoveAnalysisRef.current !== session) return
    session.active = false
    const advice = rankPremoveScenarios(session.scenarios, session.color, session.rootFen, session.queueableUci)
    const completedScenarioCache = new Map<string, EngineLine[]>()
    for (const scenario of session.scenarios) completedScenarioCache.set(scenario.fen, scenario.lines)
    premoveScenarioCacheRef.current = completedScenarioCache
    premoveAnalysisRef.current = null
    premoveAdviceFenRef.current = session.rootFen
    setPremoveAdvice(advice)
    setPremoveSearchProgress(null)
    setEngineStatus(advice.length ? 'Premove ready' : 'No robust candidate')

    // Prioritize the next premove suggestion; finish live move grading afterwards.
    const pending = pendingLiveReviewRef.current
    if (pending?.afterFen === session.rootFen) {
      const engine = engineRef.current
      engine?.setFullStrength()
      setEngineStatus('Scoring premove move')
      engine?.analyze(session.rootFen, depthRef.current, multiPvRef.current)
    }
  }

  const saveEditorPlacement = useCallback(() => {
    const api = groundRef.current
    if (!api) return
    const fields = editorFenRef.current.trim().split(/\s+/)
    while (fields.length < 6) fields.push('-')
    fields[0] = api.getFen()
    const next = fields.slice(0, 6).join(' ')
    editorFenRef.current = next
    setEditorFen(next)
  }, [])

  const makeMove = useCallback((from: string, to: string, promotion?: PieceSymbol, preserveBestArrow = false, fromPremove = false, beforeLineOverride?: EngineLine) => {
    cancelReview(false)
    setGameReview(null)
    const current = gameRef.current
    const piece = current.get(from as Square)
    const isPromotion = piece?.type === 'p' && (to[1] === '8' || to[1] === '1')
    if (isPromotion && !promotion) {
      groundRef.current?.set({ fen: current.fen(), lastMove: [] } as never)
      setPendingPromotion({
        from,
        to,
        color: piece.color === 'w' ? 'white' : 'black',
      })
      return
    }

    try {
      const next = new Chess(current.fen())
      const move = next.move({
        from: from as Square,
        to: to as Square,
        promotion: promotion ?? 'q',
      })
      const beforeLine = beforeLineOverride ?? (engineLinesFenRef.current === current.fen()
        ? engineLinesRef.current.find((line) => line.multipv === 1) ?? engineLinesRef.current[0]
        : undefined)
      humanColorRef.current = move.color
      botSuggestionModeRef.current = false
      const nextHistory = movesRef.current.slice(0, cursorRef.current)
      nextHistory.push(move)
      const movePly = nextHistory.length
      const isBook = rootFenRef.current === START_FEN && Boolean(openingsRef.current?.has(nextHistory.map((item) => item.san).join(' ')))
      pendingLiveReviewRef.current = !isBook && beforeLine
        ? { ply: movePly, move, afterFen: next.fen(), beforeLine }
        : null
      setLiveMoveGrades((previous) => {
        const nextGrades = previous.slice(0, movePly - 1)
        nextGrades.push(isBook ? { ply: movePly, color: move.color, grade: 'Book', expectedPointsLoss: null } : null)
        return nextGrades
      })
      movesRef.current = nextHistory
      cursorRef.current = nextHistory.length
      gameRef.current = next
      setMoveHistory(nextHistory)
      setCursor(nextHistory.length)
      setGame(next)
      setPendingPromotion(null)
      setError('')
      if (!preserveBestArrow) lastBotMoveRef.current = null
      botArrowRef.current = null
      const premoveStarted = !fromPremove && move.color !== premoveColorRef.current ? consumePremove(next, move) : false
      if (autoPlayRef.current && next.turn() === autoPlayColorRef.current && !next.isGameOver() && !premoveStarted) {
        botThinkingRef.current = true
        setBotThinking(true)
        botEngineRef.current?.analyze(next.fen(), 18, 1)
      }
    } catch {
      groundRef.current?.set({ fen: current.fen(), lastMove: [] } as never)
    }
  }, [])

  makeMoveRef.current = makeMove

  onGroundMoveRef.current = (from, to) => {
    if (modeRef.current === 'edit') {
      saveEditorPlacement()
      return
    }
    const current = gameRef.current
    if (premoveEnabledRef.current && current.turn() !== premoveColorRef.current) {
      queuePremove(from, to)
      return
    }
    if (botThinkingRef.current || (autoPlayRef.current && current.turn() === autoPlayColorRef.current)) return
    makeMove(from, to)
  }

  useEffect(() => {
    const handleFullscreenChange = () => {
      if (!document.fullscreenElement) {
        const orientation = screen.orientation as ScreenOrientation & { unlock?: () => void }
        orientation.unlock?.()
      }
    }
    document.addEventListener('fullscreenchange', handleFullscreenChange)
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange)
  }, [])

  useEffect(() => {
    if (page !== 'analysis') return
    const element = boardRef.current
    if (!element) return

    const initial = gameRef.current
    const api = Chessground(element, {
      fen: initial.fen(),
      orientation: flippedRef.current ? 'black' : 'white',
      coordinates: false,
      animation: { enabled: true, duration: 130 },
      highlight: { lastMove: true, check: true },
      movable: {
        color: initial.turn() === 'w' ? 'white' : 'black',
        dests: legalDestinations(initial) as never,
        showDests: true,
        free: false,
        events: {
          after: (from: string, to: string) => onGroundMoveRef.current(from, to),
        },
      },
      selectable: { enabled: true },
      drawable: { enabled: false, visible: true, brushes: { orange: { key: 'o', color: '#e9a14b', opacity: 1, lineWidth: 10 } } },
    } as never)

    groundRef.current = api
    return () => {
      api.destroy()
      groundRef.current = null
    }
  }, [page])

  useEffect(() => {
    const api = groundRef.current
    if (!api) return

    const current = game
    const editable = mode === 'edit'
    const reviewOnly = mode === 'pgn'
    const queueing = !editable && !reviewOnly && premoveEnabled && current.turn() !== premoveColorRef.current
    const botOwnsTurn = !editable && !reviewOnly && autoPlay && current.turn() === autoPlayColorRef.current
    let preview = current
    if (queueing) {
      try { preview = premovePosition(current, premoveQueue, premoveColorRef.current) } catch { preview = new Chess(current.fen()) }
    }
    const activeFen = editable ? editorFen : queueing ? preview.fen() : current.fen()
    const last = current.history({ verbose: true }).at(-1)
    api.set({
      fen: activeFen,
      orientation: flipped ? 'black' : 'white',
      turnColor: editable ? (activeFen.split(' ')[1] === 'b' ? 'black' : 'white')
        : queueing ? (premoveColorRef.current === 'b' ? 'black' : 'white') : (current.turn() === 'b' ? 'black' : 'white'),
      check: !editable && (queueing ? preview.isCheck() : current.isCheck())
        ? (queueing ? (premoveColorRef.current === 'b' ? 'black' : 'white') : (current.turn() === 'b' ? 'black' : 'white')) : false,
      lastMove: editable || !last ? [] : [last.from, last.to],
      highlight: { lastMove: true, check: true },
      animation: { enabled: true, duration: 130 },
      movable: editable ? {
        free: true, color: 'both', showDests: false,
        events: { after: () => saveEditorPlacement() },
      } : {
        free: false,
        color: reviewOnly || ((!queueing) && (botThinking || botOwnsTurn)) ? undefined : queueing ? (premoveColorRef.current === 'b' ? 'black' : 'white') : (current.turn() === 'b' ? 'black' : 'white'),
        dests: reviewOnly || ((!queueing) && (botThinking || botOwnsTurn)) ? new Map() : legalDestinations(queueing ? preview : current),
        showDests: true,
        events: { after: (from: string, to: string) => onGroundMoveRef.current(from, to) },
      },
      selectable: { enabled: !reviewOnly && (queueing || (!botThinking && !botOwnsTurn)) },
      drawable: { enabled: false, visible: true, brushes: { orange: { key: 'o', color: '#e9a14b', opacity: 1, lineWidth: 10 } } },
    } as never)
  }, [game, gameFen, mode, editorFen, flipped, saveEditorPlacement, botThinking, premoveEnabled, premoveColor, premoveQueue, autoPlay, autoPlayColor, page])

  useEffect(() => {
    let cancelled = false
    const played = moveHistory.slice(0, cursor).map((move) => move.san)

    if (mode === 'edit' || rootFen !== START_FEN || played.length === 0) {
      setOpening(null)
      return
    }

    const loadOpeningMap = async (): Promise<Map<string, OpeningInfo>> => {
      if (openingsRef.current) return openingsRef.current
      if (!openingsPromiseRef.current) {
        openingsPromiseRef.current = fetch(import.meta.env.BASE_URL + 'openings.json')
          .then((response) => {
            if (!response.ok) throw new Error('Opening data is unavailable')
            return response.json() as Promise<OpeningRow[]>
          })
          .then((rows) => {
            const map = new Map<string, OpeningInfo>()
            for (const [sequence, eco, name] of rows) {
              if (!map.has(sequence)) map.set(sequence, { eco, name })
            }
            openingsRef.current = map
            return map
          })
          .catch((error) => {
            openingsPromiseRef.current = null
            throw error
          })
      }
      return openingsPromiseRef.current
    }

    loadOpeningMap().then((map) => {
      if (cancelled) return
      let match: OpeningInfo | null = null
      for (let length = 1; length <= played.length; length++) {
        const candidate = map.get(played.slice(0, length).join(' '))
        if (candidate) match = candidate
      }
      setOpening(match)
      const bookPrefixes = played.map((_, index) => map.has(played.slice(0, index + 1).join(' ')))
      setLiveMoveGrades((previous) => {
        const next = [...previous]
        bookPrefixes.forEach((isBook, index) => {
          if (isBook && moveHistory[index]) {
            next[index] = { ply: index + 1, color: moveHistory[index].color, grade: 'Book', expectedPointsLoss: null }
          }
        })
        return next
      })
      if (bookPrefixes.at(-1) && pendingLiveReviewRef.current?.ply === cursor) pendingLiveReviewRef.current = null
    }).catch(() => {
      if (!cancelled) setOpening(null)
    })

    return () => { cancelled = true }
  }, [moveHistory, cursor, rootFen, mode])

  useEffect(() => {
    const resumeOrPause = () => {
      const engine = engineRef.current
      if (!engine) return
      if (document.visibilityState === 'hidden') {
        engine.stop()
        setEngineStatus(reviewSessionRef.current?.active ? 'Review paused' : 'Paused')
      } else if (reviewSessionRef.current?.active) {
        advanceReview()
      } else if (modeRef.current !== 'edit') {
        setEngineStatus('Analyzing')
        engine.analyze(fenRef.current, depthRef.current, multiPvRef.current)
      }
    }
    document.addEventListener('visibilitychange', resumeOrPause)
    return () => document.removeEventListener('visibilitychange', resumeOrPause)
  }, [])

  const loadExplorer = async () => {
    const root = rootFenRef.current
    const moves = movesRef.current.slice(0, cursorRef.current)
      .map((move) => move.from + move.to + (move.promotion ?? ''))
    const key = explorerKey(root, moves)
    setExplorerOpen(true)
    setExplorerError('')
    const cached = cachedExplorer(key)
    if (cached) {
      setExplorerData(cached)
      setExplorerDataKey(key)
      setExplorerLoading(false)
      return
    }

    explorerAbortRef.current?.abort()
    const controller = new AbortController()
    explorerAbortRef.current = controller
    setExplorerLoading(true)
    try {
      const result = await fetchExplorer(root, moves, controller.signal)
      if (controller.signal.aborted) return
      setExplorerData(result)
      setExplorerDataKey(key)
    } catch (reason) {
      if (!controller.signal.aborted) {
        setExplorerError(reason instanceof Error ? reason.message : 'Opening Explorer could not be reached.')
      }
    } finally {
      if (explorerAbortRef.current === controller) {
        explorerAbortRef.current = null
        setExplorerLoading(false)
      }
    }
  }

  const cancelReview = (resume = true) => {
    const session = reviewSessionRef.current
    if (!session) return
    session.active = false
    reviewSessionRef.current = null
    engineRef.current?.stop()
    setReviewing(false)
    setReviewProgress(null)
    if (resume && modeRef.current !== 'edit') {
      setEngineStatus('Analyzing')
      engineRef.current?.analyze(fenRef.current, depthRef.current, multiPvRef.current)
    }
  }

  const advanceReview = () => {
    const session = reviewSessionRef.current
    if (!session?.active) return

    while (session.index < session.positions.length) {
      const current = session.positions[session.index]
      if (current.terminalWdl) {
        session.results[session.index] = {
          depth: 0, score: 0, mate: current.terminalWdl[2] === 1000 ? -10 : null, pv: [], multipv: 1,
          nodes: 0, nps: 0, time: 0, wdl: current.terminalWdl,
        }
        session.index += 1
        setReviewProgress({ done: session.index, total: session.positions.length })
        continue
      }
      setEngineStatus('Reviewing')
      engineRef.current?.analyze(current.fen, session.depth, 1)
      return
    }

    session.active = false
    reviewSessionRef.current = null
    setGameReview(buildGameReview(session.moves, session.results, session.positions.map((position) => position.turn), session.bookFlags, session.positions.map((position) => position.fen)))
    setReviewProgress(null)
    setReviewing(false)
    setEngineStatus('Ready')
    if (modeRef.current !== 'edit') {
      engineRef.current?.analyze(fenRef.current, depthRef.current, multiPvRef.current)
    }
  }

  const runReview = (reviewDepth = depth) => {
    const moves = movesRef.current.slice()
    if (!moves.length || engineStatus === 'Loading engine' || engineStatus === 'Engine unavailable') return

    try {
      const position = new Chess(rootFenRef.current)
      const positions: ReviewPosition[] = []
      const pushPosition = () => positions.push({
        fen: position.fen(),
        turn: position.turn(),
        terminalWdl: terminalWdl(position),
      })
      pushPosition()
      for (const move of moves) {
        position.move({ from: move.from, to: move.to, promotion: move.promotion })
        pushPosition()
      }

      reviewSessionRef.current = {
        active: true,
        positions,
        results: Array(positions.length).fill(null),
        moves,
        bookFlags: (() => {
          const prefixes = new Set<string>()
          for (const sequence of openingsRef.current?.keys() ?? []) {
            const tokens = sequence.split(' ')
            for (let length = 1; length <= tokens.length; length += 1) {
              prefixes.add(tokens.slice(0, length).join(' '))
            }
          }
          const flags: boolean[] = []
          const played: string[] = []
          for (const move of moves) {
            played.push(move.san)
            flags.push(prefixes.has(played.join(' ')))
          }
          return flags
        })(),
        index: 0,
        depth: reviewDepth,
      }
      setGameReview(null)
      setReviewing(true)
      setReviewProgress({ done: 0, total: positions.length })
      setEngineLines([])
      groundRef.current?.setAutoShapes([])
      setError('')
      engineRef.current?.stop()
      advanceReview()
    } catch {
      setError('This PGN could not be replayed from its starting position.')
    }
  }

  useEffect(() => () => explorerAbortRef.current?.abort(), [])

  useEffect(() => {
    if (page !== 'analysis') return
    const engine = new ChessEngine()
    engineRef.current = engine
    const offReady = engine.onReady(() => {
      if (modeRef.current === 'edit') setEngineStatus('Ready')
    })
    const commitLiveGrade = (searchedFen: string, lines: EngineLine[], finalize = false) => {
      const pending = pendingLiveReviewRef.current
      if (!pending || pending.afterFen !== searchedFen) return
      const afterLine = lines.find((line) => line.multipv === 1) ?? lines[0]
      if (!afterLine || afterLine.depth < 6) return
      const bestExpected = expectedPoints(pending.beforeLine, 'win')
      const actualExpected = expectedPoints(afterLine, 'loss')
      const loss = Math.max(0, Math.min(1, bestExpected - actualExpected))
      const afterPosition = new Chess(pending.afterFen)
      const canCapture = pending.move.piece !== 'p' && pending.move.piece !== 'k'
        && afterPosition.moves({ verbose: true }).some((reply) => reply.to === pending.move.to && Boolean(reply.captured))
      const playedUci = pending.move.from + pending.move.to + (pending.move.promotion ?? '')
      const engineDeclines = Boolean(afterLine.pv[0]) && afterLine.pv[0].slice(2, 4) !== pending.move.to
      const brilliant = pending.beforeLine.pv[0] === playedUci && loss < 0.003 && canCapture && engineDeclines
      const grade = brilliant ? 'Brilliant' : classifyExpectedPointsLoss(loss)
      const review: MoveReview = { ply: pending.ply, color: pending.move.color, grade, expectedPointsLoss: loss }
      setLiveMoveGrades((previous) => {
        const next = [...previous]
        next[pending.ply - 1] = review
        return next
      })
      if (finalize) pendingLiveReviewRef.current = null
    }
    const offLines = engine.onLines((lines, searchedFen) => {
      const premoveSession = premoveAnalysisRef.current
      if (premoveSession?.active) {
        const scenario = premoveSession.scenarios[premoveSession.index]
        if (scenario && searchedFen === scenario.fen) premoveSession.lastLines = lines
        return
      }
      if (reviewSessionRef.current?.active || searchedFen !== gameRef.current.fen()) return
      engineLinesRef.current = lines
      engineLinesFenRef.current = searchedFen
      setEngineLines(lines)
      commitLiveGrade(searchedFen, lines)
    })
    const offBest = engine.onBestMove((_move, lines, searchedFen) => {
      const premoveSession = premoveAnalysisRef.current
      if (premoveSession?.active) {
        const scenario = premoveSession.scenarios[premoveSession.index]
        if (!scenario || searchedFen !== scenario.fen) return

        scenario.lines = lines.length ? lines : premoveSession.lastLines
        premoveScenarioCacheRef.current.set(scenario.fen, scenario.lines)
        premoveSession.index += 1
        const total = premoveSession.scenarios.length
        setPremoveSearchProgress({ done: premoveSession.index, total })

        const partialAdvice = rankPremoveScenarios(
          premoveSession.scenarios.slice(0, premoveSession.index),
          premoveSession.color,
          premoveSession.rootFen,
          premoveSession.queueableUci,
        )
        setPremoveAdvice(partialAdvice)

        if (premoveSession.index < total) {
          premoveSession.lastLines = []
          setEngineStatus(`Checking opponent replies ${premoveSession.index}/${total}`)
          engine.analyze(premoveSession.scenarios[premoveSession.index].fen, premoveSession.depth, premoveSession.multiPv)
        } else {
          finishPremoveAnalysis(premoveSession)
        }
        return
      }

      const session = reviewSessionRef.current
      if (session?.active) {
        session.results[session.index] = lines.find((line) => line.multipv === 1) ?? null
        session.index += 1
        setReviewProgress({ done: session.index, total: session.positions.length })
        advanceReview()
      } else {
        commitLiveGrade(searchedFen, lines, true)
        setEngineStatus('Ready')
        if (
          (premoveEnabledRef.current || premoveQueueRef.current.length > 0) &&
          modeRef.current === 'board' &&
          gameRef.current.turn() !== premoveColorRef.current &&
          premoveAdviceFenRef.current !== gameRef.current.fen()
        ) {
          window.setTimeout(() => startPremoveAnalysis(), 0)
        }
      }
    })
    const offError = engine.onError(() => {
      if (premoveAnalysisRef.current?.active) {
        premoveAnalysisRef.current.active = false
        premoveAnalysisRef.current = null
        premoveAdviceFenRef.current = ''
        setPremoveSearchProgress(null)
        setError('The engine stopped during premove analysis. Try again at a lower depth.')
      }
      if (reviewSessionRef.current) {
        reviewSessionRef.current.active = false
        reviewSessionRef.current = null
        setReviewing(false)
        setReviewProgress(null)
        setError('The engine stopped during game review. Try again at a lower depth.')
      }
      setEngineStatus('Engine unavailable')
    })
    const startTimer = window.setTimeout(() => engine.start(), 180)
    return () => {
      window.clearTimeout(startTimer)
      offReady()
      offLines()
      offBest()
      offError()
      if (reviewSessionRef.current?.active) cancelReview(false)
      engine.dispose()
      engineRef.current = null
    }
  }, [page])

  useEffect(() => {
    if (page !== 'analysis' || !autoPlay || mode !== 'board') {
      botEngineRef.current?.stop()
      botThinkingRef.current = false
      setBotThinking(false)
      return
    }
    const opponent = new ChessEngine()
    botEngineRef.current = opponent
    const offReady = opponent.onReady(() => {
      botThinkingRef.current = false
      setBotThinking(false)
      opponent.setStrength(autoEloRef.current)
      const current = gameRef.current
      if (current.isGameOver()) return
      if (current.turn() === autoPlayColorRef.current) {
        botSuggestionModeRef.current = false
        botThinkingRef.current = true
        setBotThinking(true)
        opponent.analyze(current.fen(), 18, 1)
      } else {
        botSuggestionModeRef.current = true
        opponent.analyze(current.fen(), 14, 1)
      }
    })
    const offBotLines = opponent.onLines((lines, searchedFen) => {
      if (!botSuggestionModeRef.current || searchedFen !== gameRef.current.fen() || (premoveEnabledRef.current && gameRef.current.turn() !== premoveColorRef.current)) return
      const best = lines.find((line) => line.multipv === 1)
      botArrowRef.current = best ? engineArrow(best, 'green') : null
      groundRef.current?.setAutoShapes([
        ...mainShapesRef.current,
        ...(botArrowRef.current ? [botArrowRef.current] : []),
        ...(lastBotMoveRef.current ? [{ orig: lastBotMoveRef.current.from, dest: lastBotMoveRef.current.to, brush: 'paleGrey' }] : []),
      ] as never)
    })
    const offBest = opponent.onBestMove((uci, _lines, searchedFen) => {
      if (searchedFen !== gameRef.current.fen()) return
      if (botSuggestionModeRef.current) {
        botSuggestionModeRef.current = false
        return
      }
      botThinkingRef.current = false
      setBotThinking(false)
      if (!uci || uci === '(none)') return
      const current = gameRef.current
      const next = new Chess(current.fen())
      try {
        const move = next.move({
          from: uci.slice(0, 2) as Square,
          to: uci.slice(2, 4) as Square,
          ...(uci.length > 4 ? { promotion: uci[4] as PieceSymbol } : {}),
        })
        const beforeLine = engineLinesFenRef.current === current.fen()
          ? engineLinesRef.current.find((line) => line.multipv === 1) ?? engineLinesRef.current[0]
          : undefined
        const bestUci = beforeLine?.pv[0]
        const history = movesRef.current.slice(0, cursorRef.current)
        history.push(move)
        const movePly = history.length
        const isBook = rootFenRef.current === START_FEN && Boolean(openingsRef.current?.has(history.map((item) => item.san).join(' ')))
        pendingLiveReviewRef.current = !isBook && beforeLine
          ? { ply: movePly, move, afterFen: next.fen(), beforeLine }
          : null
        setLiveMoveGrades((previous) => {
          const nextGrades = previous.slice(0, movePly - 1)
          nextGrades.push(isBook ? { ply: movePly, color: move.color, grade: 'Book', expectedPointsLoss: null } : null)
          return nextGrades
        })
        movesRef.current = history
        cursorRef.current = history.length
        gameRef.current = next
        setMoveHistory(history)
        setCursor(history.length)
        setGame(next)
        lastBotMoveRef.current = bestUci && bestUci.slice(0, 4) !== uci.slice(0, 4)
          ? { from: bestUci.slice(0, 2), to: bestUci.slice(2, 4) }
          : null
        const premoveStarted = consumePremove(next, move)
        botSuggestionModeRef.current = !premoveStarted
        groundRef.current?.setAutoShapes([
          ...mainShapesRef.current,
          ...(lastBotMoveRef.current ? [{ orig: lastBotMoveRef.current.from, dest: lastBotMoveRef.current.to, brush: 'paleGrey' }] : []),
        ] as never)
        if (!premoveStarted) opponent.analyze(next.fen(), 14, 1)
      } catch {
        setError('The opponent engine returned an illegal move. Restart the position and try again.')
      }
    })
    const offError = opponent.onError(() => {
      botThinkingRef.current = false
      setBotThinking(false)
      setError('The Auto Play engine could not start.')
    })
    opponent.start()
    return () => {
      offReady()
      offBotLines()
      offBest()
      offError()
      opponent.dispose()
      botArrowRef.current = null
      botSuggestionModeRef.current = false
      botEngineRef.current = null
      botThinkingRef.current = false
      setBotThinking(false)
    }
  }, [page, autoPlay, autoPlayColor, mode])

  useEffect(() => {
    if (page === 'analysis' && autoPlay && !botThinking) botEngineRef.current?.setStrength(autoElo)
  }, [autoElo, autoPlay, botThinking, page])

  useEffect(() => {
    const engine = engineRef.current
    if (!engine) return
    if (mode === 'edit') {
      if (premoveAnalysisRef.current) premoveAnalysisRef.current.active = false
      premoveAnalysisRef.current = null
      engine.stop()
      engine.setFullStrength()
      setEngineLines([])
      setPremoveAdvice([])
      setPremoveSearchProgress(null)
      groundRef.current?.setAutoShapes([])
      return
    }

    if (mode === 'board' && premovePlanningActive && game.turn() !== premoveColor) {
      premoveAdviceFenRef.current = ''
      engine.stop()
      botArrowRef.current = null
      engineLinesRef.current = []
      engineLinesFenRef.current = ''
      setEngineLines([])
      setPremoveAdvice([])
      setEngineStatus('Preparing premove analysis')
      const timer = window.setTimeout(() => startPremoveAnalysis(), 130)
      return () => {
        window.clearTimeout(timer)
        if (premoveAnalysisRef.current) premoveAnalysisRef.current.active = false
        premoveAnalysisRef.current = null
        engine.stop()
      }
    }

    if (premoveAnalysisRef.current) premoveAnalysisRef.current.active = false
    premoveAnalysisRef.current = null
    premoveAdviceFenRef.current = ''
    setPremoveAdvice([])
    setPremoveSearchProgress(null)
    engine.setFullStrength()
    setEngineStatus('Analyzing')
    setEngineLines([])
    groundRef.current?.setAutoShapes([])
    const timer = window.setTimeout(() => {
      engineLinesRef.current = []
      engineLinesFenRef.current = ''
      engine.analyze(game.fen(), depth, multiPv)
    }, 100)
    return () => window.clearTimeout(timer)
  }, [gameFen, depth, multiPv, premovePlanningActive, premoveColor, mode, game, page, autoElo])

  const gotoPly = (ply: number) => {
    clearPremoveQueue()
    botEngineRef.current?.stop()
    botSuggestionModeRef.current = false
    botArrowRef.current = null
    lastBotMoveRef.current = null

    const nextPly = Math.max(0, Math.min(movesRef.current.length, ply))
    humanColorRef.current = nextPly > 0 ? movesRef.current[nextPly - 1].color : 'w'
    const next = replay(rootFenRef.current, movesRef.current, nextPly)
    cursorRef.current = nextPly
    gameRef.current = next
    setCursor(nextPly)
    setGame(next)
    setPendingPromotion(null)
  }

  const resetGame = () => {
    clearPremoveQueue()
    cancelReview(false)
    botEngineRef.current?.stop()
    botSuggestionModeRef.current = false
    botThinkingRef.current = false
    setBotThinking(false)

    setGameReview(null)
    setLiveMoveGrades([])
    pendingLiveReviewRef.current = null
    engineLinesRef.current = []
    setPgnHeaders({})
    setPgnComments([])
    const next = new Chess()
    rootFenRef.current = START_FEN
    movesRef.current = []
    cursorRef.current = 0
    gameRef.current = next
    setRootFen(START_FEN)
    setMoveHistory([])
    setCursor(0)
    setGame(next)
    setPendingPromotion(null)
    botThinkingRef.current = false
    setBotThinking(false)
    lastBotMoveRef.current = null
    botArrowRef.current = null
    humanColorRef.current = 'w'
    setError('')
  }

  const beginEdit = () => {
    clearPremoveQueue()
    cancelReview(false)
    const fen = game.fen()
    editorFenRef.current = fen
    setEditorFen(fen)
    setMode('edit')
    setPlaceMode(false)
    setDeleteMode(false)
    setError('')
  }

  const setEditorField = (index: number, value: string) => {
    const fields = editorFenRef.current.trim().split(/\s+/)
    while (fields.length < 6) fields.push('-')
    fields[index] = value
    const next = fields.slice(0, 6).join(' ')
    editorFenRef.current = next
    setEditorFen(next)
  }

  const loadEditorFen = () => {
    try {
      const fields = editorFen.trim().split(/\s+/)
      if (fields.length < 4) throw new Error('FEN needs at least four fields')
      groundRef.current?.set({ fen: editorFen } as never)
      editorFenRef.current = editorFen
      setError('')
    } catch {
      setError('That FEN could not be loaded.')
    }
  }

  const clearEditorBoard = () => {
    const blank = '8/8/8/8/8/8/8/8 w - - 0 1'
    groundRef.current?.set({ fen: blank, lastMove: [] } as never)
    editorFenRef.current = blank
    setEditorFen(blank)
    setDeleteMode(false)
    setPlaceMode(false)
    setError('')
  }

  const applyEditorPosition = () => {
    try {
      clearPremoveQueue()
      cancelReview(false)
      setGameReview(null)
      setLiveMoveGrades([])
      pendingLiveReviewRef.current = null
      engineLinesRef.current = []
      setPgnHeaders({})
      setPgnComments([])
      const next = new Chess(editorFen)
      rootFenRef.current = editorFen
      movesRef.current = []
      cursorRef.current = 0
      gameRef.current = next
      setRootFen(editorFen)
      setMoveHistory([])
      setCursor(0)
      setGame(next)
      setMode('board')
      setError('')
    } catch {
      setError('The board is editable, but this position is not valid for chess analysis. Check both kings and the FEN fields.')
    }
  }

  const placeEditorPiece = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    const col = Math.max(0, Math.min(7, Math.floor(((event.clientX - rect.left) / rect.width) * 8)))
    const row = Math.max(0, Math.min(7, Math.floor(((event.clientY - rect.top) / rect.height) * 8)))
    const files = flipped ? 'hgfedcba' : 'abcdefgh'
    const ranks = flipped ? '12345678' : '87654321'
    const square = (files[col] + ranks[row]) as Square
    const api = groundRef.current
    if (!api) return

    if (deleteMode) {
      api.setPieces(new Map([[square, undefined]]) as never)
    } else {
      api.newPiece({
        role: editorRole,
        color: editorColor,
      } as never, square as never)
    }
    saveEditorPlacement()
  }

  const importPgn = () => {
    try {
      clearPremoveQueue()
      cancelReview(false)
      setGameReview(null)
      setLiveMoveGrades([])
      pendingLiveReviewRef.current = null
      engineLinesRef.current = []
      const loaded = new Chess()
      loaded.loadPgn(pgnText, { strict: false })
      const headers = loaded.getHeaders()
      const start = headers.FEN || START_FEN
      setPgnHeaders(headers)
      setPgnComments(loaded.getComments())
      const history = loaded.history({ verbose: true })
      rootFenRef.current = start
      movesRef.current = history
      cursorRef.current = history.length
      gameRef.current = loaded
      setRootFen(start)
      setMoveHistory(history)
      setCursor(history.length)
      setGame(loaded)
      setMode('pgn')
      setPanelOpen(true)
      setError('')
    } catch {
      setError('Could not read this PGN. Check its syntax and try again.')
    }
  }

  const readPgnFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    setPgnText(await file.text())
    setError('')
  }

  const buildPgn = (annotated: boolean) => {
    const output = new Chess(rootFen)
    for (const [key, value] of Object.entries(pgnHeaders)) {
      if (key !== 'SetUp' && key !== 'FEN') output.setHeader(key, value)
    }
    if (rootFen !== START_FEN) {
      output.setHeader('SetUp', '1')
      output.setHeader('FEN', rootFen)
    }

    const commentsByFen = new Map<string, string[]>()
    for (const item of pgnComments) {
      const comments = commentsByFen.get(item.fen) ?? []
      comments.push(item.comment)
      commentsByFen.set(item.fen, comments)
    }

    const moves = movesRef.current.slice()
    for (let index = 0; index < moves.length; index += 1) {
      const move = moves[index]
      output.move({ from: move.from, to: move.to, promotion: move.promotion })
      const comments = commentsByFen.get(output.fen())
      const originalComment = comments?.shift()
      const annotations: string[] = []
      if (originalComment) annotations.push(originalComment)

      const reviewMove = annotated ? gameReview?.moves[index] : undefined
      if (reviewMove && reviewMove.grade !== 'Unrated') {
        const loss = reviewMove.expectedPointsLoss
        annotations.push(
          'cheass ' + reviewMove.grade +
          (loss === null ? '' : ' · EP loss ' + loss.toFixed(3))
        )
      }
      const evaluation = annotated ? gameReview?.evaluations[index + 1] : undefined
      if (evaluation !== undefined && evaluation !== null) {
        annotations.push('eval ' + (evaluation > 0 ? '+' : '') + evaluation.toFixed(2))
      }
      if (annotations.length) output.setComment(annotations.join(' | '))
    }

    return output.pgn()
  }

  const copyFen = async () => {
    try {
      await navigator.clipboard.writeText(modeRef.current === 'edit' ? editorFenRef.current : gameRef.current.fen())
      setError('')
    } catch { setError('Could not copy the current FEN.') }
  }

  const copyPgn = async (annotated = false) => {
    try {
      await navigator.clipboard.writeText(buildPgn(annotated))
      setError('')
    } catch {
      setError('Could not export this PGN.')
    }
  }

  const handleMode = (next: Mode) => {
    if (next === 'edit') beginEdit()
    else {
      setMode(next)
      setError('')
    }
    setPanelOpen(next !== 'board' || !window.matchMedia('(orientation: landscape) and (hover: none) and (pointer: coarse)').matches)
  }

  const movePairs = useMemo(() => {
    const rows: { number: number; white?: Move; black?: Move; whitePly: number; blackPly: number }[] = []
    for (let index = 0; index < moveHistory.length; index += 2) {
      rows.push({
        number: Math.floor(index / 2) + 1,
        white: moveHistory[index],
        black: moveHistory[index + 1],
        whitePly: index + 1,
        blackPly: index + 2,
      })
    }
    return rows
  }, [moveHistory])

  const evaluationPoints = gameReview?.evaluations ?? []
  const graphCoordinates = evaluationPoints.map((score, index) => {
    const x = evaluationPoints.length <= 1 ? 0 : (index / (evaluationPoints.length - 1)) * 300
    const bounded = Math.max(-5, Math.min(5, score ?? 0))
    const y = 32 - bounded * 5.2
    return x.toFixed(1) + ',' + y.toFixed(1)
  }).join(' ')

  const gradeForPly = (ply: number) => gameReview?.moves[ply - 1] ?? liveMoveGrades[ply - 1]
  const currentMoveGrade = cursor > 0 ? gradeForPly(cursor) : null
  const currentMoveDestination = cursor > 0 ? moveHistory[cursor - 1]?.to : undefined
  const pvLines = engineLines.slice(0, multiPv)
  const liveGradesAtCursor = liveMoveGrades.slice(0, cursor)
  const whiteLiveAccuracy = gameReview?.whiteAccuracy ?? accuracyFromMoves(liveGradesAtCursor, 'w')
  const blackLiveAccuracy = gameReview?.blackAccuracy ?? accuracyFromMoves(liveGradesAtCursor, 'b')
  const ratedLiveMoves = liveGradesAtCursor.filter((item) => item !== null && item.expectedPointsLoss !== null).length
  const whiteLiveElo = estimateGameElo(whiteLiveAccuracy, ratedLiveMoves)
  const blackLiveElo = estimateGameElo(blackLiveAccuracy, ratedLiveMoves)
  const status = statusFor(game)
  const navItems: { id: AppPage; label: string; icon: string }[] = [
    { id: 'home', label: 'Home', icon: 'home' },
    { id: 'settings', label: 'Settings', icon: 'settings' },
    { id: 'play', label: 'Play', icon: 'play' },
    { id: 'profile', label: 'Profile', icon: 'profile' },
    { id: 'bots', label: 'Bots', icon: 'bots' },
  ]
  const handleAuthSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!supabase) { setAuthNotice('Supabase is not configured on this deployment.'); return }
    setAuthLoading(true)
    setAuthNotice('')
    try {
      const result = authMode === 'signup'
        ? await supabase.auth.signUp({ email: authEmail.trim(), password: authPassword })
        : await supabase.auth.signInWithPassword({ email: authEmail.trim(), password: authPassword })
      if (result.error) throw result.error
      if (authMode === 'signup' && !result.data.session) {
        setAuthNotice('Account created. Check your email to confirm the address, then sign in.')
      } else {
        setAuthNotice('')
        setPage('home')
      }
    } catch (error) {
      setAuthNotice(error instanceof Error ? error.message : 'Authentication failed. Try again.')
    } finally { setAuthLoading(false) }
  }

  const signOut = async () => {
    if (supabase) await supabase.auth.signOut()
    setAuthUser(null)
    setPage('home')
  }

  const addBotProfile = (name: string, rating: number, description: string) => {
    setBots((current) => [...current, createCustomBot(name, rating, description)])
  }
  const removeBotProfile = (id: string) => setBots((current) => current.filter((bot) => bot.id !== id))
  const startBotGame = (bot: BotProfile) => { setSelectedBot(bot); setPage('bot-game') }

  const saveCurrentGame = async () => {
    if (!moveHistory.length) { setError('Make at least one move before saving a game.'); return }
    const pgn = buildPgn(false)
    const title = pgnHeaders.Event?.trim() || 'Game · ' + new Date().toLocaleString()
    if (authUser && supabase) {
      const { data, error: saveError } = await supabase.from('saved_games').insert({ user_id: authUser.id, title, pgn }).select('id,title,pgn,created_at').single()
      if (saveError || !data) { setError(saveError?.message || 'Could not save this game.'); return }
      setSavedGames((current) => [{ ...data, moveCount: moveHistory.length }, ...current])
    } else {
      const item: SavedGame = { id: Date.now().toString(36), title, pgn, created_at: new Date().toISOString(), moveCount: moveHistory.length }
      setSavedGames((current) => [item, ...current])
    }
    setError('Game saved.')
  }

  const loadSavedGame = (saved: SavedGame) => {
    try {
      const loaded = new Chess()
      loaded.loadPgn(saved.pgn, { strict: false })
      const headers = loaded.getHeaders()
      const start = headers.FEN || START_FEN
      const history = loaded.history({ verbose: true })
      clearPremoveQueue()
      cancelReview(false)
      setGameReview(null)
      setLiveMoveGrades([])
      pendingLiveReviewRef.current = null
      engineLinesRef.current = []
      setPgnHeaders(headers)
      setPgnComments(loaded.getComments())
      rootFenRef.current = start
      movesRef.current = history
      cursorRef.current = history.length
      gameRef.current = loaded
      setRootFen(start)
      setMoveHistory(history)
      setCursor(history.length)
      setGame(loaded)
      setMode('pgn')
      setPage('analysis')
      setPanelOpen(true)
      setError('')
    } catch { setError('This saved PGN could not be opened.') }
  }

  const deleteSavedGame = async (saved: SavedGame) => {
    if (authUser && supabase) {
      const { error: deleteError } = await supabase.from('saved_games').delete().eq('id', saved.id)
      if (deleteError) { setError(deleteError.message); return }
    }
    setSavedGames((current) => current.filter((item) => item.id !== saved.id))
  }

  const openAnalysis = (nextMode: Mode = 'board') => {
    if (nextMode === 'edit') beginEdit()
    else setMode(nextMode)
    setPage('analysis')
    setPanelOpen(true)
  }

  if (page === 'welcome') {
    return (
      <main className="welcome-screen">
        <div className="welcome-brand">cheass<span>.</span></div>
        <div className="welcome-actions">
          <button className="welcome-primary" onClick={() => { setAuthNotice(''); setAuthMode('signin'); setPage('signin') }}>Sign in</button>
          <button className="welcome-secondary" onClick={() => setPage('home')}>Continue as guest</button>
        </div>
      </main>
    )
  }

  if (page === 'bot-game' && selectedBot) return <BotGame bot={selectedBot} onExit={() => setPage('bots')} />

  if (page === 'signin') {
    return (
      <main className="welcome-screen">
        <button className="back-button" onClick={() => setPage('welcome')} aria-label="Back">‹</button>
        <form className="signin-card signin-form" onSubmit={handleAuthSubmit}>
          <div className="welcome-brand">cheass<span>.</span></div>
          <h1>{authMode === 'signup' ? 'Create account' : 'Sign in'}</h1>
          <label>Email<input type="email" autoComplete="email" placeholder="name@example.com" value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} required /></label>
          <label>Password<input type="password" autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'} placeholder="At least 6 characters" minLength={6} value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} required /></label>
          <button className="welcome-primary" type="submit" disabled={authLoading}>{authLoading ? 'Please wait…' : authMode === 'signup' ? 'Create account' : 'Sign in'}</button>
          {authNotice && <p className="auth-notice">{authNotice}</p>}
          <button className="welcome-secondary" type="button" onClick={() => { setAuthMode(authMode === 'signup' ? 'signin' : 'signup'); setAuthNotice('') }}>{authMode === 'signup' ? 'Already have an account? Sign in' : 'Create an account'}</button>
          <button className="welcome-secondary" type="button" onClick={() => setPage('home')}>Continue as guest</button>
        </form>
      </main>
    )
  }

  if (page !== 'analysis') {
    return (
      <main className="app-shell app-pages">
        <header className="topbar app-topbar">
          <button className="brand" onClick={() => setPage('home')}>cheass<span>.</span></button>

        </header>
        <div className="app-layout">
          <section key={page} className="page-content page-enter">
            {page === 'home' && (
              <>
                <div className="page-heading"><h1>Home</h1></div>
                <div className="home-grid">
                  <button className="home-tile tile-featured" onClick={() => openAnalysis()}><span className="tile-art"><NavIcon name="analysis" /></span><span className="tile-copy"><strong>Analysis</strong><small>Open the board</small></span></button>
                  <button className="home-tile" onClick={() => setPage('bots')}><span className="tile-art"><NavIcon name="bots" /></span><span className="tile-copy"><strong>Bots</strong><small>Play a game</small></span></button>
                  <button className="home-tile" onClick={() => setPage('games')}><span className="tile-art"><NavIcon name="games" /></span><span className="tile-copy"><strong>Games</strong><small>Saved games</small></span></button>
                  <button className="home-tile" onClick={() => setPage('more')}><span className="tile-art"><NavIcon name="more" /></span><span className="tile-copy"><strong>More</strong><small>Settings and tools</small></span></button>
                </div>
              </>
            )}
            {page === 'games' && (
              <>
                <div className="page-heading"><div><h1>Games</h1><p>Your saved analysis and imported games.</p></div><button className="icon-button" aria-label="Import PGN" onClick={() => { setMode('pgn'); setPage('analysis'); setPanelOpen(true) }}>＋</button></div>
                {savedGames.length ? <div className="saved-games-list">{savedGames.map((saved) => <article className="saved-game-card" key={saved.id}><div className="saved-game-copy"><strong>{saved.title}</strong><small>{saved.moveCount} plies · {new Date(saved.created_at).toLocaleDateString()}</small></div><div className="saved-game-actions"><button onClick={() => loadSavedGame(saved)}>Open</button><button className="danger-action" onClick={() => void deleteSavedGame(saved)}>Delete</button></div></article>)}</div> : <div className="empty-page"><span className="empty-page-icon">▤</span><h2>No saved games yet</h2><p>Save a game from Analysis or import a PGN to get started.</p><button className="welcome-secondary" onClick={() => { setMode('pgn'); setPage('analysis'); setPanelOpen(true) }}>Import PGN</button></div>}
                <p className="saved-games-footnote">{authUser ? 'Saved games sync with your account.' : 'Guest games stay on this device. Sign in to sync them with your account.'}</p>
              </>
            )}
            {page === 'bots' && <BotsDirectory bots={bots} onAdd={addBotProfile} onRemove={removeBotProfile} onPlay={startBotGame} />}
            {page === 'more' && (
              <>
                <div className="page-heading"><h1>More</h1></div>
                <div className="more-list">
                  <button onClick={() => setPage('games')}><span>Saved games</span><span>›</span></button>
                  <button onClick={() => setPage('bots')}><span>Play bots</span><span>›</span></button>
                  <button onClick={() => setPage('settings')}><span>Settings</span><span>›</span></button>
                  <button onClick={() => { setAuthMode('signin'); setPage('signin') }}><span>{authUser?.email || 'Account'}</span><span>›</span></button>
                  <button onClick={() => { setMode('pgn'); setPage('analysis'); setPanelOpen(true) }}><span>Import PGN</span><span>›</span></button>
                  <button onClick={() => openAnalysis('edit')}><span>Board editor</span><span>›</span></button>
                </div>
              </>
            )}
            {page === 'settings' && (
              <>
                <div className="page-heading"><h1>Settings</h1></div>
                <div className="settings-list settings-controls">
                  <label><span>Board theme</span><select value={boardTheme} onChange={(event) => setBoardTheme(event.target.value as BoardTheme)}><option value="green">Forest green</option><option value="wood">Wood</option><option value="blue">Slate blue</option></select></label>
                  <label><span>Analysis depth <b>{depth}</b></span><input type="range" min="8" max="20" value={depth} onChange={(event) => setDepth(Number(event.target.value))} /></label>
                  <label><span>Engine variations</span><select value={multiPv} onChange={(event) => setMultiPv(Number(event.target.value))}><option value={1}>1 line</option><option value={2}>2 lines</option><option value={3}>3 lines</option></select></label>
                  <div className="settings-account"><span>Account</span><strong>{authUser?.email || 'Guest session'}</strong>{authUser ? <button className="danger-action" onClick={() => void signOut()}>Sign out</button> : <button onClick={() => { setAuthMode('signin'); setPage('signin') }}>Sign in</button>}</div>
                </div>
              </>
            )}
            {page === 'play' && (
              <section className="play-page">
                <div className="page-heading"><h1>Play</h1></div>
                <button className="home-tile tile-featured" onClick={() => openAnalysis()}>
                  <span className="tile-art"><NavIcon name="play" /></span>
                  <span className="tile-copy"><strong>Open chessboard</strong><small>Start playing or analyze a position</small></span>
                </button>
              </section>
            )}
            {page === 'profile' && (
              <section className="profile-page">
                <div className="page-heading"><h1>Profile</h1></div>
                <div className="empty-page">
                  <span className="empty-page-icon"><NavIcon name="profile" /></span>
                  <h2>{authUser?.email || 'Guest profile'}</h2>
                  <p>{authUser ? 'Your account is connected.' : 'Sign in to connect an account. You can keep using cheass as a guest.'}</p>
                  {authUser
                    ? <button className="welcome-secondary" onClick={() => void signOut()}>Sign out</button>
                    : <button className="welcome-secondary" onClick={() => { setAuthMode('signin'); setPage('signin') }}>Sign in</button>}
                </div>
              </section>
            )}
          </section>
        </div>
        <nav className="bottom-nav" aria-label="Main navigation">
          {navItems.map((item) => (
            <button key={item.id} className={page === item.id ? 'selected' : ''} onClick={() => setPage(item.id)} aria-current={page === item.id ? 'page' : undefined}>
              <span className="bottom-nav-icon"><NavIcon name={item.icon} /></span>
              <span className="bottom-nav-label">{item.label}</span>
            </button>
          ))}
        </nav>
      </main>
    )
  }

  return (
    <main className="app-shell analysis-shell">
      <header className="topbar">
        <button className="brand back-brand" onClick={() => setPage('home')} aria-label="Back to home">‹</button>
        <span className="analysis-page-title">Analysis</span>
        <nav className="mode-tabs" aria-label="Workspace">
          {(['board', 'edit', 'pgn'] as Mode[]).map((item) => (
            <button
              key={item}
              className={mode === item ? 'active' : ''}
              onClick={() => handleMode(item)}
            >
              {item === 'board' ? 'Board' : item === 'edit' ? 'Edit' : 'PGN'}
            </button>
          ))}
        </nav>
        <div className="top-actions">
          {moveHistory.length > 0 && <button className="save-game-action" title="Save game" onClick={() => void saveCurrentGame()}>Save</button>}
          <button title="Flip board" aria-label="Flip board" onClick={() => setFlipped((value) => !value)}><BoardActionIcon name="flip" /></button>
          <button className={toolsOpen ? 'panel-toggle active' : 'panel-toggle'} title="Tools" aria-label="Tools" onClick={() => setToolsOpen((value) => !value)}>Tools</button>
          <button title="Fullscreen landscape" aria-label="Fullscreen landscape" onClick={async () => {
            try {
              if (document.fullscreenElement) {
                await document.exitFullscreen()
                return
              }
              const shell = document.querySelector('.analysis-shell') as HTMLElement | null
              if (!shell?.requestFullscreen) throw new Error('Fullscreen unavailable')
              await shell.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions)
              const orientation = screen.orientation as ScreenOrientation & { lock?: (value: 'landscape') => Promise<void> }
              try { await orientation.lock?.('landscape') } catch { setError('Fullscreen opened, but this browser cannot lock landscape orientation.') }
            } catch { setError('Fullscreen is not supported by this browser.') }
          }}><BoardActionIcon name="fullscreen" /></button>
          <button className={panelOpen ? 'panel-toggle active' : 'panel-toggle'} title={panelOpen ? 'Hide analysis panel' : 'Show analysis panel'} aria-label="Toggle analysis panel" aria-expanded={panelOpen} onClick={() => setPanelOpen((value) => !value)}><BoardActionIcon name="panel" /></button>
        </div>
        {toolsOpen && <div className="analysis-tools-popover">
          <div className="tools-title">Analysis tools</div>
          <div className="tools-export-actions"><button onClick={() => void copyFen()}>Copy FEN</button><button onClick={() => void copyPgn(false)}>Copy PGN</button></div>
          <PlayerModeControl
            kind="autoplay-player-control"
            label="Auto Play"
            enabled={autoPlay}
            expanded={autoPlayPickerOpen}
            selectedColor={autoPlayColor}
            onToggle={() => {
              if (autoPlay) {
                setAutoPlay(false)
                botThinkingRef.current = false
                setBotThinking(false)
              } else {
                setPremovePickerOpen(false)
                setAutoPlayPickerOpen((open) => !open)
              }
            }}
            onSelect={(color) => {
              autoPlayColorRef.current = color
              setAutoPlayColor(color)
              setAutoPlay(true)
              setAutoPlayPickerOpen(false)
            }}
          />
          <label className="tools-elo">Engine strength <strong>{autoElo} ELO</strong>
            <input type="range" min="100" max="3000" step="50" value={autoElo} onChange={(event) => setAutoElo(Number(event.target.value))} />
          </label>
          <div className="tools-live-stats">
            <div className="tools-live-heading">LIVE GAME ESTIMATES <span>{ratedLiveMoves} rated</span></div>
            <div className="tools-live-player"><strong>White</strong><span>{whiteLiveAccuracy === null ? '—' : whiteLiveAccuracy + '%'} accuracy</span><b>{whiteLiveElo === null ? '—' : whiteLiveElo + ' ELO'}</b></div>
            <div className="tools-live-player"><strong>Black</strong><span>{blackLiveAccuracy === null ? '—' : blackLiveAccuracy + '%'} accuracy</span><b>{blackLiveElo === null ? '—' : blackLiveElo + ' ELO'}</b></div>
            <small>Approximate game-only rating estimate, not an official rating.</small>
          </div>
          <div className="tools-legend"><span><i className="legend-dot green" /> ELO suggestion</span><span><i className="legend-dot blue" /> Engine best</span><span><i className="legend-dot red" /> Engine second</span><span><i className="legend-dot orange" /> Your queued premoves</span><span><i className="legend-dot grey" /> Best move not played</span></div>
          <p>Choose White or Black separately for Auto Play and Premove. Auto Play moves the selected side; Premove queues up to five moves for its selected side and executes each one only after the opponent replies, provided it remains legal.</p>
        </div>}
      </header>

      <div className="analysis-layout">
      {mode === 'board' && <div className="move-strip" role="group" aria-label="Move history">
        {moveHistory.map((move, index) => (
          <button key={`${index}-${move.san}`} className={cursor === index + 1 ? 'current' : ''} onClick={() => gotoPly(index + 1)}>
            {index % 2 === 0 && <span className="move-strip-number">{Math.floor(index / 2) + 1}.</span>}
            <span>{move.san}</span>
            {gradeForPly(index + 1) && <GradeBadge grade={gradeForPly(index + 1)!.grade} className="grade-badge" />}
          </button>
        ))}
        {!moveHistory.length && <span className="move-strip-empty">Moves will appear here</span>}
      </div>}
      <section className={panelOpen ? "workspace" : "workspace panel-hidden"}>
        <div className="board-zone">
          <div className="eval-track" aria-label={'Evaluation ' + scoreText}>
            <div className="eval-white" style={{ height: evalHeight + '%' }} />
            <span className="eval-label">{scoreText}</span>
          </div>
          <div className="board-coordinate-wrap">
            <div className="file-coordinates" aria-hidden="true">
              {(flipped ? 'HGFEDCBA' : 'ABCDEFGH').split('').map((file) => <span key={file}>{file}</span>)}
            </div>
            <div className="rank-coordinates" aria-hidden="true">
              {(flipped ? '12345678' : '87654321').split('').map((rank) => <span key={rank}>{rank}</span>)}
            </div>
          <div className="board-frame">
            <div className="chessboard" ref={boardRef} />
            <div className="square-overlay threat-overlay" aria-hidden="true">
              {threatSquares.map((square) => {
                const file = square.charCodeAt(0) - 96
                const rank = Number(square[1])
                const column = flipped ? 9 - file : file
                const row = flipped ? rank : 9 - rank
                return <span key={'threat-' + square} style={{ gridColumn: column, gridRow: row }} />
              })}
            </div>
            {premoveQueue.length > 0 && <div className="square-overlay premove-origin-overlay" aria-hidden="true">
              {Array.from(new Set(premoveQueue.map((move) => move.from))).map((square) => {
                const file = square.charCodeAt(0) - 96
                const rank = Number(square[1])
                const column = flipped ? 9 - file : file
                const row = flipped ? rank : 9 - rank
                return <span key={'premove-origin-' + square} style={{ gridColumn: column, gridRow: row }} />
              })}
            </div>}
            {previousMoveSquares.length > 0 && <div className="square-overlay previous-overlay" aria-hidden="true">
              {previousMoveSquares.map((square) => {
                const file = square.charCodeAt(0) - 96
                const rank = Number(square[1])
                const column = flipped ? 9 - file : file
                const row = flipped ? rank : 9 - rank
                return <span key={'previous-' + square} style={{ gridColumn: column, gridRow: row }} />
              })}
            </div>}
            {nextMoveSquares.length > 0 && <div className="square-overlay next-overlay" aria-hidden="true">
              {nextMoveSquares.map((square) => {
                const file = square.charCodeAt(0) - 96
                const rank = Number(square[1])
                const column = flipped ? 9 - file : file
                const row = flipped ? rank : 9 - rank
                return <span key={'next-' + square} style={{ gridColumn: column, gridRow: row }} />
              })}
            </div>}
            {currentMoveGrade && currentMoveDestination && <div className="square-overlay grade-marker-overlay" aria-hidden="true">
              <span
                className={'board-grade-marker grade-' + currentMoveGrade.grade.toLowerCase().replaceAll(' ', '-')}
                style={{
                  gridColumn: flipped ? 9 - (currentMoveDestination.charCodeAt(0) - 96) : currentMoveDestination.charCodeAt(0) - 96,
                  gridRow: flipped ? Number(currentMoveDestination[1]) : 9 - Number(currentMoveDestination[1]),
                }}
                title={currentMoveGrade.grade}
              ><GradeBadge grade={currentMoveGrade.grade} className="grade-badge board-grade-image" /></span>
            </div>}
            {mode === 'edit' && placeMode && (
              <div
                className="placement-overlay"
                onPointerUp={placeEditorPiece}
                aria-label="Tap a square to place the selected piece"
              />
            )}
            {pendingPromotion && (
              <div className="promotion-overlay">
                <div className="promotion-card">
                  <span>Promote pawn</span>
                  <div className="promotion-options">
                    {(['queen', 'rook', 'bishop', 'knight'] as EditorRole[]).map((role) => {
                      const letter = ROLE_LETTERS[role]
                      const glyph = GLYPHS[pendingPromotion.color === 'white' ? letter : letter.toLowerCase()]
                      return (
                        <button key={role} onClick={() => makeMove(pendingPromotion.from, pendingPromotion.to, letter.toLowerCase() as PieceSymbol)}>
                          {glyph}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
          </div>
          {mode === 'board' && <div className="board-quick-controls" aria-label="Board controls">
            <button title="Undo" aria-label="Undo" disabled={cursor === 0 || botThinking} onClick={() => gotoPly(cursor - 1)}><BoardActionIcon name="undo" /></button>
            <button title="Redo" aria-label="Redo" disabled={cursor >= moveHistory.length || botThinking} onClick={() => gotoPly(cursor + 1)}><BoardActionIcon name="redo" /></button>
            <button title="Restart position" aria-label="Restart position" onClick={resetGame}><BoardActionIcon name="restart" /></button>
            <button title="Flip board" aria-label="Flip board" onClick={() => setFlipped((value) => !value)}><BoardActionIcon name="flip" /></button>
            <PlayerModeControl
              kind="premove-action"
              label="Premove"
              enabled={premoveEnabled}
              expanded={premovePickerOpen}
              selectedColor={premoveColor}
              count={premoveQueue.length}
              onToggle={() => {
                if (premoveEnabled) {
                  setPremoveEnabled(false)
                } else {
                  setAutoPlayPickerOpen(false)
                  setPremovePickerOpen((open) => !open)
                }
              }}
              onSelect={(color) => {
                if (color !== premoveColorRef.current) clearPremoveQueue()
                premoveColorRef.current = color
                setPremoveColor(color)
                setPremoveEnabled(true)
                setPremovePickerOpen(false)
                setPremoveAdvice([])
                setError('')
              }}
            />
          </div>}
        </div>

        <aside className="side-panel">
          <div className="panel-heading">
            <div>
              <span className="panel-title">{mode === 'edit' ? 'Position editor' : mode === 'pgn' ? 'Game review' : 'Analysis'}</span>
              <span className="panel-subtitle">{mode === 'edit' ? 'BUILD A POSITION' : mode === 'pgn' ? 'PGN WORKSPACE' : status.toUpperCase()}</span>
            </div>
            <div className="panel-heading-actions">
              {mode !== 'edit' && <button className={explorerOpen ? 'explorer-trigger active' : 'explorer-trigger'} onClick={() => explorerOpen ? setExplorerOpen(false) : void loadExplorer()}>{explorerOpen ? 'Hide Explorer' : 'Explorer'}</button>}
              <span className={'engine-status' + (engineStatus === 'Ready' ? ' ready' : '')}>{mode === 'edit' ? 'EDITOR' : engineStatus}</span>
            </div>
          </div>

          {explorerOpen && mode !== 'edit' && (
            <section className="explorer-panel">
              <div className="explorer-heading">
                <div>
                  <span className="section-label">LICHESS DATABASE</span>
                  <strong>{explorerData?.opening ? explorerData.opening.name : 'Opening Explorer'}</strong>
                </div>
                {explorerData && !explorerStale && <span className="explorer-sample">{formatGameCount(explorerData.white + explorerData.draws + explorerData.black)} games</span>}
              </div>
              {explorerLoading && <p className="muted explorer-message">Loading position statistics…</p>}
              {explorerError && <p className="explorer-error">{explorerError}</p>}
              {explorerData && !explorerStale && (() => {
                const total = outcomePercentages(explorerData.white, explorerData.draws, explorerData.black)
                const whiteToMove = game.turn() === 'w'
                const currentWins = whiteToMove ? total.white : total.black
                const currentLosses = whiteToMove ? total.black : total.white
                return (
                  <>
                    <div className="explorer-results">
                      <span>W {currentWins.toFixed(0)}%</span>
                      <span>D {total.draws.toFixed(0)}%</span>
                      <span>L {currentLosses.toFixed(0)}%</span>
                    </div>
                    <div className="explorer-bar">
                      <i style={{ width: total.white + '%' }} />
                      <i style={{ width: total.draws + '%' }} />
                      <i style={{ width: total.black + '%' }} />
                    </div>
                    {explorerData.moves.length > 0 ? (
                      <div className="explorer-moves">
                        {explorerData.moves.slice(0, 8).map((move) => {
                          const stats = outcomePercentages(move.white, move.draws, move.black)
                          const wins = whiteToMove ? stats.white : stats.black
                          const losses = whiteToMove ? stats.black : stats.white
                          return (
                            <div className="explorer-move" key={move.uci}>
                              <strong>{move.san}</strong>
                              <span>W {wins.toFixed(0)} · D {stats.draws.toFixed(0)} · L {losses.toFixed(0)}</span>
                              <small>{formatGameCount(stats.total)} games</small>
                            </div>
                          )
                        })}
                      </div>
                    ) : <p className="muted explorer-message">No recorded games for this position.</p>}
                  </>
                )
              })()}
              {explorerData && explorerStale && (
                <div className="explorer-stale">
                  <span>Position changed.</span>
                  <button onClick={loadExplorer}>Update</button>
                </div>
              )}
              {!explorerLoading && !explorerData && !explorerError && (
                <p className="muted explorer-message">Load game statistics from Lichess. Internet connection required.</p>
              )}
            </section>
          )}

          {opening && mode !== 'edit' && (
            <div className="opening-caption">
              <span>{opening.eco}</span>
              <strong>{opening.name}</strong>
            </div>
          )}

          {mode === 'edit' ? (
            <div className="panel-content">
              <div className="editor-row editor-modes">
                <button className={!placeMode ? 'selected' : ''} onClick={() => { setPlaceMode(false); setDeleteMode(false) }}>Move</button>
                <button className={placeMode && !deleteMode ? 'selected' : ''} onClick={() => { setPlaceMode(true); setDeleteMode(false) }}>Place</button>
                <button className={deleteMode ? 'selected danger' : ''} onClick={() => { setDeleteMode(true); setPlaceMode(true) }}>Erase</button>
              </div>
              <div className="editor-row color-row">
                <span>Piece color</span>
                <button className={editorColor === 'white' ? 'selected' : ''} onClick={() => setEditorColor('white')}>White</button>
                <button className={editorColor === 'black' ? 'selected' : ''} onClick={() => setEditorColor('black')}>Black</button>
              </div>
              <div className="piece-palette">
                {ROLES.map((role) => {
                  const letter = ROLE_LETTERS[role]
                  const glyph = GLYPHS[editorColor === 'white' ? letter : letter.toLowerCase()]
                  return (
                    <button
                      key={role}
                      className={!deleteMode && editorRole === role ? 'chosen' : ''}
                      onClick={() => { setEditorRole(role); setDeleteMode(false); setPlaceMode(true) }}
                      aria-label={role}
                    >
                      {glyph}
                    </button>
                  )
                })}
              </div>
              <p className="muted hint">{placeMode ? (deleteMode ? 'Tap a square to remove its piece.' : 'Tap a square to place the selected piece.') : 'Drag pieces freely to rearrange the board.'}</p>

              <label className="field-label">Side to move</label>
              <select value={editorFen.split(/\s+/)[1] || 'w'} onChange={(event) => setEditorField(1, event.target.value)}>
                <option value="w">White</option>
                <option value="b">Black</option>
              </select>

              <div className="fen-grid">
                <label>Castling rights<input value={editorFen.split(/\s+/)[2] || '-'} onChange={(event) => setEditorField(2, event.target.value || '-')} /></label>
                <label>En passant<input value={editorFen.split(/\s+/)[3] || '-'} onChange={(event) => setEditorField(3, event.target.value || '-')} /></label>
                <label>Halfmove<input type="number" min="0" value={editorFen.split(/\s+/)[4] || '0'} onChange={(event) => setEditorField(4, event.target.value || '0')} /></label>
                <label>Fullmove<input type="number" min="1" value={editorFen.split(/\s+/)[5] || '1'} onChange={(event) => setEditorField(5, event.target.value || '1')} /></label>
              </div>
              <label className="field-label">FEN</label>
              <textarea className="fen-input" value={editorFen} onChange={(event) => { editorFenRef.current = event.target.value; setEditorFen(event.target.value) }} rows={3} spellCheck={false} />
              <div className="button-row">
                <button className="secondary" onClick={loadEditorFen}>Load FEN</button>
                <button className="secondary" onClick={clearEditorBoard}>Clear</button>
                <button className="primary" onClick={applyEditorPosition}>Analyze</button>
              </div>
            </div>
          ) : mode === 'pgn' ? (
            <div className="panel-content">
              <textarea
                className="pgn-input"
                value={pgnText}
                onChange={(event) => setPgnText(event.target.value)}
                placeholder={'[Event "Casual Game"]\n\n1. e4 e5 2. Nf3 Nc6'}
                rows={5}
                spellCheck={false}
              />
              <div className="button-row import-row">
                <label className="file-button">
                  Open PGN<input type="file" accept=".pgn,.txt,text/plain" onChange={readPgnFile} />
                </label>
                <button className="primary" onClick={importPgn}>Load game</button>
              </div>
              <div className="review-action-row">
                <button className="review-action" onClick={reviewing ? () => cancelReview(true) : () => runReview()}
                  disabled={!reviewing && (moveHistory.length === 0 || engineStatus === 'Loading engine' || engineStatus === 'Engine unavailable')}>
                  {reviewing ? 'Cancel review' : gameReview ? 'Review again' : 'Review game'}
                </button>
                {reviewProgress && <span>{reviewProgress.done}/{reviewProgress.total} positions</span>}
              </div>
              {gameReview && (
                <>
                <div className="evaluation-graph">
                  <div className="section-label">EVALUATION</div>
                  <svg viewBox="0 0 300 64" preserveAspectRatio="none" role="img" aria-label="White-perspective evaluation over the game">
                    <line x1="0" y1="32" x2="300" y2="32" />
                    <polyline points={graphCoordinates} />
                  </svg>
                </div>
                <div className="review-summary">
                  <div><span>White</span><strong>{gameReview.whiteAccuracy === null ? '—' : gameReview.whiteAccuracy + '%'}</strong></div>
                  <div><span>Black</span><strong>{gameReview.blackAccuracy === null ? '—' : gameReview.blackAccuracy + '%'}</strong></div>
                  <small>EP-based estimate · {gameReview.analyzedMoves}/{gameReview.moves.length} moves rated · not Chess.com CAPS2</small>
                </div>
                <button className="annotated-export" onClick={() => copyPgn(true)}>Copy annotated PGN</button>
                </>
              )}
              <div className="review-controls">
                <button onClick={() => gotoPly(0)} disabled={reviewing || cursor === 0}>⇤</button>
                <button onClick={() => gotoPly(cursor - 1)} disabled={reviewing || cursor === 0}>‹</button>
                <span>{cursor} / {moveHistory.length}</span>
                <button onClick={() => gotoPly(cursor + 1)} disabled={reviewing || cursor >= moveHistory.length}>›</button>
                <button onClick={() => gotoPly(moveHistory.length)} disabled={reviewing || cursor >= moveHistory.length}>⇥</button>
              </div>
              <div className="move-list">
                {movePairs.map((pair) => (
                  <div className="move-row" key={pair.number}>
                    <span className="move-number">{pair.number}.</span>
                    <button className={cursor === pair.whitePly ? 'current' : ''} disabled={reviewing || botThinking} onClick={() => gotoPly(pair.whitePly)}>
                      {pair.white?.san ?? ''}
                      {gradeForPly(pair.whitePly) && <GradeBadge grade={gradeForPly(pair.whitePly)!.grade} className="grade-badge move-grade-icon" />}
                    </button>
                    <button className={cursor === pair.blackPly ? 'current' : ''} disabled={reviewing || botThinking || !pair.black} onClick={() => gotoPly(pair.blackPly)}>
                      {pair.black?.san ?? ''}
                      {gradeForPly(pair.blackPly) && <GradeBadge grade={gradeForPly(pair.blackPly)!.grade} className="grade-badge move-grade-icon" />}
                    </button>
                  </div>
                ))}
                {!movePairs.length && <p className="muted empty-state">Load a PGN to review every move.</p>}
              </div>
            </div>
          ) : (
            <div className="panel-content">
              <div className="eval-summary">
                <div className="eval-number">{scoreText}</div>
                <div className="analysis-meta"><span>Depth {primaryLine?.depth ?? '—'} · {compactNodes(primaryLine?.nodes)} nodes</span><span>Stockfish 19 Lite</span></div>
              </div>

              <div className="analysis-controls">
                <label>Depth <b>{depth}</b><input type="range" min="8" max="20" value={depth} onChange={(event) => setDepth(Number(event.target.value))} /></label>
                <label>Lines<select value={multiPv} onChange={(event) => setMultiPv(Number(event.target.value))}><option value="1">1</option><option value="2">2</option><option value="3">3</option></select></label>
              </div>

              <div className="best-lines">
                {premoveEnabled && game.turn() !== premoveColor ? (
                  <>
                    <div className="section-label">ROBUST PREMOVE CANDIDATES</div>
                    {premoveAdvice.map((advice, index) => (
                      <div className="pv-line premove-advice-line" key={advice.uci}>
                        <div className={index === 0 ? 'pv-score best' : 'pv-score'}>
                          {(advice.score > 0 ? '+' : '') + advice.score.toFixed(2)}
                        </div>
                        <div className="pv-content">
                          <span className="pv-tag">{index === 0 ? 'MOST ROBUST' : 'ALT ' + (index + 1)}</span>
                          <p>{advice.san}</p>
                          <small>Legal after {advice.legalCount}/{advice.total} replies · scored in {advice.rankedCount}</small>
                        </div>
                      </div>
                    ))}
                    {!premoveAdvice.length && (
                      <p className="muted empty-state">
                        {premoveSearchProgress
                          ? `Checking opponent replies ${premoveSearchProgress.done}/${premoveSearchProgress.total}…`
                          : 'No robust candidate found for this position.'}
                      </p>
                    )}
                    <p className="premove-method-note">Every legal opponent reply is checked. The strongest queueable candidates are then scored separately in each resulting position. If a premove becomes illegal, it is treated as cancelled and the turn stays with you. The orange arrow marks the most reliable candidate at the selected ELO. Below 1320, Stockfish strength is approximated with reduced search depth.</p>
                  </>
                ) : (
                  <>
                    <div className="section-label">ENGINE LINES</div>
                    {pvLines.map((line) => (
                      <div className="pv-line" key={line.multipv}>
                        <div className={line.multipv === 1 ? 'pv-score best' : 'pv-score'}>{scoreLabel(line, game.turn())}</div>
                        <div className="pv-content">
                          <span className="pv-tag">{line.multipv === 1 ? 'BEST' : 'ALT ' + line.multipv}</span>
                          <p>{lineToSan(game.fen(), line.pv) || 'Calculating…'}</p>
                        </div>
                      </div>
                    ))}
                    {!pvLines.length && <p className="muted empty-state">{engineStatus === 'Engine unavailable' ? 'Engine could not start.' : 'Waiting for engine…'}</p>}
                  </>
                )}
              </div>

              {autoPlay && <div className="autoplay-status">{botThinking ? 'Auto Play is moving ' : 'Auto Play controls '}{autoPlayColor === 'w' ? 'White' : 'Black'} · {autoElo} ELO</div>}


            </div>
          )}

          {error && <p className="error-message">{error}</p>}
          <footer className="panel-footer">
            <span>LOCAL ANALYSIS · NO ACCOUNT</span>
            <a href="/LICENSE" target="_blank" rel="noreferrer">GPL-3.0 · NO WARRANTY</a>
          </footer>
        </aside>
      </section>
      </div>
    </main>
  )
}
