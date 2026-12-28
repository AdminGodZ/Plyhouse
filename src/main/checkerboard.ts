/**
 * Driver for checkers engines made for CheckerBoard, such as KingsRow, Cake and GuiNN.
 *
 * These are libraries (a .dll on Windows), so each one runs in a small program of its own,
 * native/checkerboard-host.cpp, which also describes the commands used here. The engine gets the
 * board and a time and returns the board after its move. While it thinks it only says what its
 * status line shows, in its own words, so the score, the depth and the line are read from that text:
 *
 *   KingsRow  value=116, depth 29/26.1/45, 2.0s, 8778 kN/s, pv 6-10 29-25 ...
 *   Cake      best:  8-11 depth 15/32 nodes 6174645 value 434 time 0.57s 10924kN/s db 7 pv:  8-11 22-17 ...
 *   GuiNN     Eval: 393  Depth: 18/33 (0/7)  Move: 9-14   Time: 0.60s   Speed 2110 KN/s   Nodes: 1.26 Mn (db: 7 n) 9-14  22-17 ...
 *   Simple    best: 8-11 time 0.82, depth 11, value  378  nodes 7780778, gms 971505, ...
 *
 * KingsRow and Cake also say things like `value>6` before they know the score of a depth. Those are
 * left out.
 *
 * Whether a score is good for the side to move or for one color is up to the engine. inspect()
 * finds that out with two positions and the engine's profile keeps it.
 */
import { basename } from 'node:path'
import { BUNDLED_ENGINE_START_MS } from './bundled-engines'
import { MAX_THREADS, maxHash } from './engine-limits'
import { EngineProcess } from './engine-process'
import {
  parseFen,
  piece,
  toFen,
  type CheckersColor,
  type CheckersPiece,
  type CheckersPosition
} from '../shared/games/checkers/board'
import { findMove, legalMoves, playMove, type CheckersMove } from '../shared/games/checkers/moves'
import type {
  EngineLine,
  EngineOption,
  EngineProfile,
  SearchRequest,
  SearchResult
} from '../shared/types'
import { checkersMoveTime } from '../shared/validation'

type ScoreSide = NonNullable<EngineProfile['scoreSide']>

/** getmove()'s flags. */
const NEW_GAME = 1
const EXACT_TIME = 2
/** Seconds for a search that ends in another way: at its depth, or when it is cancelled. */
const NO_LIMIT = 86_400
/** How long an engine may go on after it was told to move. */
const STOP_MS = 10_000
/** CheckerBoard's interface: enginecommand(char command[256], char reply[1024]). */
const MAX_COMMAND = 255
const MAX_STATUS = 1024
/** How long the host may take to end. */
const QUIT_MS = 2_000
/** Scores beyond every material advantage mean that the engine sees the end of the game. */
const WON = 1800

export const CHECKERBOARD_OPTION_NAMES = {
  threads: 'Threads',
  hash: 'Hash',
  database: 'Endgame database',
  databaseMemory: 'Database memory',
  databasePieces: 'Database pieces',
  book: 'Opening book'
} as const

const NUMBERS = [
  { name: CHECKERBOARD_OPTION_NAMES.threads, key: 'searchthreads', max: MAX_THREADS },
  { name: CHECKERBOARD_OPTION_NAMES.hash, key: 'hashsize', max: maxHash() },
  { name: CHECKERBOARD_OPTION_NAMES.databaseMemory, key: 'dbmbytes', max: 65_536 },
  { name: CHECKERBOARD_OPTION_NAMES.databasePieces, key: 'max_dbpieces', max: 24 }
]

// ---- The board ------------------------------------------------------------------------------------

const letter = (p: CheckersPiece | null): string =>
  !p ? '.' : p.king ? p.color[0].toUpperCase() : p.color[0]

export const boardText = (position: CheckersPosition): string =>
  position.squares.map(letter).join('')

function samePieces(position: CheckersPosition, board: string): boolean {
  return boardText(position) === board
}

/**
 * The move an engine made: the one that leads to the board it returned. An engine that leaves the
 * board alone says its move in CheckerBoard's CBmove instead.
 */
export function engineMove(
  position: CheckersPosition,
  board: string,
  from: number,
  to: number,
  captured: number[]
): CheckersMove | null {
  const moves = legalMoves(position)
  const made = moves.find((move) => samePieces(playMove(position, move), board))
  if (made || !samePieces(position, board)) return made ?? null
  const taken = new Set(captured)
  return (
    moves.find(
      (move) =>
        move.from === from &&
        move.to === to &&
        move.captures.length === taken.size &&
        move.captures.every((square) => taken.has(square))
    ) ?? null
  )
}

