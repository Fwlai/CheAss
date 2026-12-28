import { Chess, type Move } from 'chess.js'
import type { EngineLine } from './engine'

export type MoveGrade = 'Book' | 'Brilliant' | 'Best' | 'Excellent' | 'Good' | 'Inaccuracy' | 'Mistake' | 'Blunder' | 'Missed Win' | 'Unrated'

export type MoveReview = {
  ply: number
  color: 'w' | 'b'
  grade: MoveGrade
  expectedPointsLoss: number | null
}

export type GameReview = {
  moves: MoveReview[]
  evaluations: (number | null)[]
  whiteAccuracy: number | null
  blackAccuracy: number | null
  analyzedMoves: number
}

function expectedPoints(wdl: [number, number, number], side: 'win' | 'loss') {
  const [win, draw, loss] = wdl
  return (side === 'win' ? win : loss) / 1000 + draw / 2000
}

export function classifyExpectedPointsLoss(loss: number): MoveGrade {
  if (loss < 0.002) return 'Best'
  if (loss < 0.02) return 'Excellent'
  if (loss < 0.05) return 'Good'
  if (loss < 0.10) return 'Inaccuracy'
  if (loss < 0.20) return 'Mistake'
  return 'Blunder'
}

function sideAccuracy(moves: MoveReview[], color: 'w' | 'b') {
  const losses = moves
    .filter((move) => move.color === color && move.grade !== 'Book' && move.expectedPointsLoss !== null)
    .map((move) => move.expectedPointsLoss as number)
  if (!losses.length) return null
  const averageLoss = losses.reduce((sum, loss) => sum + loss, 0) / losses.length
  return Math.round(Math.max(0, Math.min(1, 1 - averageLoss)) * 100)
}

export function buildGameReview(moves: Move[], positions: (EngineLine | null)[], turns: ('w' | 'b')[], bookFlags: boolean[] = [], positionFens: string[] = []): GameReview {
  const reviewed: MoveReview[] = moves.map((move, index) => {
    const before = positions[index]?.wdl
    const after = positions[index + 1]?.wdl
    if (!before || !after) {
      return { ply: index + 1, color: move.color, grade: 'Unrated', expectedPointsLoss: null }
    }

    if (bookFlags[index]) {
      return { ply: index + 1, color: move.color, grade: 'Book', expectedPointsLoss: null }
    }

    const bestExpected = expectedPoints(before, 'win')
    const actualExpected = expectedPoints(after, 'loss')
    const loss = Math.max(0, Math.min(1, bestExpected - actualExpected))
    const missedWin = bestExpected >= 0.90 && actualExpected < 0.80 && loss >= 0.10
    let brilliant = false
    const beforeBestMove = positions[index]?.pv[0]
    const afterFen = positionFens[index + 1]
    const playedUci = move.from + move.to + (move.promotion ?? '')
    if (!missedWin && loss < 0.003 && beforeBestMove === playedUci && afterFen && move.piece !== 'p' && move.piece !== 'k') {
      try {
        const afterPosition = new Chess(afterFen)
        const legalReplies = afterPosition.moves({ verbose: true })
        const opponentCanTake = legalReplies.some((reply) => reply.to === move.to && Boolean(reply.captured))
        const bestReply = positions[index + 1]?.pv[0]
        const engineDeclinesCapture = bestReply !== undefined && bestReply.length >= 4 && bestReply.slice(2, 4) !== move.to
        brilliant = opponentCanTake && engineDeclinesCapture
      } catch {
        brilliant = false
      }
    }
    return {
      ply: index + 1,
      color: move.color,
      grade: missedWin ? 'Missed Win' : brilliant ? 'Brilliant' : classifyExpectedPointsLoss(loss),
      expectedPointsLoss: loss,
    }
  })

  const evaluations = positions.map((line, index) => {
    if (!line) return null
    const side = turns[index] ?? 'w'
    const score = line.mate !== null
      ? (line.mate > 0 ? 10 : -10)
      : line.score
    return score * (side === 'w' ? 1 : -1)
  })

  return {
    moves: reviewed,
    evaluations,
    whiteAccuracy: sideAccuracy(reviewed, 'w'),
    blackAccuracy: sideAccuracy(reviewed, 'b'),
    analyzedMoves: reviewed.filter((move) => move.expectedPointsLoss !== null).length,
  }
}
