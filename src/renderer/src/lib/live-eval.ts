import { CHECKERS_SCORE_SCALE } from '../../../shared/checkers-review'
import type { EngineLine, GameKind, Side } from '../../../shared/types'

/**
 * What live analysis knows about a position. A new search starts shallow and says little at first,
 * so what is already known stays until the search has something better to say.
 */
export interface Known {
  /** The evaluation: what the bar shows. */
  best: EngineLine
  /** The lines to list, best first. Empty when only the evaluation is known. */
  lines: EngineLine[]
  /** All lines come from one search of this position, rather than from the position before it. */
  whole: boolean
}

/**
 * The depth from which a running search may give a position its first evaluation. Shallower
 * iterations lean towards the side to move, so the bar would bob at every move.
 */
const MIN_DEPTH = 8

/** The winner of a forced mate (or a proven checkers win), or null. */
function winner(line: EngineLine): Side | null {
  return line.mate === null ? null : line.cp >= 0 ? 'w' : 'b'
}

/**
 * What the lines of a position say about the position after `move`, played by `mover`:
 * - a move that starts one of the lines leads along it, one move closer to a mate;
 * - a side that is being mated is still being mated, whatever it plays;
 * - otherwise nothing is known.
 */
export function carryOver(before: Known | undefined, move: string, mover: Side): Known | undefined {
  if (!before) return undefined
  const line = before.lines.find(({ pv }) => pv[0] === move)
  if (!line) {
    const side = winner(before.best)
    if (!side || side === mover) return undefined
    return { best: { ...before.best, multipv: 1, depth: 0, pv: [] }, lines: [], whole: false }
  }
  const best = { ...line, multipv: 1, depth: Math.max(0, line.depth - 1), pv: line.pv.slice(1) }
  if (line.mate !== null && winner(line) === mover) {
    const moves = Math.max(1, Math.abs(line.mate) - 1)
    best.mate = mover === 'w' ? moves : -moves
    best.cp = mover === 'w' ? 100000 - moves : moves - 100000
  }
  return { best, lines: best.pv.length ? [best] : [], whole: false }
}

/** Whether a search's best line says more than what is known. */
function improves(next: EngineLine, best: EngineLine): boolean {
  if (best.mate === null) return next.mate !== null || next.depth > best.depth
  // A mate that was found stays found: a search that does not see it has not looked far enough.
  if (next.mate === null) return false
  if (winner(next) !== winner(best)) return true
  // The distance of an endgame-database win is not the number of moves to the end.
  if (best.proof || next.proof) return !!best.proof
  const closer = Math.abs(best.mate) - Math.abs(next.mate)
  return closer > 0 || (closer === 0 && next.depth > best.depth)
}

/**
 * What is known once a search of the position reports `lines`. Returns `known` itself when the
 * search has nothing to add yet. `ended`: these are its final lines.
 */
export function refine(
  known: Known | undefined,
  lines: EngineLine[],
  ended: boolean
): Known | undefined {
  const next = lines[0]
  if (!next) return known
  if (!known)
    return ended || next.depth >= MIN_DEPTH ? { best: next, lines, whole: true } : undefined
  if (improves(next, known.best)) return { best: next, lines, whole: true }
  if (known.whole && known.lines.length >= lines.length) return known
  // The best line stays and the search fills in the others.
  const { best } = known
  if (!best.pv.length) return { best, lines, whole: false }
  const others = lines.filter(({ pv }) => pv[0] !== best.pv[0]).slice(0, lines.length - 1)
  return {
    best,
    lines: [best, ...others].map((line, i) => ({ ...line, multipv: i + 1 })),
    whole: false
  }
}

/** How many positions a session remembers. */
const MEMORY = 2000

/**
 * The evaluations of the positions seen so far, so that going back and forth through a game never
 * starts from nothing. A position is known by the moves that led to it (`path`, separated by
 * spaces) within a `scope`: the engine and the position the game started from.
 */
export class EvalMemory {
  private entries = new Map<string, Known>()
  set(scope: string, path: string, known: Known): void {
    const key = `${scope}|${path}`
    this.entries.delete(key)
    this.entries.set(key, known)
    if (this.entries.size > MEMORY) this.entries.delete(this.entries.keys().next().value!)
  }
  /** What is known when arriving at a position, `mover` having played its last move. */
  recall(scope: string, path: string, mover: Side, reviewed?: EngineLine): Known | undefined {
    const known = this.entries.get(`${scope}|${path}`)
    if (known) return known
    if (reviewed)
      return { best: reviewed, lines: reviewed.pv.length ? [reviewed] : [], whole: false }
    if (!path) return undefined
    const cut = path.lastIndexOf(' ')
    const before = this.entries.get(`${scope}|${path.slice(0, Math.max(0, cut))}`)
    return carryOver(before, path.slice(cut + 1), mover)
  }
}

/** The most a side's share of the bar grows without a forced win, which alone fills the bar. */
const MAX_LEAD = 46

/**
 * White's share of the eval bar, in percent. An even curve over the whole range: a pawn moves the
 * bar by about a tenth, and a winning position still has room to get better. A checkers man is
 * worth more than a pawn, as in the review.
 */
export function whiteShare(line: EngineLine | undefined, kind: GameKind): number {
  if (!line) return 50
  if (line.mate !== null) return line.cp >= 0 ? 100 : 0
  const scale = kind === 'checkers' ? 2 * CHECKERS_SCORE_SCALE : 400
  return 50 + MAX_LEAD * Math.tanh(line.cp / scale)
}

export interface Motion {
  value: number
  velocity: number
}

/** How quickly the bar follows, in 1/s. It covers 95% of the way in about 0.6 seconds. */
const STIFFNESS = 8

/**
 * One step of a value moving to `target` like a weight on a soft spring: it speeds up, slows down
 * and never overshoots from rest. It keeps its speed when the target changes on the way.
 */
export function follow({ value, velocity }: Motion, target: number, seconds: number): Motion {
  const distance = value - target
  const pull = velocity + STIFFNESS * distance
  const decay = Math.exp(-STIFFNESS * seconds)
  return {
    value: target + (distance + pull * seconds) * decay,
    velocity: (velocity - STIFFNESS * pull * seconds) * decay
  }
}
