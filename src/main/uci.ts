import { EventEmitter } from 'node:events'
import { Chess, type Move } from 'chess.js'
import { BUNDLED_ENGINE_START_MS } from './bundled-engines'
import { MAX_LINE_MOVES, engineLimit, keepDepth } from './engine-limits'
import { EngineProcess } from './engine-process'
import type {
  EngineLine,
  EngineOption,
  EngineProfile,
  SearchRequest,
  SearchResult
} from '../shared/types'

/** The engine ended, or stayed silent, before it was ready. */
export class EngineStartError extends Error {
  constructor(
    message: string,
    readonly engineId: string
  ) {
    super(message)
  }
}

/** A custom engine that stays silent is probably not an engine, so it gets less time. */
const CUSTOM_ENGINE_START_MS = 15000
/** How much later than a new engine one that runs on may give the first line of a search. */
const NEXT_LINE_MS = 250
/** The clocks of engines are about this exact. */
const CLOCK_MS = 20
/** No engine has more options than this. */
const MAX_OPTIONS = 1000

const INFO_NUMBERS = {
  depth: /\bdepth (\d+)/,
  multipv: /\bmultipv (\d+)/,
  nodes: /\bnodes (\d+)/,
  nps: /\bnps (\d+)/
}

export function parseInfo(text: string, fen: string): EngineLine | null {
  if (
    !text.startsWith('info ') ||
    !text.includes(' pv ') ||
    /\b(?:upperbound|lowerbound)\b/.test(text)
  )
    return null
  const score = text.match(/\bscore (cp|mate) (-?\d+)/)
  if (!score) return null
  const n = (key: keyof typeof INFO_NUMBERS): number =>
    Number(text.match(INFO_NUMBERS[key])?.[1] || 0)
  const sign = fen.split(' ')[1] === 'b' ? -1 : 1
  const mate = score[1] === 'mate' ? Number(score[2]) * sign : null
  const raw = Number(score[2])
  const cp =
    score[1] === 'cp'
      ? raw * sign
      : (raw === 0 ? -100000 : Math.sign(raw) * (100000 - Math.abs(raw))) * sign
  const wdl = text.match(/\bwdl (\d+) (\d+) (\d+)/)
  return {
    depth: n('depth'),
    multipv: n('multipv') || 1,
    cp,
    mate,
    nodes: n('nodes'),
    nps: n('nps'),
    pv: text.split(' pv ')[1].trim().split(/\s+/, MAX_LINE_MOVES),
    ...(wdl
      ? {
          wdl: (sign === 1
            ? [Number(wdl[1]), Number(wdl[2]), Number(wdl[3])]
            : [Number(wdl[3]), Number(wdl[2]), Number(wdl[1])]) as [number, number, number]
        }
      : {})
  }
}
export function parseOption(line: string): EngineOption | null {
  const match = line.match(/^option name (.+?) type (spin|check|combo|string|button)(.*)$/)
  if (!match) return null
  const rest = match[3]
  return {
    name: match[1],
    type: match[2] as EngineOption['type'],
    default: rest.match(/ default (.*?)(?= min | max | var |$)/)?.[1],
    min: rest.includes(' min ') ? Number(rest.match(/ min (-?\d+)/)?.[1]) : undefined,
    max: rest.includes(' max ') ? Number(rest.match(/ max (-?\d+)/)?.[1]) : undefined,
    values: [...rest.matchAll(/ var (.*?)(?= var |$)/g)].map((m) => m[1])
  }
}
/**
 * Options that Plyhouse leaves alone. Some engines empty the file that one of them names, for a log
 * that nobody needs here. The bundled Stockfish has its network inside and comes without endgame
 * tables, so it opens no files at all.
 */
