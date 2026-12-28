/**
 * Builds src/main/checkers-book-data.ts, the opening moves that a checkers review calls Book.
 *
 *   node --import tsx scripts/build-checkers-book.ts <Regicide checkout> <cache folder> [<endgame database>]
 *
 * It takes hours, and goes on where it stopped: the cache folder keeps every search, so take a new
 * one for another engine. Use the Regicide build in resources/engines, made from the same source
 * (`npm run build:regicide`).
 *
 * Which moves are known: those on the way to one of the 156 openings that are drawn from cards (the
 * ACF's three-move deck without the barred ones), in any order, and then those that one of
 * Regicide's opening books has: it analysed the move, plays it, or knows the position after it.
 *
 * Which of them are Book: those that hold up. The cards do by definition. For the others, up to six
 * sources say how much of the expected score a move loses, and their mean counts:
 * - Regicide's three analysed books, with a score for every legal move of a position;
 * - searches with the engine that Plyhouse ships and with two networks trained apart from its own.
 * Measured against another engine, no source comes close to their mean, and a deeper search doesn't
 * either, since a network keeps its opinion. Following the best line helps: every step searches a
 * position again, one move deeper into the game, and the mean of these scores is steadier than any
 * of them. What they all overlook takes a much deeper search, so a move that is not clearly fine
 * must also pass one. Last, the engine plays the game on for both sides: some moves cost little and
 * lose all the same, and an opening should hold the draw.
 */
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { CheckersBook, packCheckersBook } from '../src/main/checkers-book'
import { regicideBinaryPath } from '../src/main/bundled-engines'
import { checkersExpectedPoints } from '../src/shared/checkers-review'
import {
  START_FEN,
  gameOutcome,
  legalMoves,
  parseFen,
  playMove,
  toFen,
  type CheckersPosition
} from '../src/shared/games/checkers'

/** Halfway between a Good move (below 0.05) and a Mistake (from 0.1), so neither is far off. */
const MAX_LOSS = 0.075
/** As long as the chess book. */
const MAX_PLY = 40
/** Regicide's books with a score for every move of a position. */
const ANALYSED = [
  'experiments/book-deep2/book_deep2b.bin',
  'experiments/book-deep-acf156/book_deep_acf156.bin',
  'experiments/book-n4c/book_n4c.bin'
]
/** How many further positions along the best line are searched. */
const LINE = 2

const [source, cache, database] = process.argv.slice(2)
if (!source || !cache)
  throw new Error(
    'Usage: build-checkers-book.ts <Regicide checkout> <cache folder> [<endgame database>]'
  )
mkdirSync(cache, { recursive: true })
/** The engine's own network and two for other opinions. */
const NETWORKS = {
  shipped: 'builtin',
  second: resolve(source, 'experiments/nnue6/n6c.nnue'),
  third: resolve(source, 'experiments/nnue5/v2b.nnue')
}
type Network = keyof typeof NETWORKS

// Regicide's book files (src/book.cpp) and its position keys (src/position.hpp).
const U64 = (1n << 64n) - 1n
let seed = 0x9e3779b97f4a7c15n
const pieceKeys = Array.from({ length: 128 }, () => {
  seed = (seed + 0x9e3779b97f4a7c15n) & U64
  let key = ((seed ^ (seed >> 30n)) * 0xbf58476d1ce4e5b9n) & U64
  key = ((key ^ (key >> 27n)) * 0x94d049bb133111ebn) & U64
  return key ^ (key >> 31n)
})
const engineSquare = (square: number): number => (7 - ((square - 1) >> 2)) * 4 + ((square - 1) & 3)
function positionKey({ turn, squares }: CheckersPosition): bigint {
  let key = turn === 'white' ? 0xf1e2d3c4b5a69788n : 0n
  for (const [index, piece] of squares.entries())
    if (piece) {
      const kind = (piece.color === 'white' ? 2 : 0) + (piece.king ? 1 : 0)
      key ^= pieceKeys[kind * 32 + engineSquare(index + 1)]
    }
  return key
}
interface Entry {
  from: number
  to: number
  /** Which of the legal moves between these squares. */
  same: number
  depth: number
  score: number
}
function readBook(file: string): { moves: Map<bigint, Entry[]>; avoided: Map<bigint, Entry[]> } {
  const data = readFileSync(join(source, file))
  const version = data.readUInt32LE(4)
  if (data.toString('latin1', 0, 4) !== 'RGBK' || version > 2)
    throw new Error(`${file} is no book.`)
  const counts = [data.readUInt32LE(8), version === 2 ? data.readUInt32LE(12) : 0]
  let at = version === 2 ? 16 : 12
  const [moves, avoided] = counts.map((count) => {
    const entries = new Map<bigint, Entry[]>()
    for (let i = 0; i < count; i++, at += 16) {
      const key = data.readBigUInt64LE(at)
      const [from, to, same, depth] = data.subarray(at + 8)
      const entry = { from, to, same, depth, score: data.readInt16LE(at + 12) }
      entries.set(key, [...(entries.get(key) ?? []), entry])
    }
    return entries
  })
  return { moves, avoided }
}
const shipped = readBook('src/weights/book.bin')
const analysed = ANALYSED.map((file) => readBook(file).moves)

