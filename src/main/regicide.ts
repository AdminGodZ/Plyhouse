/**
 * Driver for Regicide, the checkers engine, over its own text protocol (Regicide's src/main.cpp).
 *
 * The protocol is close to UCI but not UCI:
 * - no `uci`/`isready` handshake: the engine prints a banner (`Regicide 0.2 (type 'help')`) and
 *   then reads commands;
 * - `position startpos | fen <FEN> [moves ...]`, `newgame`, `set threads|hash|egdb|book ...`,
 *   `go depth N | movetime MS | nodes N | infinite` (limits combine; the first reached ends it);
 * - `go` blocks the command loop until the search ends and there is no `stop`, so the only way to
 *   end a search early is to end the process. Cancelling a search kills it at once; a process that
 *   finished its search can take the next one and keeps its hash table;
 * - one line per search, no MultiPV and no searchmoves;
 * - `info depth D seldepth S score X nodes N nps N time T hashfull H tbhits T pv <moves>` after
 *   each completed iteration (and once with depth 0 for a book or database move), then
 *   `bestmove <move>` or `bestmove (none)`;
 * - mistakes are plain lines (`invalid fen`, `illegal move 9-14`, `unknown command: x`).
 *
 * Scores (src/eval.hpp) are in centi-men (100 = one man) from the side to move's point of view.
 * Proven results:
 * - |score| > 29000: a forced win found by the search, SCORE_WIN (30000) minus the plies up to
 *   and including the move that leaves the loser without a move;
 * - 15000 <= |score| <= 20000: a win the endgame database proves, SCORE_DB_WIN (20000) minus the
 *   plies to the database position and, where the tables have distances, the plies to the next
 *   conversion (a capture or man move). It is not a distance to the end of the game.
 * EngineLine reports both as `mate`, in moves like chess (plies rounded up to whole moves of the
 * side that wins), positive when White wins, with `cp` = ±(100000 − |mate|) from White's point of
 * view, as uci.ts does. A database win sets `proof: 'database'` and its distance is at least 1.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline'
import { BUNDLED_ENGINE_START_MS } from './bundled-engines'
import { MAX_THREADS, maxHash } from './engine-limits'
import { parseFen, toFen, type CheckersPosition } from '../shared/games/checkers/board'
import { findMove, legalMoves, playMove } from '../shared/games/checkers/moves'
import type {
  EngineLine,
  EngineOption,
  EngineProfile,
  SearchRequest,
  SearchResult
} from '../shared/types'
import { checkersMoveTime } from '../shared/validation'

/** Score constants of Regicide's src/eval.hpp. */
export const REGICIDE_SCORES = {
  win: 30000,
  mateBound: 29000,
  databaseWin: 20000,
  knownWin: 15000
} as const

export const REGICIDE_OPTION_NAMES = {
  threads: 'Threads',
  hash: 'Hash',
  database: 'Endgame database'
} as const

/** The settings Plyhouse offers for Regicide, in the shape of UCI options for the engine dialog. */
export const REGICIDE_OPTIONS: EngineOption[] = [
  { name: REGICIDE_OPTION_NAMES.threads, type: 'spin', default: '1', min: 1, max: MAX_THREADS },
  { name: REGICIDE_OPTION_NAMES.hash, type: 'spin', default: '64', min: 1, max: maxHash() },
  // A folder of Regicide's endgame database (egdb_gen), empty for none.
  { name: REGICIDE_OPTION_NAMES.database, type: 'string', default: '' }
]

export const REGICIDE_DEFAULT_OPTIONS: EngineProfile['options'] = { Threads: 1, Hash: 64 }