/** For draws by repetition: the position after the last capture or man move, and the moves since. */
export function gameHistory(request: Pick<SearchRequest, 'fen' | 'history'>): string {
  let position = parseFen(request.history?.initialFen ?? request.fen)
  let start = position
  let moves: CheckersMove[] = []
  for (const text of request.history?.moves ?? []) {
    const move = findMove(position, text)
    if (!move) throw new Error('Position history contains an illegal move.')
    const man = !position.squares[move.from - 1]!.king
    position = playMove(position, move)
    if (man || move.captures.length) {
      start = position
      moves = []
    } else moves.push(move)
  }
  const command = (): string =>
    ['set gamehist', toFen(start), ...moves.map(({ from, to }) => `${from}-${to}`)].join(' ')
  // Engines may keep a command in 256 characters. Then the oldest moves go.
  while (command().length > MAX_COMMAND) start = playMove(start, moves.shift()!)
  return command()
}

// ---- The status line ------------------------------------------------------------------------------

export interface EngineStatus {
  depth: number
  /** In hundredths of a man, from the engine's own point of view. */
  score: number
  nodes: number
  nps: number
  moves: string[]
}

const SCALE: Record<string, number> = { '': 1, k: 1e3, m: 1e6, g: 1e9 }
const MOVE = String.raw`\d{1,2}(?:[-x]\d{1,2})+`

/** Reads an engine's status line, or null when it has no score and depth yet. */
export function parseStatus(text: string): EngineStatus | null {
  // Cake and Simple Checkers align their moves: " 8-11" and "22x 2".
  const line = text.replace(/(\d)\s*([-x])\s*(?=\d)/g, '$1$2')
  const depth = line.match(/\bdepth\b\s*[:=]?\s*(\d+)/i)
  const value = line.match(/\b(?:value|eval|score)\b\s*[:=]?\s*([+-]?\d+(?:\.\d+)?)/i)
  if (!depth || !value) return null
  let score = Number(value[1])
  if (value[1].includes('.')) score = Math.round(score * 100)
  // Simple Checkers prints a negative number as a very large one.
  if (score > 2 ** 31) score -= 2 ** 32
  const amount = (match: RegExpMatchArray | null): number =>
    match ? Math.round(Number(match[1]) * SCALE[match[2].toLowerCase()]) : 0
  const nps = amount(line.match(/(\d+(?:\.\d+)?)\s*([kmg]?)n(?:odes)?\/s/i))
  const seconds = Number(line.match(/(\d+(?:\.\d+)?)\s*s\b/)?.[1] ?? 0)
  const nodes = amount(line.match(/\bnodes\b\s*[:=]?\s*(\d+(?:\.\d+)?)\s*([kmg]?)/i))
  const afterPv = line.match(/\bpv\b\s*:?(.*)$/i)?.[1]
  const best = line.match(new RegExp(String.raw`\b(?:best|move)\b\s*:?\s*(${MOVE})`, 'i'))?.[1]
  const last = line.match(new RegExp(String.raw`(?:^|\s)(${MOVE}(?:\s+${MOVE})*)\s*$`))?.[1]
  return {
    depth: Number(depth[1]),
    score,
    nps,
    nodes: nodes || Math.round(nps * seconds),
    moves: (afterPv ?? last ?? best ?? '').match(new RegExp(MOVE, 'g')) ?? []
  }
}

/** An engine's score as White's, and whether the engine sees the end of the game. */
export function engineScore(
  score: number,
  turn: CheckersColor,
  side: ScoreSide
): Pick<EngineLine, 'cp' | 'mate' | 'proof'> {
  const white = (side === 'mover' ? turn === 'white' : side === 'white') ? score : -score
  if (Math.abs(white) < WON) return { cp: white + 0, mate: null }
  // It does not say in how many moves.
  const mate = Math.sign(white)
  return { cp: mate * 99_999, mate, proof: 'database' }
}

/** The moves of a status line that are legal one after the other, written in full. */
function readLine(position: CheckersPosition, moves: string[]): string[] {
  const line: string[] = []
  let current = position
  for (const text of moves) {
    const move = findMove(current, text)
    if (!move) break
    line.push(move.text)
    current = playMove(current, move)
  }
  return line
}

/** Whose score an engine gives, from its scores of a won position for Black and for White to move. */
export function scoreSide(black: number, white: number): ScoreSide {
  if (black > 0 && white < 0) return 'black'
  if (black < 0 && white > 0) return 'white'
  return 'mover'
}

