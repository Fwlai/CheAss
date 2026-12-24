import type { Move } from 'chess.js'
import type { EngineLine } from './engine'

export type MoveGrade = 'Best' | 'Excellent' | 'Good' | 'Inaccuracy' | 'Mistake' | 'Blunder' | 'Unrated'

export type MoveReview = {
  ply: number
  color: 'w' | 'b'
  grade: MoveGrade
  expectedPointsLoss: number | null
}

export type GameReview = {
  moves: MoveReview[]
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
    .filter((move) => move.color === color && move.expectedPointsLoss !== null)
    .map((move) => move.expectedPointsLoss as number)
  if (!losses.length) return null
  const averageLoss = losses.reduce((sum, loss) => sum + loss, 0) / losses.length
  return Math.round(Math.max(0, Math.min(1, 1 - averageLoss)) * 100)
}

export function buildGameReview(moves: Move[], positions: (EngineLine | null)[]): GameReview {
  const reviewed: MoveReview[] = moves.map((move, index) => {
    const before = positions[index]?.wdl
    const after = positions[index + 1]?.wdl
    if (!before || !after) {
      return { ply: index + 1, color: move.color, grade: 'Unrated', expectedPointsLoss: null }
    }

    const bestExpected = expectedPoints(before, 'win')
    const actualExpected = expectedPoints(after, 'loss')
    const loss = Math.max(0, Math.min(1, bestExpected - actualExpected))
    return {
      ply: index + 1,
      color: move.color,
      grade: classifyExpectedPointsLoss(loss),
      expectedPointsLoss: loss,
    }
  })

  return {
    moves: reviewed,
    whiteAccuracy: sideAccuracy(reviewed, 'w'),
    blackAccuracy: sideAccuracy(reviewed, 'b'),
    analyzedMoves: reviewed.filter((move) => move.expectedPointsLoss !== null).length,
  }
}
