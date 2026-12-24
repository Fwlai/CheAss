import { mkdir, copyFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'

const source = 'node_modules/stockfish/bin'
const target = 'public/engine'
const files = ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm']

if (!existsSync(source)) {
  throw new Error('Stockfish package not found. Run npm install first.')
}

await mkdir(target, { recursive: true })
for (const file of files) {
  await copyFile(`${source}/${file}`, `${target}/${file}`)
}
console.log('Stockfish lite single-thread engine ready.')