/** The side to move is three men up, with every move open. The other one is the same for White. */
const WINNING = 'B:W21,22,23,25,29,30,31:B1,2,3,4,5,6,7,8,9,10'
const turned = (position: CheckersPosition): CheckersPosition => ({
  turn: position.turn === 'black' ? 'white' : 'black',
  squares: position.squares
    .toReversed()
    .map((p) => p && piece(p.color === 'black' ? 'white' : 'black', p.king))
})

// ---- The engine -----------------------------------------------------------------------------------

interface Answer {
  move: CheckersMove | null
  board: string
}

interface ActiveSearch {
  position: CheckersPosition
  onStatus: (status: EngineStatus) => void
  resolve: (answer: Answer) => void
  timers: ReturnType<typeof setTimeout>[]
  stopping: boolean
}

export class CheckerBoardEngine {
  private process: EngineProcess
  private active: ActiveSearch | null = null
  private replies: ((reply: string | null) => void)[] = []
  private searches = 0
  /** Counts the stops, so that a search that has not begun by then never does. */
  private stops = 0
  private closed: Error | null = null
  private onClosed: ((error: Error) => void)[] = []
  private queue: Promise<unknown> = Promise.resolve()
  private started: Promise<void>
  private configured = ''
  private book: string | null | undefined
  private game: { initialFen: string; plies: number } | null = null
  name: string
  constructor(host: string, path: string) {
    this.name = basename(path)
    let ready: () => void = () => {}
    this.process = new EngineProcess(host, [path], {
      line: (line) => {
        const [word] = line.split(' ', 1)
        const rest = line.slice(word.length + 1)
        if (word === 'ready') ready()
        else if (word === 'error')
          // A Mac lists every folder it looked in.
          this.fail(new Error(`${this.name} could not be loaded. ${unescape(rest).slice(0, 300)}`))
        else if (word === 'reply')
          this.replies.shift()?.(rest.startsWith('1') ? unescape(rest.slice(2)).trim() : null)
        else if (word === 'info') this.onInfo(unescape(rest))
        else if (word === 'done') this.onDone(rest)
      },
      error: (error) => this.fail(new Error(`${this.name} could not start: ${error.message}`)),
      exit: (said) =>
        this.fail(
          new Error(
            `${this.name} stopped unexpectedly.${said ? ` ${said}` : ''} Start again to restart it.`
          )
        )
    })
    this.started = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => this.fail(new Error(`${this.name} did not start in time.`)),
        BUNDLED_ENGINE_START_MS
      )
      this.onClosed.push((error) => {
        clearTimeout(timer)
        reject(error)
      })
      ready = () => {
        clearTimeout(timer)
        resolve()
      }
    })
    // Whoever waits for a search hears about it. Nobody may be waiting for the start.
    this.started.catch(() => {})
  }
  processId(): number | undefined {
    return this.process.child.pid
  }
  isClosed(): boolean {
    return this.closed !== null
  }
  isSearching(): boolean {
    return this.searches > 0
  }
  private send(line: string): void {
    if (!this.closed) this.process.send(line)
  }
  private fail(error: Error): void {
    if (this.closed) return
    this.closed = error
    for (const timer of this.active?.timers ?? []) clearTimeout(timer)
    this.active = null
    // The host ends at once and tidies up. If Plyhouse itself ends first, the host notices that too.
    this.process.child.stdin.end('quit\n')
    setTimeout(() => this.process.kill('SIGKILL'), QUIT_MS).unref()
    for (const notify of this.onClosed.splice(0)) notify(error)
  }
  /** Waits for an answer of the engine, or fails when the engine ends first. */
  private answer<T>(ask: (resolve: (value: T) => void) => void): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (this.closed) return reject(this.closed)
      this.onClosed.push(reject)
      ask((value) => {
        this.onClosed = this.onClosed.filter((notify) => notify !== reject)
        resolve(value)
      })
    })
  }
  /** The engine's reply to a CheckerBoard command, or null when it does not know the command. */
  private command(text: string): Promise<string | null> {
    if (/[\r\n\0]/.test(text)) throw new Error('Invalid engine option.')
    if (Buffer.byteLength(text) > MAX_COMMAND)
      throw new Error(`${this.name} cannot read a setting this long. Choose a shorter folder.`)
    return this.answer((resolve) => {
      this.replies.push(resolve)
      this.send(`cmd ${text}`)
    })
  }
  private onInfo(text: string): void {
    const status = parseStatus(text.slice(0, MAX_STATUS))
    if (status) this.active?.onStatus(status)
  }
  private onDone(text: string): void {
    const active = this.active
    if (!active) return
    if (!/^-?\d+ [bBwW.]{32} \d+ \d+ (?:-|\d+(?:,\d+)*)$/.test(text))
      return this.fail(new Error(`${this.name} gave an unreadable answer.`))
    this.active = null
    for (const timer of active.timers) clearTimeout(timer)
    const [, board, from, to, captured] = text.split(' ')
    const squares = captured === '-' ? [] : captured.split(',').map(Number)
    active.resolve({
      board,
      move: engineMove(active.position, board, Number(from), Number(to), squares)
    })
  }
  /** Tells the engine to move now. It ends the search with the best move so far. */
  private moveNow(): void {
    const active = this.active
    if (!active || active.stopping) return
    active.stopping = true
    this.send('stop')
    active.timers.push(
      setTimeout(
        () =>
          this.fail(new Error(`${this.name} did not stop thinking. Start again to restart it.`)),
        STOP_MS
      )
    )
  }
  /** One search. `seconds` null: until moveNow(). */
  private go(
    position: CheckersPosition,
    seconds: number | null,
    newGame: boolean,
    onStatus: (status: EngineStatus) => void
  ): Promise<Answer> {
    return this.answer((resolve) => {
      const timers: ActiveSearch['timers'] = []
      // Engines take their time as an average or finish a depth. This is only for one that forgets.
      if (seconds !== null)
        timers.push(
          setTimeout(() => this.moveNow(), Math.max(seconds * 1500, seconds * 1000 + 500))
        )
      this.active = { position, onStatus, resolve, timers, stopping: false }
      const flags = (newGame ? NEW_GAME : 0) | (seconds === null ? 0 : EXACT_TIME)
      this.send(`go ${position.turn[0]} ${seconds ?? NO_LIMIT} ${flags} ${boardText(position)}`)
    })
  }
  /** The engine's name, the options it has, and how it gives its scores. */
  async inspect(): Promise<{ name: string; options: EngineOption[]; scoreSide: ScoreSide }> {
    await this.started
    const timer = setTimeout(
      () => this.fail(new Error(`${this.name} did not answer in time.`)),
      BUNDLED_ENGINE_START_MS
    )
    return this.describe().finally(() => clearTimeout(timer))
  }
  private async describe(): Promise<{
    name: string
    options: EngineOption[]
    scoreSide: ScoreSide
  }> {
    this.name = (await this.command('name'))?.split('\n')[0].trim() || this.name
    const game = await this.command('get gametype')
    if (game && /^\d+$/.test(game) && game !== '21')
      throw new Error(
        `${this.name} plays another kind of checkers. Plyhouse plays the American one.`
      )
    const options: EngineOption[] = []
    for (const { name, key, max } of NUMBERS) {
      const usual = await this.command(`get ${key}`)
      if (usual && /^\d+$/.test(usual))
        options.push({
          name,
          type: 'spin',
          default: usual,
          min: 1,
          max: Math.max(max, Number(usual))
        })
    }
    const folder = await this.command('get dbpath')
    if (folder !== null)
      options.push({ name: CHECKERBOARD_OPTION_NAMES.database, type: 'string', default: folder })
    const book = await this.command('get book')
    if (book !== null && /^\d+$/.test(book))
      options.push({ name: CHECKERBOARD_OPTION_NAMES.book, type: 'check', default: 'true' })
    return { name: this.name, options, scoreSide: await this.findScoreSide() }
  }
  private async findScoreSide(): Promise<ScoreSide> {
    const scores: number[] = []
    for (const position of [parseFen(WINNING), turned(parseFen(WINNING))]) {
      let score = 0
      await this.command(`set gamehist ${toFen(position)}`)
      const { move } = await this.go(position, 0.3, true, (status) => (score = status.score))
      if (!move) throw new Error(`${this.name} did not make a legal move.`)
      scores.push(score)
    }
    return scoreSide(scores[0], scores[1])
  }
  /** Sets the options of a profile. Those a person never changed stay as the engine has them. */
  private async configure(options: EngineProfile['options']): Promise<void> {
    const commands: string[] = []
    for (const { name, key, max } of NUMBERS) {
      const value = Math.round(Number(options[name]))
      if (options[name] !== undefined && value >= 1)
        commands.push(
          `set ${key} ${name === 'Hash' || name === 'Threads' ? Math.min(max, value) : value}`
        )
    }
    const folder = options[CHECKERBOARD_OPTION_NAMES.database]
    if (folder !== undefined)
      commands.push(
        ...(folder ? [`set dbpath ${folder}`, 'set enable_wld 1'] : ['set enable_wld 0'])
      )
    if (commands.join('\n') === this.configured) return
    for (const command of commands) await this.command(command)
    this.configured = commands.join('\n')
  }
  /** Only players use the opening book. Analysis wants every position searched. */
  private async openBook(on: boolean): Promise<void> {
    if (this.book === undefined) this.book = await this.command('get book')
    if (this.book === null || !/^\d+$/.test(this.book)) return
    // 3 is "best moves", for an engine that starts with its book closed.
    await this.command(`set book ${on ? Number(this.book) || 3 : 0}`)
  }
  search(
    request: SearchRequest,
    profile: EngineProfile,
    update: (line: EngineLine) => void
  ): Promise<SearchResult> {
    const stops = this.stops
    const task = this.queue.then(async (): Promise<SearchResult> => {
      await this.started
      let startedAt = performance.now()
      const result = (bestMove: string, lines: EngineLine[]): SearchResult => ({
        id: request.id,
        bestMove,
        lines,
        searchedNodes: lines[0]?.nodes ?? 0,
        elapsedMs: performance.now() - startedAt,
        recentRoots: lines,
        recentIterations: lines.map((line) => ({ depth: line.depth, lines: [line] })),
        engineName: profile.name
      })
      let position = parseFen(request.fen)
      if (!legalMoves(position).length) return result('(none)', [])
      const playing = request.channel === 'play'
      // Engines answer an only move at once, without a score. So analysis looks behind it.
      const forced: string[] = []
      if (!playing)
        for (let moves = legalMoves(position); moves.length === 1; moves = legalMoves(position)) {
          forced.push(moves[0].text)
          position = playMove(position, moves[0])
          if (forced.length === 40) break
        }
      if (!legalMoves(position).length) {
        const cp = position.turn === 'white' ? -100_000 : 100_000
        const mate = Math.sign(cp) * Math.ceil(forced.length / 2)
        const line = { multipv: 1, depth: 1, cp: cp - mate, mate, pv: forced, nodes: 0, nps: 0 }
        update(line)
        return result(forced[0], [line])
      }

      await this.configure(profile.options)
      const book = profile.options[CHECKERBOARD_OPTION_NAMES.book]
      await this.openBook(playing && book !== false && book !== 'false')
      const played = [...(request.history?.moves ?? []), ...forced]
      const initialFen = request.history?.initialFen ?? request.fen
      await this.command(gameHistory({ fen: request.fen, history: { initialFen, moves: played } }))
      const newGame = this.game?.initialFen !== initialFen || played.length < this.game.plies
      this.game = { initialFen, plies: played.length }

      if (stops !== this.stops) throw new Error('Search cancelled')
      const time = checkersMoveTime(request)
      const timed = !!time
      let last: EngineLine | undefined
      // Loading its database is not the engine's thinking time.
      startedAt = performance.now()
      const { move, board } = await this.go(
        position,
        timed ? time / 1000 : null,
        newGame,
        (status) => {
          const pv = [...forced, ...readLine(position, status.moves)]
          if (pv.length > forced.length) {
            last = {
              multipv: 1,
              depth: status.depth,
              ...engineScore(status.score, position.turn, profile.scoreSide ?? 'mover'),
              nodes: status.nodes,
              nps: status.nps,
              pv
            }
            update(last)
          }
          if (!timed && request.depth > 0 && status.depth >= request.depth) this.moveNow()
        }
      )
      if (!move)
        throw new Error(
          `${profile.name} made an illegal move (${boardText(position)} to ${board}).`
        )
      // A book move or an only move comes without a line of its own.
      if (last && last.pv[forced.length] !== move.text)
        last = { ...last, pv: [...forced, move.text] }
      return result(forced[0] ?? move.text, last ? [last] : [])
    })
    this.searches++
    this.queue = task.catch(() => {}).then(() => void this.searches--)
    return task
  }
  /** Ends the search but keeps the engine, with all it has loaded and seen, for the next one. */
  async stop(): Promise<void> {
    this.stops++
    this.moveNow()
  }
  dispose(): void {
    this.fail(new Error('Search cancelled'))
  }
  hardTerminate(): void {
    this.dispose()
  }
}

function unescape(text: string): string {
  return text.replace(/\\(n|\\)/g, (_, what: string) => (what === 'n' ? '\n' : '\\'))
}
