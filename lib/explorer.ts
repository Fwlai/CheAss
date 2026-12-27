export type ExplorerMove = {
  uci: string
  san: string
  averageRating: number
  white: number
  draws: number
  black: number
  opening: { eco: string; name: string } | null
}

export type ExplorerData = {
  opening: { eco: string; name: string } | null
  white: number
  draws: number
  black: number
  moves: ExplorerMove[]
}

const cache = new Map<string, ExplorerData>()
const CACHE_LIMIT = 24

export function explorerKey(fen: string, moves: string[]) {
  return fen + '|' + moves.join(',')
}

export function cachedExplorer(key: string) {
  const value = cache.get(key)
  if (value) {
    cache.delete(key)
    cache.set(key, value)
  }
  return value
}

export async function fetchExplorer(
  fen: string,
  moves: string[],
  signal: AbortSignal,
): Promise<ExplorerData> {
  const key = explorerKey(fen, moves)
  const cached = cachedExplorer(key)
  if (cached) return cached

  const params = new URLSearchParams({
    variant: 'standard',
    fen,
    moves: '10',
    topGames: '0',
    recentGames: '0',
  })
  if (moves.length) params.set('play', moves.join(','))

  const response = await fetch('https://explorer.lichess.org/lichess?' + params.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
    credentials: 'omit',
  })

  if (!response.ok) {
    if (response.status === 429) throw new Error('Opening Explorer is rate-limited. Try again in a moment.')
    if (response.status >= 500) throw new Error('Lichess Opening Explorer is temporarily unavailable.')
    throw new Error('Could not load opening statistics for this position.')
  }

  const data = await response.json() as ExplorerData
  if (!data || !Array.isArray(data.moves)) {
    throw new Error('Opening Explorer returned an unexpected response.')
  }

  cache.set(key, data)
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (!oldest) break
    cache.delete(oldest)
  }
  return data
}

export function formatGameCount(value: number) {
  if (value >= 1_000_000) return (value / 1_000_000).toFixed(1) + 'M'
  if (value >= 10_000) return Math.round(value / 1_000) + 'k'
  return value.toLocaleString()
}

export function outcomePercentages(white: number, draws: number, black: number) {
  const total = white + draws + black
  if (!total) return { white: 0, draws: 0, black: 0, total: 0 }
  return {
    white: (white / total) * 100,
    draws: (draws / total) * 100,
    black: (black / total) * 100,
    total,
  }
}