function namesFile({ name, type }: EngineOption, bundled: boolean): boolean {
  return bundled
    ? type === 'string' || /syzygy/i.test(name)
    : type === 'string' && /log/i.test(name)
}
export interface UciTraceEvent {
  direction: 'in' | 'out' | 'stderr'
  text: string
  elapsedMs: number
  atUTC: string
}
/** How an engine is started. `runtime` runs Stockfish Lite, which is a script. */
export function engineTransport(
  profile: EngineProfile,
  bundledPath: string,
  runtime = process.execPath
): { executable: string; args: string[]; electronRunAsNode: boolean; env: NodeJS.ProcessEnv } {
  if (profile.bundled && bundledPath.endsWith('.js'))
    return {
      executable: runtime,
      args: [bundledPath],
      electronRunAsNode: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    }
  return {
    executable: profile.bundled ? bundledPath : profile.path!,
    args: [],
    electronRunAsNode: false,
    env: process.env
  }
}
/** Both clocks in the words of UCI, for the engine to plan its time with. */
export function clockLimit({ w, b }: NonNullable<SearchRequest['clock']>): string {
  const ms = (time: number): number => Math.max(1, Math.round(time))
  return `wtime ${ms(w.left)} btime ${ms(b.left)} winc ${Math.round(w.increment)} binc ${Math.round(b.increment)}`
}
/** The lowest and highest `UCI_Elo` of Stockfish. The lowest is its `Skill Level` 0. */
const LOWEST_ELO = 1320
const HIGHEST_ELO = 3190
/**
 * The depth at which the bundled Stockfish picks its move at a level. What it searches after that
 * no longer changes the move, so its search can end there. This is `Skill` in src/search.h of
 * Stockfish 19. A test asks the engine itself, in case a newer one does it differently.
 */
export function levelDepth(elo: number): number {
  const e = (Math.min(elo, HIGHEST_ELO) - LOWEST_ELO) / (HIGHEST_ELO - LOWEST_ELO)
  const level = ((37.2473 * e - 40.8525) * e + 22.2943) * e - 0.311438
  return 1 + Math.floor(Math.min(19, Math.max(0, level)))
}

type PlayedMove = Pick<Move, 'from' | 'to' | 'captured' | 'promotion'>
const moveText = ({ from, to, promotion }: PlayedMove): string => from + to + (promotion ?? '')
/**
 * The moves that a player below the engine's lowest Elo notices. It plays the best of them at a
 * glance. Like a person, it notices most captures but few quiet moves, and fewer of both the lower
 * its level is. The shares come from matches between the levels, which are about as far apart as
 * their names say.
 */
export function noticedMoves(
  moves: PlayedMove[],
  elo: number,
  random: () => number = Math.random
): string[] {
  const captures = 0.4 + elo / 2000
  const quiet = (elo - 400) / 3150
  const noticed = moves.filter(
    ({ captured, promotion }) => promotion || random() < (captured ? captures : quiet)
  )
  // It has to move, even if it notices nothing.
  if (!noticed.length && moves.length) noticed.push(moves[Math.floor(random() * moves.length)])
  return noticed.map(moveText)
}

