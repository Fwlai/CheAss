export type EngineLine = {
  depth: number
  score: number
  mate: number | null
  pv: string[]
}

export class ChessEngine {
  private worker: Worker | null = null
  private listeners = new Set<(line: EngineLine) => void>()
  private readyListeners = new Set<() => void>()
  private bestMoveListeners = new Set<(move: string) => void>()
  private ready = false

  start() {
    if (this.worker) return
    this.worker = new Worker(`${import.meta.env.BASE_URL}engine/stockfish-19-lite-single.js`)
    this.worker.onmessage = (event: MessageEvent<string>) => {
      const line = String(event.data)
      if (line === 'uciok') {
        this.worker?.postMessage('isready')
        return
      }
      if (line === 'readyok') {
        this.ready = true
        this.readyListeners.forEach((listener) => listener())
        return
      }
      if (line.startsWith('info ')) {
        const depth = Number(line.match(/\bdepth (\d+)/)?.[1] ?? 0)
        const cp = line.match(/\bscore cp (-?\d+)/)
        const mate = line.match(/\bscore mate (-?\d+)/)
        const pv = line.match(/\bpv (.+)$/)?.[1]?.trim().split(/\s+/) ?? []
        if (depth && (cp || mate)) {
          this.listeners.forEach((listener) => listener({
            depth,
            score: cp ? Number(cp[1]) / 100 : 0,
            mate: mate ? Number(mate[1]) : null,
            pv
          }))
        }
        return
      }
      if (line.startsWith('bestmove ')) {
        const move = line.split(/\s+/)[1]
        if (move && move !== '(none)') this.bestMoveListeners.forEach((listener) => listener(move))
      }
    }
    this.worker.postMessage('uci')
  }

  onLine(listener: (line: EngineLine) => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  onReady(listener: () => void) {
    this.readyListeners.add(listener)
    if (this.ready) listener()
    return () => this.readyListeners.delete(listener)
  }

  onBestMove(listener: (move: string) => void) {
    this.bestMoveListeners.add(listener)
    return () => this.bestMoveListeners.delete(listener)
  }

  analyze(fen: string, depth = 14) {
    if (!this.worker || !this.ready) return
    this.worker.postMessage('stop')
    this.worker.postMessage(`position fen ${fen}`)
    this.worker.postMessage(`go depth ${depth}`)
  }

  stop() {
    this.worker?.postMessage('stop')
  }

  dispose() {
    this.worker?.postMessage('quit')
    this.worker?.terminate()
    this.worker = null
    this.ready = false
  }
}