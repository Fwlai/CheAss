import { mkdir, writeFile } from 'node:fs/promises'

const base = 'https://cdn.jsdelivr.net/npm/stockfish@19.0.2/bin/'
const target = 'public/engine'
const files = ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm']

await mkdir(target, { recursive: true })
for (const file of files) {
  const response = await fetch(base + file)
  if (!response.ok) throw new Error(`Could not download Stockfish asset: ${file} (${response.status})`)
  await writeFile(`${target}/${file}`, Buffer.from(await response.arrayBuffer()))
}
console.log('Stockfish lite single-thread engine downloaded.')