/** A Regicide score for the side to move as White's `cp`, and `mate` for a proven win or loss. */
export function regicideScore(
  raw: number,
  sideToMove: 'black' | 'white'
): Pick<EngineLine, 'cp' | 'mate' | 'proof'> {
  const sign = sideToMove === 'white' ? 1 : -1
  const magnitude = Math.abs(raw)
  // `+ 0` turns -0 (a level score with Black to move) into 0.
  if (magnitude < REGICIDE_SCORES.knownWin) return { cp: raw * sign + 0, mate: null }
  const database = magnitude <= REGICIDE_SCORES.databaseWin
  const plies = (database ? REGICIDE_SCORES.databaseWin : REGICIDE_SCORES.win) - magnitude
  // A database distance of 0 still needs a sign; a search loss in 0 plies (no move) is mate 0.
  const moves = Math.max(database ? 1 : 0, Math.ceil(plies / 2))
  const sideMate = raw > 0 ? moves : -moves
  const cp = sideMate === 0 ? -100000 : Math.sign(sideMate) * (100000 - moves)
  return {
    cp: cp * sign,
    mate: sideMate * sign + 0,
    ...(database ? { proof: 'database' as const } : {})
  }
}

/**
 * Engine move text as Plyhouse stores it. Regicide's `info ... pv` writes a capture with its two
 * end squares only (`9x27`), while `bestmove` and the move tree use every landing square
 * (`9x18x27`). Each move is replayed with the checkers rules and written in full; the line stops
 * at a move that is illegal, or ambiguous (two captures with the same ends). `first`, when given,
 * replaces the first move if its end squares agree.
 */
export function normalizeRegicideLine(
  position: CheckersPosition,
  moves: string[],
  first?: string
): string[] {
  const line: string[] = []
  let current = position
  for (const [index, text] of moves.entries()) {
    let move = findMove(current, text)
    if (index === 0 && first !== undefined) {
      const chosen = findMove(current, first)
      const ends = text.split(/[-xX:]/)
      if (chosen && String(chosen.from) === ends[0] && String(chosen.to) === ends.at(-1))
        move = chosen
    }
    if (!move) break
    line.push(move.text)
    current = playMove(current, move)
  }
  return line
}

/**
 * An `info` line as an EngineLine from White's point of view, or null when it has no line or its
 * first move cannot be read. `first` is the full text of the first move, when known.
 */
export function parseRegicideInfo(
  text: string,
  position: CheckersPosition,
  first?: string
): EngineLine | null {
  if (!text.startsWith('info ') || !text.includes(' pv ')) return null
  const score = text.match(/\bscore (-?\d+)\b/)
  if (!score) return null
  const pv = normalizeRegicideLine(position, text.split(' pv ')[1].trim().split(/\s+/), first)
  if (!pv.length) return null
  const n = (key: string): number =>
    Number(text.match(new RegExp('\\b' + key + ' (\\d+)'))?.[1] || 0)
  return {
    multipv: 1,
    depth: n('depth'),
    ...regicideScore(Number(score[1]), position.turn),
    nodes: n('nodes'),
    nps: n('nps'),
    pv
  }
}

/**
 * Search limits for a playing strength. Regicide has no strength setting, so a level caps the
 * depth and the nodes of each move and, below 1800, turns the opening book off (a weak player
 * should not know the book). Levels from 3000 play at full strength. The Elo labels are nominal:
 * they are not calibrated against rated players.
 *
 *   Elo     400  1000  1400   1800   2200    2600   3000
 *   depth     1     4     6      8     10      12   (none)
 *   nodes   100   838  3455  14251  58780  242446   (none)
 */
export function regicideStrength(
  elo: number
): { depth: number; nodes: number; book: boolean } | null {
  if (elo >= 3000) return null
  const above = Math.max(0, elo - 400)
  return {
    depth: Math.max(1, Math.min(30, Math.round(1 + above / 200))),
    nodes: Math.round(100 * 10 ** (above / 650)),
    book: elo >= 1800
  }
}

/**
 * The `go` command for a request. Live analysis without a time or node limit deepens until it is
 * cancelled (`go infinite`, which also skips the book and the database's instant answers, so the
 * position is always searched). Otherwise the limits follow uci.ts: a node limit, else a move
 * time, else the depth; a playing strength adds its depth and node caps.
 */