interface Move {
  text: string
  fen: string
  /** In one of the books, or on the way to a position there. */
  known: boolean
  /** What it loses, by each analysed book that has the position. */
  losses: number[]
}
const inBooks = (key: bigint): boolean =>
  shipped.moves.has(key) || analysed.some((book) => book.has(key))
/** Whether a book has the position, or the one that only legal moves lead to. */
function leadsToBook(position: CheckersPosition, steps = 8): boolean {
  if (inBooks(positionKey(position))) return true
  const moves = legalMoves(position)
  return moves.length === 1 && steps > 0 && leadsToBook(playMove(position, moves[0]), steps - 1)
}
const movesOf = new Map<string, Move[]>()
function moves(fen: string): Move[] {
  const kept = movesOf.get(fen)
  if (kept) return kept
  const position = parseFen(fen)
  const key = positionKey(position)
  const legal = legalMoves(position)
  const named = legal.map((move, index) => {
    const from = engineSquare(move.from)
    const to = engineSquare(move.to)
    const same = legal
      .slice(0, index)
      .filter((m) => m.from === move.from && m.to === move.to).length
    return (entry: Entry) => entry.from === from && entry.to === to && entry.same === same
  })
  const scores = analysed.map((book) => {
    const entries = book.get(key)?.filter(({ depth }) => depth) ?? []
    const found = named.map((is) => entries.find(is)?.score)
    // Only a score for each legal move says what the others would have been worth.
    return found.every((score) => score !== undefined) ? found : null
  })
  const result = legal.map((move, index) => {
    const after = playMove(position, move)
    const avoided = shipped.avoided.get(key)?.some(named[index])
    return {
      text: move.text,
      fen: toFen(after),
      known:
        !avoided &&
        (shipped.moves.get(key)?.some(named[index]) ||
          scores.some((found) => found) ||
          leadsToBook(after)),
      losses: scores.flatMap((found) =>
        found
          ? checkersExpectedPoints(Math.max(...found)) - checkersExpectedPoints(found[index])
          : []
      )
    }
  })
  movesOf.set(fen, result)
  return result
}

