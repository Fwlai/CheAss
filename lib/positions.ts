import { Chess, type Square } from 'chess.js'

export const PIECES = ['K', 'Q', 'R', 'B', 'N', 'P', 'k', 'q', 'r', 'b', 'n', 'p'] as const
export type PieceCode = typeof PIECES[number]

export function boardToFen(board: (PieceCode | null)[][], turn: 'w' | 'b') {
  const rows = board.map((row) => {
    let output = ''
    let empty = 0
    for (const piece of row) {
      if (!piece) empty++
      else {
        if (empty) output += empty
        output += piece
        empty = 0
      }
    }
    if (empty) output += empty
    return output
  })
  return `${rows.join('/')} ${turn} - - 0 1`
}

export function fenToBoard(fen: string): (PieceCode | null)[][] {
  const placement = fen.split(' ')[0]
  return placement.split('/').map((rank) => {
    const row: (PieceCode | null)[] = []
    for (const char of rank) {
      if (/^[1-8]$/.test(char)) {
        for (let i = 0; i < Number(char); i++) row.push(null)
      } else if (PIECES.includes(char as PieceCode)) row.push(char as PieceCode)
    }
    return row
  })
}

export function isValidFen(fen: string) {
  try {
    new Chess(fen)
    return true
  } catch {
    return false
  }
}

export function squareAt(row: number, col: number): Square {
  return `${'abcdefgh'[col]}${8 - row}` as Square
}