export function regicideGoCommand(request: SearchRequest): string {
  // Live analysis at unlimited depth (0) runs until cancelled; otherwise it honours the depth.
  if (
    request.channel === 'live' &&
    request.depth === 0 &&
    request.moveTime === undefined &&
    request.nodes === undefined
  )
    return 'go infinite'
  const strength =
    request.channel === 'play' && request.elo !== undefined ? regicideStrength(request.elo) : null
  const limits: string[] = []
  const time = checkersMoveTime(request)
  if (request.nodes !== undefined)
    limits.push(`nodes ${strength ? Math.min(request.nodes, strength.nodes) : request.nodes}`)
  else if (time) limits.push(`movetime ${Math.round(time)}`)
  else limits.push(`depth ${strength ? Math.min(request.depth, strength.depth) : request.depth}`)
  if (strength) {
    if (request.nodes === undefined) limits.push(`nodes ${strength.nodes}`)
    if (request.nodes !== undefined || time) limits.push(`depth ${strength.depth}`)
  }
  return `go ${limits.join(' ')}`
}

/** A folder setting with a leading `~` expanded; empty when no database is set. */
export function regicideDatabaseFolder(options: EngineProfile['options']): string {
  const value = String(options[REGICIDE_OPTION_NAMES.database] ?? '').trim()
  if (value === '~') return homedir()
  return value.startsWith('~/') ? homedir() + value.slice(1) : value
}

function spin(options: EngineProfile['options'], name: string, fallback: number): number {
  const option = REGICIDE_OPTIONS.find((option) => option.name === name)!
  const value = Number(options[name] ?? fallback)
  if (!Number.isFinite(value)) return fallback
  return Math.min(option.max!, Math.max(option.min!, Math.round(value)))
}

/** The `set` commands for a profile's options, in the order Regicide needs them. */
export function regicideSetup(options: EngineProfile['options']): string[] {
  const commands = [
    `set threads ${spin(options, REGICIDE_OPTION_NAMES.threads, 1)}`,
    `set hash ${spin(options, REGICIDE_OPTION_NAMES.hash, 64)}`
  ]
  const folder = regicideDatabaseFolder(options)
  if (folder) {
    if (/[\r\n\0]/.test(folder)) throw new Error('Invalid endgame database folder.')
    commands.push(`set egdb ${folder}`)
  }
  return commands
}

/** How Plyhouse starts and configures an engine that speaks Regicide's protocol. */
export interface CheckersEngineKind {
  /** The name used in messages before the banner gives the engine's own. */
  name: string
  /** Matches the banner line the engine prints when it starts. */
  banner: RegExp
  /** The `set` commands for a profile's options, sent before the first search. */
  setup: (options: EngineProfile['options']) => string[]
  /**
   * `set` commands for a review's engine process, after the profile's. A review grades with the
   * engine's own judgement of every legal move: the book is turned off for it separately.
   */
  reviewSetup?: string[]
}

export const REGICIDE_KIND: CheckersEngineKind = {
  name: 'Regicide',
  banner: /^Regicide\b/,
  setup: regicideSetup,
  // The avoid list drops root moves the book marks as never played; review weighs every move.
  reviewSetup: ['set avoid 0']
}

interface ActiveSearch {
  request: SearchRequest
  position: CheckersPosition
  iterations: Map<number, EngineLine>
  /** The last `info` text, kept when its first move could not be read (see onLine). */
  lastInfo: string | null
  searchedNodes: number
  startedAt: number
  resolve: (value: SearchResult) => void
  reject: (error: Error) => void
  timer?: ReturnType<typeof setTimeout>
  update: (line: EngineLine) => void
}