/** Regicide, asked over its text protocol (see src/main/regicide.ts). */
class Engine {
  private child = spawn(regicideBinaryPath('resources/engines/regicide'), [], {
    stdio: ['pipe', 'pipe', 'inherit']
  })
  private network: Network = 'shipped'
  private scores: number[] = []
  private done?: (best: string) => void
  constructor() {
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      const [, depth, score] = /^info depth (\d+) .*? score (-?\d+) /.exec(line) ?? []
      if (depth) this.scores[Number(depth)] = Number(score)
      if (line.startsWith('bestmove')) this.done!(line.split(' ')[1])
      if (/cannot|nothing found|error/.test(line)) throw new Error(line)
    })
    this.send('set book off', 'set avoid 0', 'set hash 32')
    if (database) this.send(`set egdb ${database}`)
  }
  private send(...lines: string[]): void {
    this.child.stdin.write(lines.map((line) => line + '\n').join(''))
  }
  private async go(network: Network, position: string, limit: string): Promise<string> {
    if (network !== this.network) this.send(`set evalfile ${NETWORKS[network]}`)
    this.network = network
    this.scores = []
    this.send(`position fen ${position}`, `go ${limit}`)
    return new Promise((done) => (this.done = done))
  }
  /** The best move and the scores of the last four iterations, for the side to move. */
  async search(network: Network, fen: string, depth: number): Promise<string[]> {
    this.send('newgame')
    const best = await this.go(network, fen, `depth ${depth}`)
    // A search that proves a result early skips the other iterations.
    let last = this.scores.find((score) => score !== undefined)!
    const all = Array.from({ length: depth + 1 }, (_, d) => (last = this.scores[d] ?? last))
    return [best, all.slice(-4).join()]
  }
  /**
   * The points of the side to move when the engine plays the game to its end for both, thinking
   * for about so many nodes per move. How many it is differs by move and `game`, and so do the
   * games: there are seven, from 0 to 6.
   */
  async playOut(fen: string, nodes: number, game: number): Promise<number> {
    const { turn } = parseFen(fen)
    const previous: CheckersPosition[] = []
    let position = parseFen(fen)
    let played = `${fen} moves`
    this.send('newgame')
    for (;;) {
      const outcome = gameOutcome(position, previous)
      if (outcome) return outcome.kind === 'draw' ? 0.5 : outcome.winner === turn ? 1 : 0
      const legal = legalMoves(position)
      if (database && position.squares.filter(Boolean).length <= 7) {
        await this.go('shipped', played, 'depth 1')
        const score = this.scores.find((score) => score !== undefined)!
        // Only a result from the endgame database scores as high as this.
        if (Math.abs(score) > 3000) return score > 0 === (position.turn === turn) ? 1 : 0
        if (score === 0) return 0.5
      }
      const share = 100 + 23 * ((game * 5 + previous.length * (game + 1)) % 7)
      const best = legal[1]
        ? await this.go('shipped', played, `nodes ${Math.floor((nodes * share) / 170)}`)
        : legal[0].text
      previous.push(position)
      position = playMove(
        position,
        legal.find(({ text }) => text === best)!
      )
      played += ` ${best}`
    }
  }
  end(): void {
    this.child.stdin.end('quit\n')
  }
}
const engines = Array.from({ length: Math.max(1, availableParallelism() - 2) }, () => new Engine())
const free = [...engines]
const waiting: ((engine: Engine) => void)[] = []

const done = new Map<string, Map<string, string[] | Promise<string[]>>>()
/** What an engine finds out about a position, from the cache folder if it is there. */
async function once(
  name: string,
  fen: string,
  work: (engine: Engine) => Promise<string[]>
): Promise<string[]> {
  const file = join(cache, `${name}.tsv`)
  let kept = done.get(name)
  if (!kept) {
    const lines = existsSync(file) ? readFileSync(file, 'utf8').trimEnd().split('\n') : []
    kept = new Map(
      lines.map((line) => line.split('\t')).map(([fen, ...result]) => [fen, result] as const)
    )
    done.set(name, kept)
  }
  const run = async (): Promise<string[]> => {
    const engine = free.pop() ?? (await new Promise<Engine>((start) => waiting.push(start)))
    const result = await work(engine)
    const next = waiting.shift()
    if (next) next(engine)
    else free.push(engine)
    appendFileSync(file, [fen, ...result].join('\t') + '\n')
    return result
  }
  if (!kept.has(fen)) kept.set(fen, run())
  return kept.get(fen)!
}
async function search(
  network: Network,
  depth: number,
  fen: string
): Promise<{ best: string; scores: number[] }> {
  const [best, scores] = await once(`${network}-${depth}`, fen, (engine) =>
    engine.search(network, fen, depth)
  )
  return { best, scores: scores.split(',').map(Number) }
}
/** The mean points of the side to move over `games` games that are played to their end. */
async function points(fen: string, nodes: number, games: number): Promise<number> {
  const [results] = await once(`played-${nodes}`, fen, async (engine) => {
    const results: number[] = []
    for (let game = 0; game < games; game++) results.push(await engine.playOut(fen, nodes, game))
    return [results.join()]
  })
  return mean(results.split(',').map(Number))
}
function mean(values: number[]): number {
  return values.reduce((a, b) => a + b) / values.length
}

