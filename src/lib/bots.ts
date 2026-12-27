export type BotProfile = {
  id: string
  name: string
  rating: number
  description: string
  depth: number
  custom?: boolean
}

const STORAGE_KEY = 'cheass:bot-profiles:v1'

export const DEFAULT_BOTS: BotProfile[] = [
  {
    id: 'rookie',
    name: 'Rookie',
    rating: 350,
    description: 'A relaxed first opponent. Take your time and learn the board.',
    depth: 4,
  },
  {
    id: 'sprout',
    name: 'Sprout',
    rating: 700,
    description: 'A friendly club player who spots simple tactics.',
    depth: 6,
  },
  {
    id: 'rook',
    name: 'Rook',
    rating: 1050,
    description: 'A steady opponent with a sharper eye for loose pieces.',
    depth: 8,
  },
  {
    id: 'vanguard',
    name: 'Vanguard',
    rating: 1450,
    description: 'A demanding opponent that looks several moves ahead.',
    depth: 11,
  },
]

export function loadBotProfiles(): BotProfile[] {
  if (typeof localStorage === 'undefined') return [...DEFAULT_BOTS]
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]') as unknown
    if (!Array.isArray(saved)) return [...DEFAULT_BOTS]
    const custom = saved.filter((item): item is BotProfile =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof item.id === 'string' &&
      item.id.startsWith('custom-') &&
      typeof item.name === 'string' &&
      typeof item.rating === 'number' &&
      typeof item.description === 'string' &&
      typeof item.depth === 'number',
    )
    return [...DEFAULT_BOTS, ...custom.map((bot) => ({ ...bot, custom: true }))]
  } catch {
    return [...DEFAULT_BOTS]
  }
}

export function persistBotProfiles(profiles: BotProfile[]) {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profiles.filter((bot) => bot.custom)))
  } catch {
    // The built-in bots remain available when browser storage is unavailable.
  }
}

export function createCustomBot(name: string, rating: number, description: string): BotProfile {
  const safeRating = Math.max(100, Math.min(3000, Math.round(rating)))
  const depth = Math.max(3, Math.min(14, 4 + Math.round((safeRating - 300) / 210)))
  return {
    id: 'custom-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
    name: name.trim(),
    rating: safeRating,
    description: description.trim() || 'A custom opponent made in cheass.',
    depth,
    custom: true,
  }
}
