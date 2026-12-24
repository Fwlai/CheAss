import { mkdir, writeFile } from 'node:fs/promises'

const target = 'public/engine'
const version = '19.0.2'
const files = ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm']
const sources = [
  'https://github.com/nmrugg/stockfish.js/releases/download/v' + version + '/',
  'https://unpkg.com/stockfish@' + version + '/bin/',
  'https://fastly.jsdelivr.net/npm/stockfish@' + version + '/bin/',
  'https://cdn.jsdelivr.net/npm/stockfish@' + version + '/bin/',
]

await mkdir(target, { recursive: true })

for (const file of files) {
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
      const minimum = file.endsWith('.wasm') ? 1000000 : 10000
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