/**
 * The expected score of a position's side to move: the mean over the best line, and over three
 * iterations of each search, the last ones or those before them.
 */
async function expected(
  network: Network,
  depth: number,
  fen: string,
  iterations: 'last' | 'before',
  line: number
): Promise<number> {
  const found: number[] = []
  let position = fen
  for (let step = 0; step <= line; step++) {
    const played = moves(position)
    // A side without a move has lost.
    const { best, scores } = played.length
      ? await search(network, depth, position)
      : { best: '', scores: [-30000, -30000, -30000, -30000] }
    const used = iterations === 'last' ? scores.slice(1) : scores.slice(0, 3)
    const points = mean(used.map(checkersExpectedPoints))
    found.push(step % 2 ? 1 - points : points)
    const next = played.find(({ text }) => text === best)
    if (!next) break
    position = next.fen
  }
  return mean(found)
}
/** What a move loses. The position after it is a ply deeper in the search of the one before. */
const searchedLoss = async (
  network: Network,
  depth: number,
  before: string,
  after: string,
  line: number
): Promise<number> =>
  Math.max(
    0,
    (await expected(network, depth, before, 'last', line)) -
      (1 - (await expected(network, depth, after, 'before', line)))
  )

interface Judged {
  before: string
  move: Move
  loss: number
  /** What each source says: the analysed books and then the networks. */
  sources: number[]
}
async function judge(before: string, move: Move): Promise<Judged> {
  const judged = (searched: number[]): Judged & { low: number; high: number } => {
    const sources = [...move.losses, ...searched]
    return {
      before,
      move,
      sources,
      loss: mean(sources),
      low: Math.min(...sources),
      high: Math.max(...sources)
    }
  }
  const look = (network: Network, depth: number, line = LINE): Promise<number> =>
    searchedLoss(network, depth, before, move.fen, line)
  // Most bad moves in the analysed books are hopeless.
  if (move.losses.length && judged([]).low >= 0.2) return judged([])
  const first = judged([await look('shipped', 14)])
  if (move.losses.length) {
    if (first.loss < 0.045 && first.high < 0.08) return first
    if (first.loss >= 0.11 && first.low >= MAX_LOSS) return first
  } else if (first.loss < 0.03 || first.loss >= 0.16) return first
  const networks = Object.keys(NETWORKS) as Network[]
  const second = judged(await Promise.all(networks.map((network) => look(network, 16))))
  const sure = second.loss < 0.05 && second.high - second.low < 0.08
  if (second.loss >= MAX_LOSS || sure) return second
  const deep = await look('shipped', 22, 0)
  return deep < 0.1 ? second : { ...second, loss: deep, sources: [...second.sources, deep] }
}

/** Whether a move that scores well also holds when the engine plays the game on for both sides. */
async function holds(before: string, { fen }: Move): Promise<boolean> {
  // Fast games are soon played, but they lose some positions that better play holds, so a move only
  // fails when it still loses in longer ones.
  if (1 - (await points(fen, 20000, 6)) >= 0.5) return true
  const after = 1 - (await points(fen, 100000, 7))
  if (after > 0.3) return true
  // A game that was lost already is not this move's fault.
  if ((await points(before, 100000, 7)) - after < 0.1) return true
  return 1 - (await points(fen, 500000, 6)) > 0.34
}

