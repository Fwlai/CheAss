import { mkdir, writeFile, stat } from 'node:fs/promises'

const version = '19.0.2'
const target = 'public/engine/' + version
const files = ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm']
const sources = [
  'https://github.com/nmrugg/stockfish.js/releases/download/v' + version + '/',
  'https://unpkg.com/stockfish@' + version + '/bin/',
  'https://fastly.jsdelivr.net/npm/stockfish@' + version + '/bin/',
  'https://cdn.jsdelivr.net/npm/stockfish@' + version + '/bin/',
]

await mkdir(target, { recursive: true })

for (const file of files) {
  const minimum = file.endsWith('.wasm') ? 1000000 : 10000
  if (!process.env.CHEASS_REFRESH_ASSETS) {
    try {
      const existing = await stat(target + '/' + file)
      if (existing.size >= minimum) {
        console.log('Using cached ' + file + ' (' + existing.size + ' bytes)')
        continue
      }
    } catch { /* fetch the missing asset */ }
  }
  let asset = null
  const failures = []
  for (const source of sources) {
    try {
      const response = await fetch(source + file, {
        redirect: 'follow',
        signal: AbortSignal.timeout(90000),
        headers: { 'User-Agent': 'cheass-build/0.2.0' },
      })
      if (!response.ok) {
        failures.push(source + file + ': HTTP ' + response.status)
        continue
      }
      const bytes = Buffer.from(await response.arrayBuffer())
      if (bytes.length < minimum) {
        failures.push(source + file + ': unexpected file size ' + bytes.length)
        continue
      }
      asset = bytes
      break
    } catch (error) {
      failures.push(source + file + ': ' + String(error))
    }
  }
  if (!asset) {
    throw new Error('Could not download ' + file + '. Sources tried:\n' + failures.join('\n'))
  }
  await writeFile(target + '/' + file, asset)
  console.log('Fetched ' + file + ' (' + asset.length + ' bytes)')
}

console.log('Stockfish 19 Lite single-thread engine is ready.')

try {
  const existing = await stat('public/openings.json')
  if (existing.size >= 100000 && !process.env.CHEASS_REFRESH_ASSETS) {
    console.log('Using cached opening database (' + existing.size + ' bytes).')
    process.exit(0)
  }
} catch { /* build the opening database */ }

const openingFiles = ['a.tsv', 'b.tsv', 'c.tsv', 'd.tsv', 'e.tsv']
const openingSources = [
  'https://raw.githubusercontent.com/lichess-org/chess-openings/master/',
  'https://cdn.jsdelivr.net/gh/lichess-org/chess-openings@master/',
]
const openingMap = new Map()

function openingMoves(pgn) {
  return pgn
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\$\d+/g, ' ')
    .replace(/\d+\.(?:\.\.)?/g, ' ')
    .replace(/1-0|0-1|1\/2-1\/2|\*/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .join(' ')
}

for (const file of openingFiles) {
  let source = null
  const failures = []
  for (const base of openingSources) {
    try {
      const response = await fetch(base + file, {
        redirect: 'follow',
        signal: AbortSignal.timeout(60000),
        headers: { 'User-Agent': 'cheass-build/0.2.0' },
      })
      if (!response.ok) {
        failures.push(base + file + ': HTTP ' + response.status)
        continue
      }
      source = await response.text()
      break
    } catch (error) {
      failures.push(base + file + ': ' + String(error))
    }
  }
  if (!source) throw new Error('Could not download opening data ' + file + ': ' + failures.join('; '))

  const rows = source.split(/\r?\n/)
  for (const row of rows.slice(1)) {
    const [eco, name, pgn] = row.split('\t')
    if (!eco || !name || !pgn) continue
    const moves = openingMoves(pgn)
    if (moves && !openingMap.has(moves)) openingMap.set(moves, [moves, eco, name])
  }
}

const openingData = JSON.stringify(Array.from(openingMap.values()))
await writeFile('public/openings.json', openingData)
console.log('Prepared ' + openingMap.size + ' offline opening lines (' + openingData.length + ' bytes).')
