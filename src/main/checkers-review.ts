import { randomUUID } from 'node:crypto'
import type { RegicideEngine } from './regicide'
import { GAMES } from '../shared/games'
import { checkersOutcome } from '../shared/games/checkers-document'
import { applyMove, legalMoves, parseFen, toFen } from '../shared/games/checkers'
import { sideScore } from '../shared/analysis'
import {
  BALLOT_PLIES,
  checkersBookMoves,
  checkersExpectedPoints,
  checkersResultLine,
  classifyCheckersMove,
  othersLimit
} from '../shared/checkers-review'
import type { EngineLine, EngineProfile, GameDocument, GameNode, MoveReview } from '../shared/types'

/** How deep a glance goes. It sees which moves lose a man at once. */
const GLANCE_DEPTH = 2
/** How much shallower the first look at the other moves is. It costs a fraction of a full search. */
const FIRST_LOOK_PLIES = 6
/** How far above the limit a first look must be to settle that another move is as good. */
const FIRST_LOOK_MARGIN = 0.05

/** Engines sharing work. Each takes the job that is furthest to the front of the game. */
class EnginePool {
  private waiting: { order: number; start: (engine: RegicideEngine) => void }[] = []
  private free: RegicideEngine[]
  constructor(engines: RegicideEngine[]) {
    this.free = [...engines]
  }
  async run<T>(order: number, work: (engine: RegicideEngine) => Promise<T>): Promise<T> {
    const engine =
      this.free.pop() ??
      (await new Promise<RegicideEngine>((start) => this.waiting.push({ order, start })))
    try {
      return await work(engine)
    } finally {
      this.release(engine)
    }
  }
  private release(engine: RegicideEngine): void {
    if (!this.waiting.length) {
      this.free.push(engine)
      return
    }
    const next = this.waiting.reduce((first, job) => (job.order < first.order ? job : first))
    this.waiting.splice(this.waiting.indexOf(next), 1)
    next.start(engine)
  }
}

/**
 * Grades the whole main line. Every position is searched from an empty hash table, so the review is
 * the same however many engines share it. `check` throws once the review is cancelled or an engine
 * has stopped.
 */
export async function reviewCheckersMoves(
  game: GameDocument,
  nodes: GameNode[],
  depth: number,
  profile: EngineProfile,
  engines: RegicideEngine[],
  check: () => void,
  graded: (move: MoveReview, completed: number) => void
): Promise<MoveReview[]> {
  const pool = new EnginePool(engines)
  const root = game.nodes[game.rootId]
  const played = nodes.map((node) => node.uci)
  const search = async (
    engine: RegicideEngine,
    channel: 'review' | 'play',
    fen: string,
    moves: string[],
    to: number
  ): Promise<EngineLine | undefined> => {
    check()
    const result = await engine.search(
      {
        id: randomUUID(),
        game: 'checkers',
        engineId: profile.id,
        channel,
        fen,
        depth: to,
        multiPV: 1,
        history: { initialFen: root.fen, moves }
      },
      profile,
      () => {}
    )
    check()
    return result.lines[0]
  }
  const evaluate = async (
    order: number,
    fen: string,
    moves: string[],
    to = depth
  ): Promise<EngineLine> => {
    // A side without a move has lost.
    if (!legalMoves(parseFen(fen)).length)
      return checkersResultLine(fen.startsWith('W') ? 0 : 1, depth)
    const line = await pool.run(order, (engine) => search(engine, 'review', fen, moves, to))
    if (!line) throw new Error('Engine returned no evaluation for this position.')
    return line
  }
  /** How many moves from the start on are in the opening book. */
  const book = pool.run(0, async (engine) => {
    const lookups: (EngineLine | undefined)[] = []
    for (const [index, { fen }] of nodes.entries()) {
      // Only players use the book. It answers with depth 0, and so does the endgame database.
      const line = await search(engine, 'play', fen, played.slice(0, index + 1), 1)
      lookups.push(line?.depth === 0 && !line.proof ? line : undefined)
      if (checkersBookMoves(lookups) < index + 1 && index + 1 >= BALLOT_PLIES) break
    }
    return checkersBookMoves(lookups)
  })
  /**
   * The search after the best of the other moves, or after the first that is above the limit. None
   * if a glance is enough to rule them all out and the played move should not be `obvious`.
   */
  const secondChoice = async (
    index: number,
    { limit, obvious }: { limit: number; obvious: boolean }
  ): Promise<EngineLine | undefined> => {
    const position = parseFen(game.nodes[nodes[index].parentId!].fen)
    const side = position.turn === 'white' ? 'w' : 'b'
    const points = (line: EngineLine): number => checkersExpectedPoints(sideScore(line, side))
    const look = (move: { fen: string; text: string }, to?: number): Promise<EngineLine> =>
      evaluate(index, move.fen, [...played.slice(0, index), move.text], to)
    const others = legalMoves(position)
      .filter(({ text }) => text !== played[index])
      .map((move) => ({ text: move.text, fen: toFen(applyMove(position, move)) }))
    if (!obvious) {
      const glances: EngineLine[] = []
      for (const move of others) glances.push(await look(move, Math.min(GLANCE_DEPTH, depth)))
      if (glances.every((line) => points(line) <= limit)) return undefined
    }
    const firstLook = Math.min(depth, Math.max(GLANCE_DEPTH, depth - FIRST_LOOK_PLIES))
    let best: { line: EngineLine; move: (typeof others)[number] } | undefined
    for (const move of others) {
      const line = await look(move, firstLook)
      if (points(line) > limit + FIRST_LOOK_MARGIN) return line
      if (!best || points(line) > points(best.line)) best = { line, move }
    }
    return best && look(best.move)
  }

  const positions = [root, ...nodes].map((node, index) => {
    const outcome = checkersOutcome(game, node.id)
    return outcome
      ? Promise.resolve(checkersResultLine(GAMES.checkers.whiteScore(outcome.result) ?? 0.5, depth))
      : evaluate(index, node.fen, played.slice(0, index))
  })
  const searches = nodes.map(async (node, index) => {
    const parentFen = game.nodes[node.parentId!].fen
    const [before, after] = await Promise.all([positions[index], positions[index + 1]])
    const others = (await book) > index ? null : othersLimit(node.uci, parentFen, before, after)
    const second = others ? await secondChoice(index, others) : undefined
    return { parentFen, before, after, second }
  })
  // The loop below reports the first failure. The searches after it fail with it.
  for (const running of [book, ...positions, ...searches]) running.catch(() => {})

  const moves: MoveReview[] = []
  for (const [index, node] of nodes.entries()) {
    const { parentFen, before, after, second } = await searches[index]
    const previous = moves.at(-1)
    const move = classifyCheckersMove(node, parentFen, before, after, {
      book: (await book) > index,
      previous,
      second
    })
    moves.push(move)
    graded(move, moves.length)
  }
  return moves
}