/** The deck's openings that are played, from Regicide's match tool. */
function approvedOpenings(): string[] {
  const deck = readFileSync(join(source, 'tools/match/openings.cpp'), 'utf8')
  const cards = [...deck.matchAll(/\{\d+, "([-x\d ]+)", '([XMB])'/g)].filter(
    ([, , kind]) => kind !== 'B'
  )
  if (cards.length !== 156) throw new Error(`${cards.length} openings instead of 156.`)
  return cards.map(([, text]) =>
    text.split(' ').reduce((fen, move) => moves(fen).find((m) => m.text === move)!.fen, START_FEN)
  )
}

async function main(): Promise<void> {
  /** The Book moves of a position. */
  const book = new Map<string, Set<Move>>()
  const add = (before: string, move: Move): void => {
    book.set(before, (book.get(before) ?? new Set()).add(move))
  }
  const approved = new Set(approvedOpenings())
  for (const first of moves(START_FEN))
    for (const second of moves(first.fen))
      for (const third of moves(second.fen))
        if (approved.has(third.fen)) {
          add(START_FEN, first)
          add(first.fen, second)
          add(second.fen, third)
        }

  const seen = new Set(approved)
  const results: string[] = []
  let level = [...approved]
  for (let ply = 3; level.length && ply < MAX_PLY; ply++) {
    const candidates = level.flatMap((before) =>
      moves(before)
        .filter((move, _, all) => all.length > 1 && move.known)
        .map((move) => ({ before, move }))
    )
    const judged = await Promise.all(candidates.map(({ before, move }) => judge(before, move)))
    const sound = judged.filter(({ loss }) => loss < MAX_LOSS)
    const held = await Promise.all(
      sound.map(({ before, move, loss }) => loss < 0.02 || holds(before, move))
    )
    const good = sound.filter((_, index) => held[index])
    for (const { before, move } of good) add(before, move)
    for (const { before, move, loss, sources } of judged)
      results.push(
        [ply, before, move.text, move.fen, loss.toFixed(4), sources.map((s) => s.toFixed(4))].join(
          '\t'
        )
      )
    // The only legal move is part of the opening, whatever it is.
    const forced = level.flatMap((before) => (moves(before).length === 1 ? moves(before) : []))
    level = [...good.map(({ move }) => move), ...forced]
      .map(({ fen }) => fen)
      .filter((fen) => !seen.has(fen) && seen.add(fen))
    console.log(`Move ${ply + 1}: ${candidates.length} known, ${good.length} of them Book.`)
  }
  writeFileSync(join(cache, 'judged.tsv'), results.join('\n') + '\n')
  for (const engine of engines) engine.end()

  write(book)
}

function write(book: Map<string, Set<Move>>): void {
  // The book goes through a forced move if there is a Book move after it.
  const goesOn = (fen: string): boolean => {
    const all = moves(fen)
    const on = !!book.get(fen)?.size || (all.length === 1 && goesOn(all[0].fen))
    if (on && all.length === 1) book.set(fen, new Set(all))
    return on
  }
  const numbers = new Map([[START_FEN, 0]])
  const packed = packCheckersBook(
    // Goes on through the positions that it adds.
    Array.from(numbers.keys(), (before) => {
      goesOn(before)
      return moves(before).flatMap((move, index) => {
        if (!book.get(before)?.has(move)) return []
        if (!numbers.has(move.fen)) numbers.set(move.fen, numbers.size)
        return { move: index, to: numbers.get(move.fen)! }
      })
    })
  )
  const opened = new CheckersBook(packed)
  let count = 0
  for (const [before, number] of numbers) {
    const good = opened.moves(number).map(({ move, to }) => {
      const { fen } = moves(before)[move]
      if (numbers.get(fen) !== to) throw new Error('The packed book leads to other positions.')
      return moves(before)[move]
    })
    if (
      good.length !== (book.get(before)?.size ?? 0) ||
      !good.every((move) => book.get(before)!.has(move))
    )
      throw new Error('The packed book has other moves.')
    count += good.length
  }
  const title = `${count} moves to ${numbers.size - 1} positions`
  console.log(`${title}.`)
  writeFileSync(
    'src/main/checkers-book-data.ts',
    '// Generated by scripts/build-checkers-book.ts from Regicide and its opening books, MIT.\n' +
      `// ${title}.\n` +
      "import type { PackedCheckersBook } from './checkers-book'\n\n" +
      'export const CHECKERS_BOOK: PackedCheckersBook = {\n' +
      `  moves:\n    '${packed.moves}',\n  links:\n    '${packed.links}'\n}\n`
  )
}
void main()
