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

type LineListener = (lines: EngineLine[], fen: string) => void
type VoidListener = () => void
type BestMoveListener = (move: string, lines: EngineLine[], fen: string) => void
type SearchRequest = { fen: string; depth: number; multiPv: number; searchMoves?: string[] }

export class ChessEngine {
  private worker: Worker | null = null
  private lineListeners = new Set<LineListener>()
  private readyListeners = new Set<VoidListener>()
  private bestMoveListeners = new Set<BestMoveListener>()
  private errorListeners = new Set<VoidListener>()
  private lines = new Map<number, EngineLine>()
  private ready = false
  private multiPv = 2
  private strengthElo: number | null = null
  private premoveStrengthMode = false
  private searching = false
  private activeFen = ''
  private stopping = false
  private pendingSearch: SearchRequest | null = null
  private notifyTimer: ReturnType<typeof setTimeout> | null = null

  start() {
    if (this.worker) return
    this.worker = new Worker(import.meta.env.BASE_URL + 'engine/19.0.2/stockfish-19-lite-single.js')
    this.worker.onmessage = (event: MessageEvent<string>) => this.handleMessage(String(event.data))
    this.worker.onerror = () => this.errorListeners.forEach((listener) => listener())
    this.worker.postMessage('uci')
  }

  private emitLines() {
    if (this.notifyTimer !== null) return
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null
      const snapshot = Array.from(this.lines.values()).sort((a, b) => a.multipv - b.multipv)
      this.lineListeners.forEach((listener) => listener(snapshot, this.activeFen))
    }, 90)
  }

  private flushLines() {
    if (this.notifyTimer !== null) {
      clearTimeout(this.notifyTimer)
      this.notifyTimer = null
    }
    const snapshot = Array.from(this.lines.values()).sort((a, b) => a.multipv - b.multipv)
    this.lineListeners.forEach((listener) => listener(snapshot, this.activeFen))
  }

  private handleMessage(line: string) {
    if (line === 'uciok') {
      this.worker?.postMessage('setoption name Hash value 32')
      this.worker?.postMessage('setoption name MultiPV value ' + this.multiPv)
      this.worker?.postMessage('setoption name UCI_ShowWDL value true')
      this.applyStrength()
      this.worker?.postMessage('isready')
      return
    }
    if (line === 'readyok') {
      this.ready = true
      const queued = this.pendingSearch
      this.pendingSearch = null
      if (queued) this.beginSearch(queued)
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
        this.emitLines()
      }
      return
    }
    if (line.startsWith('bestmove ')) {
      const move = line.split(/\s+/)[1] ?? '(none)'
      if (this.stopping) {
        this.searching = false
        this.stopping = false
        this.applyStrength()
        const next = this.pendingSearch
        this.pendingSearch = null
        if (next) this.beginSearch(next)
        return
      }
      this.searching = false
      this.flushLines()
      const lines = Array.from(this.lines.values()).sort((a, b) => a.multipv - b.multipv)
      this.bestMoveListeners.forEach((listener) => listener(move, lines, this.activeFen))
    }
  }

  getCurrentFen() {
    return this.activeFen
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

  onBestMove(listener: BestMoveListener) {
    this.bestMoveListeners.add(listener)
    return () => this.bestMoveListeners.delete(listener)
  }

  onError(listener: VoidListener) {
    this.errorListeners.add(listener)
    return () => this.errorListeners.delete(listener)
  }

  setStrength(elo: number) {
    this.premoveStrengthMode = false
    this.strengthElo = Math.max(100, Math.min(3000, Math.round(elo)))
    if (!this.ready) return
    if (this.searching) this.stop()
    else this.applyStrength()
  }

  setPremoveStrength(elo: number) {
    this.premoveStrengthMode = true
    this.strengthElo = Math.max(100, Math.min(3000, Math.round(elo)))
    if (!this.ready) return
    if (this.searching) this.stop()
    else this.applyStrength()
  }

  private applyStrength() {
    if (!this.worker) return
    if (this.strengthElo === null) {
      this.worker.postMessage('setoption name UCI_LimitStrength value false')
      this.worker.postMessage('setoption name Skill Level value 20')
      return
    }
    const elo = this.strengthElo
    if (elo >= 1320) {
      this.worker.postMessage('setoption name UCI_LimitStrength value true')
      this.worker.postMessage('setoption name UCI_Elo value ' + Math.min(3190, elo))
      this.worker.postMessage('setoption name Skill Level value 20')
    } else {
      this.worker.postMessage('setoption name UCI_LimitStrength value false')
      const skill = this.premoveStrengthMode ? 0 : Math.max(0, Math.min(20, Math.round((elo - 100) / 61)))
      this.worker.postMessage('setoption name Skill Level value ' + skill)
    }
  }

  private beginSearch(request: SearchRequest) {
    if (!this.worker || !this.ready) return
    if (this.multiPv !== request.multiPv) {
      this.multiPv = request.multiPv
      this.worker.postMessage('setoption name MultiPV value ' + request.multiPv)
    }
    this.activeFen = request.fen
    this.lines.clear()
    this.lineListeners.forEach((listener) => listener([], this.activeFen))
    this.worker.postMessage('position fen ' + request.fen)
    const searchMoves = request.searchMoves?.length ? ' searchmoves ' + request.searchMoves.join(' ') : ''
    this.worker.postMessage('go depth ' + request.depth + searchMoves)
    this.searching = true
  }

  analyze(fen: string, depth = 14, multiPv = 2, searchMoves?: string[]) {
    if (!this.worker) return
    const request: SearchRequest = { fen, depth, multiPv, ...(searchMoves?.length ? { searchMoves: [...searchMoves] } : {}) }
    if (!this.ready) {
      this.pendingSearch = request
      return
    }
    if (this.searching) {
      this.pendingSearch = request
      if (!this.stopping) {
        this.stopping = true
        this.worker.postMessage('stop')
      }
      return
    }
    if (this.stopping) {
      this.pendingSearch = request
      return
    }
    this.beginSearch(request)
  }

  setFullStrength() {
    this.premoveStrengthMode = false
    this.strengthElo = null
    if (!this.worker || !this.ready) return
    if (this.searching) this.stop()
    else this.applyStrength()
  }

  stop() {
    this.pendingSearch = null
    if (this.worker && this.searching && !this.stopping) {
      this.stopping = true
      this.worker.postMessage('stop')
    }
  }

  dispose() {
    if (this.notifyTimer !== null) {
      clearTimeout(this.notifyTimer)
      this.notifyTimer = null
    }
    this.worker?.postMessage('quit')
    this.worker?.terminate()
    this.worker = null
    this.ready = false
    this.searching = false
    this.stopping = false
    this.pendingSearch = null
    this.lines.clear()
  }
}