export class UciEngine {
  private transportStart = performance.now()
  private trace?: (event: UciTraceEvent) => void
  private closePromise: Promise<{
    pid?: number
    code: number | null
    signal: string | null
  }>
  private transportDescription: {
    executable: string
    args: string[]
    electronRunAsNode: boolean
  }
  private process: EngineProcess
  private events = new EventEmitter()
  private startMs: number
  private ready: Promise<void>
  private active: {
    request: SearchRequest
    lines: Map<number, EngineLine>
    iterations: Map<number, Map<number, EngineLine>>
    expectedLines: number
    legalMoves: Set<string>
    searchedNodes: number
    startedAt: number
    resolve: (value: SearchResult) => void
    reject: (error: Error) => void
    timer: ReturnType<typeof setTimeout>
    stopping?: boolean
    timedOut?: boolean
    /** Ends an engine that runs on, but gives no line. */
    late?: ReturnType<typeof setTimeout>
    /** An answer of an older search ends the engine. */
    strict: boolean
    update: (line: EngineLine) => void
  } | null = null
  private closed = false
  /** Whether it was ever ready for a search. */
  private started = false
  /** Whether it has begun a search. */
  private searched = false
  /** How long it took from its start to its first line. */
  private firstLineTook: number | undefined
  /** Whether it has given its name and options. */
  private introduced = false
  private queue: Promise<unknown> = Promise.resolve()
  private configuredOptions = new Map<string, string>()
  private gameRoot: string | null = null
  name: string
  options: EngineOption[] = []
  constructor(
    private profile: EngineProfile,
    bundledPath: string,
    runtime = process.execPath,
    trace?: (event: UciTraceEvent) => void,
    /** False inside of a process whose whole group is ended from outside. */
    ownGroup = true
  ) {
    this.name = profile.name
    this.trace = trace
    const { env, ...transport } = engineTransport(profile, bundledPath, runtime)
    this.transportDescription = transport
    this.process = new EngineProcess(
      transport.executable,
      transport.args,
      {
        line: (line) => this.onLine(line),
        stderr: (text) => this.observe('stderr', text),
        error: (error) => this.fail(this.failure(`Engine could not start: ${error.message}`)),
        exit: (said) =>
          this.fail(this.failure(`Engine stopped unexpectedly.${said ? ' ' + said : ''}`))
      },
      { env, group: ownGroup && !profile.bundled }
    )
    const { child } = this.process
    this.closePromise = new Promise((resolve) =>
      child.once('close', (code, signal) => resolve({ pid: child.pid, code, signal }))
    )
    this.startMs = profile.bundled ? BUNDLED_ENGINE_START_MS : CUSTOM_ENGINE_START_MS
    this.ready = this.waitFor('uciok', this.startMs).then(async () => {
      this.send('isready')
      await this.waitFor('readyok', this.startMs)
      this.started = true
    })
    // It can be closed before anyone waits for it.
    this.ready.catch(() => {})
    this.send('uci')
  }
  private failure(message: string): Error {
    return this.started ? new Error(message) : new EngineStartError(message, this.profile.id)
  }
  private waitFor(event: string, ms: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const cleanup = (): void => {
        clearTimeout(timer)
        this.events.off(event, done)
        this.events.off('failure', failed)
      }
      const done = (): void => {
        cleanup()
        resolve()
      }
      const failed = (error: Error): void => {
        cleanup()
        reject(error)
      }
      const timer = setTimeout(() => {
        cleanup()
        reject(this.failure('Engine did not respond in time.'))
      }, ms)
      this.events.once(event, done)
      this.events.once('failure', failed)
      if (this.closed) failed(new Error('Engine is closed.'))
    })
  }
  private observe(direction: UciTraceEvent['direction'], text: string): void {
    this.trace?.({
      direction,
      text,
      elapsedMs: performance.now() - this.transportStart,
      atUTC: new Date().toISOString()
    })
  }
  processId(): number | undefined {
    return this.process.child.pid
  }
  transportInfo(): {
    pid?: number
    executable: string
    args: string[]
    electronRunAsNode: boolean
  } {
    return { pid: this.processId(), ...this.transportDescription }
  }
  waitClosed(): Promise<{
    pid?: number
    code: number | null
    signal: string | null
  }> {
    return this.closePromise
  }
  hardTerminate(): void {
    this.process.kill('SIGKILL')
  }
  async closeGracefully(): Promise<{
    pid?: number
    code: number | null
    signal: string | null
  }> {
    if (!this.closed) this.send('quit')
    return await this.closePromise
  }
  private send(command: string): void {
    if (!this.closed) {
      this.observe('in', command)
      this.process.send(command)
    }
  }
  private fail(error: Error): void {
    if (this.closed) return
    this.closed = true
    this.events.emit('failure', error)
    if (this.active) {
      clearTimeout(this.active.timer)
      this.active.reject(error)
      this.active = null
    }
    // A protocol failure can leave the process alive. End it before another
    // queued search can consume output from the failed search.
    this.process.end()
  }
  private onLine(line: string): void {
    this.observe('out', line)
    if (line.startsWith('info string CRITICAL ERROR:')) {
      this.fail(new Error(line.slice('info string '.length)))
      return
    }
    if (line.startsWith('id name ')) this.name = line.slice(8)
    if (!this.introduced) {
      const option = parseOption(line)
      if (option && !namesFile(option, this.profile.bundled)) this.options.push(option)
      if (this.options.length > MAX_OPTIONS)
        return this.fail(new Error('Engine has too many options.'))
      this.introduced = line === 'uciok'
    }
    if (line === 'uciok' || line === 'readyok') this.events.emit(line)
    if (!this.active) return
    const searchedNodes = line.startsWith('info ') ? line.match(/\bnodes (\d+)\b/) : null
    if (searchedNodes)
      this.active.searchedNodes = Math.max(this.active.searchedNodes, Number(searchedNodes[1]))
    const info = parseInfo(line, this.active.request.fen)
    if (this.active.strict && !this.active.stopping && this.isOld(line, info))
      return this.fail(new Error('Engine answered an older search.'))
    if (info) {
      clearTimeout(this.active.late)
      this.firstLineTook ??= performance.now() - this.transportStart
    }
    if (
      info &&
      info.multipv <= this.active.request.multiPV &&
      this.active.legalMoves.has(info.pv[0])
    ) {
      this.active.lines.set(info.multipv, info)
      const iteration = this.active.iterations.get(info.depth) ?? new Map<number, EngineLine>()
      iteration.set(info.multipv, info)
      keepDepth(this.active.iterations, info.depth, iteration)
      this.active.update(info)
    }
    if (line.startsWith('bestmove ')) {
      const active = this.active
      this.active = null
      clearTimeout(active.timer)
      // Compare candidates from one completed iteration, never a mixture of depths.
      const completeIterations = [...active.iterations.entries()]
        .sort(([a], [b]) => a - b)
        .filter(([, lines]) => {
          const candidates = Array.from({ length: active.expectedLines }, (_, i) =>
            lines.get(i + 1)
          )
          return (
            candidates.every((candidate) => candidate !== undefined) &&
            new Set(candidates.map((candidate) => candidate!.pv[0])).size === active.expectedLines
          )
        })
      const complete = completeIterations.at(-1)?.[1]
      const lines = complete
        ? Array.from({ length: active.expectedLines }, (_, i) => complete.get(i + 1)!)
        : active.lines.has(1)
          ? [active.lines.get(1)!]
          : []
      active.resolve({
        id: active.request.id,
        bestMove: line.split(' ')[1],
        lines,
        searchedNodes: active.searchedNodes,
        elapsedMs: Math.max(0, performance.now() - active.startedAt),
        recentRoots: completeIterations.slice(-3).map(([, iteration]) => iteration.get(1)!),
        recentIterations: completeIterations.slice(-3).map(([depth, iteration]) => ({
          depth,
          lines: Array.from({ length: active.expectedLines }, (_, i) => iteration.get(i + 1)!)
        })),
        engineName: this.name,
        ...((active.timedOut || active.stopping) && { cutOff: true })
      })
      this.events.emit('idle')
    }
  }
  /**
   * Whether an answer can be from an older search: its move is impossible here, it took longer than
   * this search runs, or it doesn't say how long.
   */
  private isOld(line: string, info: EngineLine | null): boolean {
    const { legalMoves, lines, startedAt } = this.active!
    if (line.startsWith('bestmove '))
      return legalMoves.size > 0 && !(lines.size && legalMoves.has(line.split(' ')[1]))
    if (!info) return false
    const time = Number(line.match(/\btime (\d+)/)?.[1] ?? Infinity)
    return !legalMoves.has(info.pv[0]) || time > performance.now() - startedAt + CLOCK_MS
  }
  async inspect(): Promise<{ name: string; options: EngineOption[] }> {
    await this.ready
    return { name: this.name, options: this.options }
  }
  private setOption(name: string, value: string | number | boolean): void {
    const option = this.options.find((option) => option.name === name)
    if (!option || option.type === 'button') return
    if (/[\r\n\0]/.test(name + String(value))) throw new Error('Invalid engine option.')
    if (option.type === 'spin') {
      const n = Number(value)
      if (!Number.isFinite(n)) throw new Error(`Invalid value for ${name}.`)
      value = Math.min(option.max ?? 4096, Math.max(option.min ?? 0, Math.round(n)))
      value = Math.min(value, engineLimit(name, this.profile.bundled))
    }
    if (option.type === 'combo' && !option.values?.includes(String(value)))
      throw new Error(`Invalid value for ${name}.`)
    if (option.type === 'check') value = value === true || value === 'true'
    if (this.configuredOptions.get(name) === String(value)) return
    this.send(`setoption name ${name} value ${String(value)}`)
    this.configuredOptions.set(name, String(value))
  }
  /**
   * `replaceable` is for an engine that the caller can start anew. When it runs on, it must answer
   * about as soon as a new one, and never an older search. Otherwise it ends.
   */
  search(
    request: SearchRequest,
    profile: EngineProfile,
    update: (line: EngineLine) => void,
    {
      current,
      newGame,
      replaceable = false
    }: { current?: () => boolean; newGame?: boolean; replaceable?: boolean } = {}
  ): Promise<SearchResult> {
    const late =
      replaceable && this.firstLineTook !== undefined
        ? setTimeout(
            () => this.fail(new Error('Engine did not respond in time.')),
            this.firstLineTook + NEXT_LINE_MS
          )
        : undefined
    const task = this.queue.then(async () => {
      await this.ready
      if (current && !current()) throw new Error('Search cancelled')
      if (this.closed) throw new Error('Engine is closed.')
      // Stockfish recommends choosing Threads before allocating its Hash.
      const { Threads: threads, Hash: hash, ...options } = profile.options
      if (threads !== undefined) this.setOption('Threads', threads)
      for (const [name, value] of Object.entries(options)) this.setOption(name, value)
      if (hash !== undefined) this.setOption('Hash', hash)
      this.setOption('MultiPV', request.multiPV)
      this.setOption('UCI_ShowWDL', true)
      const { elo } = request
      const { bundled } = this.profile
      const scale = this.options.find((option) => option.name === 'UCI_Elo')
      const limited = elo !== undefined && elo >= (scale?.min ?? LOWEST_ELO)
      // Its `Skill Level` starts at the lowest Elo, so it is no way to play weaker than that. An
      // own engine without an Elo has nothing else, and there it is in order.
      const below = elo !== undefined && !limited && (bundled || !!scale)
      this.setOption('UCI_LimitStrength', limited)
      this.setOption(
        'Skill Level',
        elo === undefined || below
          ? (this.options.find((option) => option.name === 'Skill Level')?.max ?? 20)
          : Math.round((elo - 400) / 100)
      )
      if (limited) this.setOption('UCI_Elo', elo)
      // A review owns one engine and one game. Preserve its transposition table
      // between related positions, but reset independent searches as before.
      if (newGame || !request.history || this.gameRoot !== request.history.initialFen)
        this.send('ucinewgame')
      this.gameRoot = request.history?.initialFen ?? null
      this.send('isready')
      await this.waitFor('readyok', this.startMs)
      // The position may have changed while queued or waiting for this handshake. In
      // particular, never start a superseded unlimited search that nobody can stop.
      if (current && !current()) throw new Error('Search cancelled')
      const moves = new Chess(request.fen).moves({ verbose: true })
      const legal = moves.map(moveText)
      const searchMoves = below ? noticedMoves(moves, elo) : request.searchMoves
      const legalMoves = new Set(
        searchMoves ? legal.filter((move) => searchMoves.includes(move)) : legal
      )
      return new Promise<SearchResult>((resolve, reject) => {
        // A depth or node limit is not a time limit: a transposition table left
        // by earlier searches can make one iteration take minutes. At the
        // deadline, stop the search and keep its last complete iteration.
        // Callers see the shallower attained depth. Only an engine that
        // ignores stop is treated as failed.
        // Live analysis is watched and ends when cancelled, so it has no deadline.
        const timer = setTimeout(
          () => {
            if (this.active?.request !== request || request.channel === 'live') return
            this.active.timedOut = true
            this.send('stop')
            this.active.timer = setTimeout(() => {
              this.fail(new Error('Engine search timed out. Choose a lower depth.'))
            }, 10000)
          },
          Math.max(
            120000,
            (request.moveTime ?? Math.max(request.clock?.w.left ?? 0, request.clock?.b.left ?? 0)) +
              15000
          )
        )
        this.active = {
          request,
          lines: new Map(),
          iterations: new Map(),
          expectedLines: Math.min(request.multiPV, legalMoves.size),
          legalMoves,
          searchedNodes: 0,
          startedAt: performance.now(),
          resolve,
          reject,
          timer,
          late,
          strict: replaceable && this.searched,
          update
        }
        this.searched = true
        this.send(
          request.history
            ? `position fen ${request.history.initialFen}${request.history.moves.length ? ' moves ' + request.history.moves.join(' ') : ''}`
            : `position fen ${request.fen}`
        )
        // Nobody knows how someone's own engine weakens itself, so that one keeps its time.
        const picked = below
          ? ' depth 1'
          : bundled && elo !== undefined
            ? ` depth ${levelDepth(elo)}`
            : ''
        const limit =
          request.nodes !== undefined
            ? `nodes ${request.nodes}`
            : request.clock
              ? clockLimit(request.clock) + picked
              : request.moveTime
                ? `movetime ${request.moveTime}${picked}`
                : request.depth === 0
                  ? 'infinite'
                  : `depth ${request.depth}`
        this.send(
          `go ${limit}${searchMoves?.length ? ' searchmoves ' + searchMoves.join(' ') : ''}`
        )
      })
    })
    this.queue = task.catch(() => {}).finally(() => clearTimeout(late))
    return task
  }
  async stop(): Promise<void> {
    if (!this.active || this.active.stopping) return
    this.active.stopping = true
    this.send('stop')
    try {
      await this.waitFor('idle', 3000)
    } catch {
      this.dispose()
    }
  }
  isClosed(): boolean {
    return this.closed
  }
  dispose(): void {
    if (!this.closed) {
      this.send('quit')
      this.fail(new Error('Search cancelled'))
    }
  }
}
