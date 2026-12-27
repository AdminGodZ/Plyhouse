/**
 * Makes checkers positions from games that Regicide plays against itself:
 *
 *   node --import tsx scripts/board-reader/checkers-positions.ts <regicide> <games> <out.npy>
 *
 * Every row holds the 64 squares from the top left, seen from White (0 is empty, then black man and
 * king, white man and king), the two squares of the last move and whether White is to move. Also
 * prints how often it is a side's move when only that side can capture.
 */
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { createInterface } from 'node:readline'
import {
  applyMove,
  gameOutcome,
  legalMoves,
  startPosition,
  toFen,
  type CheckersPosition
} from '../../src/shared/games/checkers'

const [binary, gamesArg, out] = process.argv.slice(2)
if (!out) throw new Error('usage: checkers-positions.ts <regicide> <games> <out.npy>')
const GAMES = Number(gamesArg)
const PER_GAME = 12
/** Random moves at the start of a game, and how often one follows later, so that games differ. */
const OPENING = 6
const SLIPS = 0.12

/** Where square n lies among the 64. */
const placeOf = (n: number): number => {
  const row = (n - 1) >> 2
  return row * 8 + 2 * ((n - 1) & 3) + (row % 2 ? 0 : 1)
}
const random = (below: number): number => Math.floor(Math.random() * below)

const rows: Uint8Array[] = []
/** Positions where only one side can capture, and how many of them have that side to move. */
const threats = { all: 0, toMove: 0 }

function record(position: CheckersPosition, from: number, to: number): void {
  const row = new Uint8Array(67)
  position.squares.forEach((piece, i) => {
    if (!piece) return
    const black = piece.color === 'black'
    row[placeOf(i + 1)] = (black ? 1 : 3) + (piece.king ? 1 : 0)
  })
  row.set([placeOf(from), placeOf(to), position.turn === 'white' ? 1 : 0], 64)
  rows.push(row)
  const captures = (turn: CheckersPosition['turn']): boolean =>
    legalMoves({ ...position, turn }).some((move) => move.captures.length > 0)
  const other = position.turn === 'white' ? 'black' : 'white'
  const [mine, theirs] = [captures(position.turn), captures(other)]
  if (mine === theirs) return
  threats.all++
  if (mine) threats.toMove++
}

async function play(games: () => boolean): Promise<void> {
  const engine = spawn(binary, [], { stdio: ['pipe', 'pipe', 'ignore'] })
  const lines = createInterface({ input: engine.stdout })[Symbol.asyncIterator]()
  const bestMove = async (position: CheckersPosition): Promise<string> => {
    engine.stdin.write(`position fen ${toFen(position)}\ngo depth ${3 + random(4)}\n`)
    for (;;) {
      const { value, done } = await lines.next()
      if (done) throw new Error('Regicide stopped.')
      const move = /^bestmove (\S+)/.exec(value)
      if (move) return move[1]
    }
  }
  while (games()) {
    const positions = [startPosition()]
    const moves: [number, number][] = []
    while (moves.length < 160 && !gameOutcome(positions[moves.length], positions.slice(0, -1))) {
      const position = positions[moves.length]
      const legal = legalMoves(position)
      const slips = moves.length < OPENING || Math.random() < SLIPS
      const best = slips || legal.length === 1 ? '' : await bestMove(position)
      const move = legal.find((it) => it.text === best) ?? legal[random(legal.length)]
      positions.push(applyMove(position, move))
      moves.push([move.from, move.to])
    }
    for (let i = 0; i < PER_GAME; i++) {
      const ply = 1 + random(moves.length)
      record(positions[ply], ...moves[ply - 1])
    }
  }
  engine.stdin.end('quit\n')
}

async function main(): Promise<void> {
  let left = GAMES
  await Promise.all(
    Array.from({ length: availableParallelism() - 4 }, () => play(() => left-- > 0))
  )
  let header = `{'descr': '|u1', 'fortran_order': False, 'shape': (${rows.length}, 67), }`
  header += `${' '.repeat(63 - ((10 + header.length) % 64))}\n`
  const start = Buffer.from(`\x93NUMPY\x01\x00..${header}`, 'latin1')
  start.writeUInt16LE(header.length, 8)
  for (let i = rows.length - 1; i > 0; i--) {
    const j = random(i + 1)
    ;[rows[i], rows[j]] = [rows[j], rows[i]]
  }
  writeFileSync(out, Buffer.concat([start, ...rows]))
  console.log(rows.length, 'positions')
  console.log(`only one side can capture: its move in ${threats.toMove} of ${threats.all}`)
}
void main()