export class RegicideEngine {
  private child: ChildProcessWithoutNullStreams
  private active: ActiveSearch | null = null
  /** Searches that have not ended, including those waiting for their turn. */
  private searches = 0
  private closed = false
  private queue: Promise<unknown> = Promise.resolve()
  private configured: string[] = []
  private book = true
  private gameRoot: string | null = null
  private diagnostics = ''
  private banner: Promise<void>
  name: string
  options: EngineOption[] = REGICIDE_OPTIONS
  constructor(
    executable: string,
    private kind: CheckersEngineKind = REGICIDE_KIND
  ) {
    this.name = kind.name
    // Plyhouse's engine settings are the only source of the database folder.
    const env = { ...process.env }
    delete env.REGICIDE_EGDB
    this.child = spawn(executable, [], { stdio: 'pipe', windowsHide: true, shell: false, env })
    this.child.stdin.on('error', () => {})
    this.child.stderr.on('data', (data) => {
      this.diagnostics = (this.diagnostics + String(data)).slice(-2048)
    })
    let announced: () => void = () => {}
    this.banner = new Promise<void>((resolve) => (announced = resolve))
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      if (this.kind.banner.test(line)) {
        this.name = line.replace(/\s*\(.*$/, '')
        announced()
      }
      this.onLine(line)
    })
    this.child.on('error', (error) =>
      this.fail(new Error(`${this.kind.name} could not start: ${error.message}`))
    )
    this.child.on('exit', () =>
      this.fail(
        new Error(
          `${this.kind.name} stopped unexpectedly.${this.diagnostics.trim() ? ' ' + this.diagnostics.trim() : ''} Start analysis again to restart it.`
        )
      )
    )
  }
  processId(): number | undefined {
    return this.child.pid
  }
  isClosed(): boolean {
    return this.closed
  }
  isSearching(): boolean {
    return this.searches > 0
  }
  private send(command: string): void {
    if (!this.closed) this.child.stdin.write(command + '\n')
  }
  private fail(error: Error): void {
    if (this.closed) return
    this.closed = true
    if (this.active) {
      clearTimeout(this.active.timer)
      this.active.reject(error)
      this.active = null
    }
    // Regicide reads no command while it searches: only ending the process stops a search.
    this.child.kill('SIGKILL')
  }
  /** The engine's name from its banner, proving the executable runs. */
  async inspect(
    startMs = BUNDLED_ENGINE_START_MS
  ): Promise<{ name: string; options: EngineOption[] }> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const failed = new Promise<never>((_, reject) => {
      const name = this.kind.name
      timer = setTimeout(() => reject(new Error(`${name} did not respond in time.`)), startMs)
      this.child.once('error', (error) =>
        reject(new Error(`${name} could not start: ${error.message}`))
      )
      this.child.once('exit', () => reject(new Error(`${name} stopped unexpectedly.`)))
    })
    try {
      await Promise.race([this.banner, failed])
    } finally {
      clearTimeout(timer)
    }
    return { name: this.name, options: this.options }
  }
  private onLine(line: string): void {
    const active = this.active
    if (!active) return
    if (/^(invalid fen|illegal move|unknown command|usage:)/.test(line)) {
      this.fail(new Error(`${this.kind.name} rejected the position: ${line}`))
      return
    }
    if (line.startsWith('info ')) {
      const nodes = line.match(/\bnodes (\d+)\b/)
      if (nodes) active.searchedNodes = Math.max(active.searchedNodes, Number(nodes[1]))
      const info = parseRegicideInfo(line, active.position)
      // A capture written with its end squares only can be ambiguous; the bestmove resolves it.
      active.lastInfo = info ? null : line
      if (info) {
        active.iterations.set(info.depth, info)
        active.update(info)
      }
      return
    }
    if (line.startsWith('bestmove ')) {
      const bestMove = line.split(' ')[1]
      const resolved =
        active.lastInfo && bestMove !== '(none)'
          ? parseRegicideInfo(active.lastInfo, active.position, bestMove)
          : null
      if (resolved) {
        active.iterations.set(resolved.depth, resolved)
        active.update(resolved)
      }
      this.finish(active, bestMove)
    }
  }
  private finish(active: ActiveSearch, bestMove: string): void {
    this.active = null
    clearTimeout(active.timer)
    const iterations = [...active.iterations.entries()].sort(([a], [b]) => a - b)
    const last = iterations.at(-1)?.[1]
    active.resolve({
      id: active.request.id,
      bestMove,
      lines: last ? [last] : [],
      searchedNodes: active.searchedNodes,
      elapsedMs: Math.max(0, performance.now() - active.startedAt),
      recentRoots: iterations.slice(-3).map(([, line]) => line),
      recentIterations: iterations.slice(-3).map(([depth, line]) => ({ depth, lines: [line] })),
      engineName: this.name
    })
  }
  search(
    request: SearchRequest,
    profile: EngineProfile,
    update: (line: EngineLine) => void
  ): Promise<SearchResult> {
    const task = this.queue.then(() => {
      if (this.closed) throw new Error('Engine is closed.')
      const position = parseFen(request.fen)
      const setup = [
        ...this.kind.setup(profile.options),
        ...(request.channel === 'review' ? (this.kind.reviewSetup ?? []) : [])
      ]
      if (setup.join('\n') !== this.configured.join('\n')) {
        for (const command of setup) this.send(command)
        this.configured = setup
      }
      const strength =
        request.channel === 'play' && request.elo !== undefined
          ? regicideStrength(request.elo)
          : null
      // Only players use the book. Analysis and review evaluate every position by search: a book
      // move comes with a score of 0 and nothing behind it.
      const book = request.channel === 'play' && (strength?.book ?? true)
      if (book !== this.book) {
        this.send(`set book ${book ? 'builtin' : 'off'}`)
        this.book = book
      }
      // A game keeps its hash table between its positions; an unrelated position starts afresh. So
      // does every position of a review, which several engines share.
      if (
        request.channel === 'review' ||
        !request.history ||
        this.gameRoot !== request.history.initialFen
      )
        this.send('newgame')
      this.gameRoot = request.history?.initialFen ?? null
      if (!legalMoves(position).length) {
        // The side to move has no move and has lost; Regicide would answer `bestmove (none)`.
        return {
          id: request.id,
          bestMove: '(none)',
          lines: [],
          searchedNodes: 0,
          elapsedMs: 0,
          recentRoots: [],
          recentIterations: [],
          engineName: this.name
        }
      }
      return new Promise<SearchResult>((resolve, reject) => {
        const active: ActiveSearch = {
          request,
          position,
          iterations: new Map(),
          lastInfo: null,
          searchedNodes: 0,
          startedAt: performance.now(),
          resolve,
          reject,
          update
        }
        const go = regicideGoCommand(request)
        // Live analysis is watched and ends when cancelled, so it has no deadline. A play or review
        // search that overruns is ended at the deadline and keeps its last complete iteration.
        if (go !== 'go infinite' && request.channel !== 'live')
          active.timer = setTimeout(
            () => {
              if (this.active !== active) return
              const last = [...active.iterations.entries()].sort(([a], [b]) => a - b).at(-1)?.[1]
              if (!last) {
                this.fail(new Error('Engine search timed out. Choose a lower depth.'))
                return
              }
              this.finish(active, last.pv[0])
              this.dispose()
            },
            Math.max(120000, (checkersMoveTime(request) ?? 0) + 15000)
          )
        this.active = active
        this.send(positionCommand(request))
        this.send(go)
      })
    })
    this.searches++
    this.queue = task.catch(() => {}).then(() => void this.searches--)
    return task
  }
  /** Ends the search at once; Regicide cannot stop one any other way. */
  async stop(): Promise<void> {
    this.dispose()
  }
  dispose(): void {
    if (!this.closed) this.fail(new Error('Search cancelled'))
  }
  hardTerminate(): void {
    this.dispose()
    this.child.kill('SIGKILL')
  }
}

/** The `position` command, with Regicide's FEN and move text (one FEN token, no spaces). */
export function positionCommand(request: Pick<SearchRequest, 'fen' | 'history'>): string {
  if (!request.history) return `position fen ${toFen(parseFen(request.fen))}`
  let position = parseFen(request.history.initialFen)
  const moves: string[] = []
  for (const text of request.history.moves) {
    const move = findMove(position, text)
    if (!move) throw new Error('Position history contains an illegal move.')
    moves.push(move.text)
    position = playMove(position, move)
  }
  return `position fen ${toFen(parseFen(request.history.initialFen))}${moves.length ? ' moves ' + moves.join(' ') : ''}`
}
