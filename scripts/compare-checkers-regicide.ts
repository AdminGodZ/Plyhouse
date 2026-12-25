/**
 * Checks src/shared/games/checkers against the Regicide engine, which is the reference for its
 * rules and notation. For each position it asks Regicide for the FEN it reads (`d`), its legal
 * moves (`moves`), the FEN after each of them (`position fen … moves <text>`, which also checks
 * that Regicide reads the move text back) and `perft` up to a depth, and compares them with this
 * module. Prints Regicide's answers as JSON (what tests/checkers-regicide.test.ts records) and
 * exits non-zero on any difference.
 *
 *   node --import tsx scripts/compare-checkers-regicide.ts <regicide binary> <depth> [FEN ...]
 *
 * Without FENs it checks the start position. Use a Regicide built from current source: older
 * builds (0.1) wrote captures by their two ends only.
 */
import { spawnSync } from 'node:child_process'
import {
  applyMove,
  legalMoves,
  parseFen,
  perft,
  START_FEN,
  toFen
} from '../src/shared/games/checkers'

const [binary, depthArg, ...fens] = process.argv.slice(2)
if (!binary || !depthArg) {
  console.error('usage: compare-checkers-regicide.ts <regicide binary> <depth> [FEN ...]')
  process.exit(2)
}
const depth = Number(depthArg)

function regicide(commands: string[]): string[] {
  const run = spawnSync(binary, [], { input: [...commands, 'quit', ''].join('\n') })
  if (run.status !== 0) throw new Error(`${binary} failed: ${run.stderr}`)
  return run.stdout.toString().split('\n')
}
const fenLines = (lines: string[]): string[] => lines.filter((line) => /^[BW]:W/.test(line))

let failures = 0
const report: unknown[] = []
for (const fen of fens.length ? fens : [START_FEN]) {
  const counts = Array.from({ length: depth }, (_, i) => `perft ${i + 1}`)
  const lines = regicide([`position fen ${fen}`, 'd', 'moves', ...counts])
  const engineFen = fenLines(lines)[0]
  const moves = lines.flatMap((line) => /^\d+: (\S+)$/.exec(line)?.[1] ?? [])
  const engineCounts = lines.flatMap((line) => /^perft\(\d+\) = (\d+)/.exec(line)?.[1] ?? [])
  const after = fenLines(regicide(moves.flatMap((m) => [`position fen ${fen} moves ${m}`, 'd'])))
  report.push({ fen: engineFen, moves, after, perft: engineCounts.map(Number) })

  const position = parseFen(fen)
  const ours = {
    fen: toFen(position),
    moves: legalMoves(position).map((m) => m.text),
    after: moves.map((m) => toFen(applyMove(position, m))),
    perft: engineCounts.map((_, i) => perft(position, i + 1))
  }
  const theirs = report[report.length - 1] as typeof ours
  for (const key of ['fen', 'moves', 'after', 'perft'] as const)
    if (JSON.stringify(ours[key]) !== JSON.stringify(theirs[key])) {
      failures++
      console.error(`${fen}: ${key} differs\n  ours     ${ours[key]}\n  regicide ${theirs[key]}`)
    }
}
console.log(JSON.stringify(report, null, 2))
process.exit(failures ? 1 : 0)
