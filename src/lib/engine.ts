export type EngineLine = {
  depth: number
  score: number
  mate: number | null
  pv: string[]
  multipv: number
  nodes: number
  nps: number
  time: number
  wdl: [number, number, number] | null
}

type LineListener = (lines: EngineLine[]) => void
type VoidListener = () => void

export class ChessEngine {
  private worker: Worker | null = null
  private lineListeners = new Set<LineListener>()
  private readyListeners = new Set<VoidListener>()
  private bestMoveListeners = new Set<(move: string) => void>()
  private errorListeners = new Set<VoidListener>()
  private lines = new Map<number, EngineLine>()
  private ready = false
  private multiPv = 2

  start() {
    if (this.worker) return
    this.worker = new Worker(import.meta.env.BASE_URL + 'engine/stockfish-19-lite-single.js')
    this.worker.onmessage = (event: MessageEvent<string>) => this.handleMessage(String(event.data))
    this.worker.onerror = () => this.errorListeners.forEach((listener) => listener())
    this.worker.postMessage('uci')
  }

  private handleMessage(line: string) {
    if (line === 'uciok') {
      this.worker?.postMessage('setoption name Hash value 32')
      this.worker?.postMessage('setoption name MultiPV value ' + this.multiPv)
      this.worker?.postMessage('setoption name UCI_ShowWDL value true')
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
      const multipv = Number(line.match(/\bmultipv (\d+)/)?.[1] ?? 1)
      const cp = line.match(/\bscore cp (-?\d+)/)
      const mate = line.match(/\bscore mate (-?\d+)/)
      const pv = line.match(/\bpv (.+)$/)?.[1]?.trim().split(/\s+/) ?? []
      const nodes = Number(line.match(/\bnodes (\d+)/)?.[1] ?? 0)
      const nps = Number(line.match(/\bnps (\d+)/)?.[1] ?? 0)
      const time = Number(line.match(/\btime (\d+)/)?.[1] ?? 0)
      const wdlMatch = line.match(/\bwdl (\d+) (\d+) (\d+)/)
      const wdl: [number, number, number] | null = wdlMatch
        ? [Number(wdlMatch[1]), Number(wdlMatch[2]), Number(wdlMatch[3])]
        : null
      if (depth && (cp || mate) && pv.length) {
        this.lines.set(multipv, {
          depth,
          score: cp ? Number(cp[1]) / 100 : 0,
          mate: mate ? Number(mate[1]) : null,
          pv,
          multipv,
          nodes,
          nps,
          time,
          wdl,
        })
        this.lineListeners.forEach((listener) => {
          listener(Array.from(this.lines.values()).sort((a, b) => a.multipv - b.multipv))
        })
      }
      return
    }
    if (line.startsWith('bestmove ')) {
      const move = line.split(/\s+/)[1]
      if (move && move !== '(none)') this.bestMoveListeners.forEach((listener) => listener(move))
    }
  }

  onLines(listener: LineListener) {
    this.lineListeners.add(listener)
    return () => this.lineListeners.delete(listener)
  }

  onReady(listener: VoidListener) {
    this.readyListeners.add(listener)
    if (this.ready) listener()
    return () => this.readyListeners.delete(listener)
  }

  onBestMove(listener: (move: string) => void) {
    this.bestMoveListeners.add(listener)
    return () => this.bestMoveListeners.delete(listener)
  }

  onError(listener: VoidListener) {
    this.errorListeners.add(listener)
    return () => this.errorListeners.delete(listener)
  }

  analyze(fen: string, depth = 14, multiPv = 2) {
    if (!this.worker || !this.ready) return
    this.worker.postMessage('stop')
    if (this.multiPv !== multiPv) {
      this.multiPv = multiPv
      this.worker.postMessage('setoption name MultiPV value ' + multiPv)
    }
    this.lines.clear()
    this.lineListeners.forEach((listener) => listener([]))
    this.worker.postMessage('position fen ' + fen)
    this.worker.postMessage('go depth ' + depth)
  }

  stop() {
    this.worker?.postMessage('stop')
  }

  dispose() {
    this.worker?.postMessage('quit')
    this.worker?.terminate()
    this.worker = null
    this.ready = false
    this.lines.clear()
  }
}
