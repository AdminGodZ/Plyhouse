import { randomUUID } from 'node:crypto'
import { availableParallelism, totalmem } from 'node:os'
import { Chess } from 'chess.js'
import { projectPlayedAfter } from '../shared/played-root-projection'
import {
  classifyMove,
  expectedPoints,
  isBookMove,
  neededSacrifice,
  sideScore,
  type PreviousMove
} from '../shared/analysis'
import { reviewVerificationReasons, unresolvedSearchReasons } from '../shared/review-search'
import { REGICIDE_ID } from './bundled-engines'
import type { GameMemory } from './review-memory'
import type { UciEngine } from './uci'
import type {
  EngineLine,
  EngineProfile,
  GameDocument,
  GameNode,
  MoveReview,
  SearchRequest,
  SearchResult,
  Side
} from '../shared/types'

/** Moves one engine reviews in a row, sharing its memory of the positions between them. */
const STRETCH_PLIES = 8
const MAX_REVIEW_ENGINES = 6
/** Room for one engine besides its hash table: Stockfish with its network, Lite, Regicide. */
const ENGINE_MB = 200
const LITE_ENGINE_MB = 130
const REGICIDE_MB = 20

/**
 * How many engines share a review: up to six, on at most half the processor's cores and an
 * eighth of the computer's memory.
 */
export function reviewEngineCount(
  profile: EngineProfile,
  cores = availableParallelism(),
  memoryBytes = totalmem()
): number {
  const programMB =
    profile.id === 'stockfish-lite'
      ? LITE_ENGINE_MB
      : profile.id === REGICIDE_ID
        ? REGICIDE_MB
        : ENGINE_MB
  const engineMB = programMB + Number(profile.options.Hash)
  return Math.max(
    1,
    Math.min(
      MAX_REVIEW_ENGINES,
      Math.floor(cores / 2 / Number(profile.options.Threads)),
      Math.floor(memoryBytes / 8 / 1048576 / engineMB)
    )
  )
}

/** Moves `start` up to, but not including, `end` of the main line. */
export interface Stretch {
  start: number
  end: number
}

/**
 * The parts of a game that engines can review independently. Every stretch starts with an empty hash
 * table, so a review is the same however many engines share it. The opening book stays in one part:
 * whether a move is Book depends on all the moves before it.
 */
export function reviewStretches(game: GameDocument, nodes: GameNode[]): Stretch[] {
  const leftBook = nodes.findIndex((node) => !isBookMove(game, node))
  const book = leftBook < 0 ? nodes.length : leftBook
  const stretches: Stretch[] = []
  for (let start = 0; start < nodes.length;) {
    const end = Math.min(nodes.length, Math.max(start + STRETCH_PLIES, start ? 0 : book))
    stretches.push({ start, end })
    start = end
  }
  return stretches
}

/** What a move's grade takes from the move before it. */
function previousMoveContext(previous: PreviousMove): string {
  return `${previous.classification === 'book'} ${previous.expectedPointsLoss >= 0.1}`
}
/** Stands in for the move before a stretch, which another engine may still be reviewing. */
const ordinaryMove: PreviousMove = { classification: 'best', expectedPointsLoss: 0 }

/** Walks along the game's main line, keeping the history that repetition draws depend on. */
class ReviewCursor {
  private position!: Chess
  private played!: number
  private drawn!: boolean
  private wasDrawn!: boolean
  constructor(
    private game: GameDocument,
    private nodes: GameNode[]
  ) {
    this.reset()
  }
  private reset(): void {
    this.position = new Chess(this.game.nodes[this.game.rootId].fen)
    this.played = 0
    this.drawn = this.wasDrawn = this.position.isDraw()
  }
  /** The position after main line move `index`. Going back starts over from the first move. */
  after(index: number): { position: Chess; drawnBefore: boolean; drawnAfter: boolean } {
    if (index < this.played - 1) this.reset()
    while (this.played <= index) {
      this.wasDrawn = this.drawn
      this.position.move(this.nodes[this.played++].san)
      this.drawn = this.position.isDraw()
    }
    return { position: this.position, drawnBefore: this.wasDrawn, drawnAfter: this.drawn }
  }
}

export interface MoveReviewContext {
  game: GameDocument
  nodes: GameNode[]
  engineId: string
  depth: number
  ratings: Record<Side, number>
}

/**
 * Grades main line move `index`: searches the position it was played in, and searches deeper when
 * the first result is not settled. `search` runs one engine search.
 */
async function reviewMove(
  { game, nodes, engineId, depth: baseDepth, ratings }: MoveReviewContext,
  index: number,
  cursor: ReviewCursor,
  previous: PreviousMove | undefined,
  search: (request: SearchRequest) => Promise<SearchResult>
): Promise<MoveReview> {
  const node = nodes[index]
  const parent = game.nodes[node.parentId!]
  const { position: positionAfter, drawnBefore, drawnAfter } = cursor.after(index)
  const knownDrawContinuation = drawnBefore && drawnAfter
  const initialFen = game.nodes[game.rootId].fen
  const historyMoves = nodes.slice(0, index).map((move) => move.uci)
  const side = parent.fen.split(' ')[1] as Side
  const rating = ratings[side]
  const request: Omit<SearchRequest, 'id'> = {
    engineId,
    channel: 'review',
    fen: parent.fen,
    depth: baseDepth,
    multiPV: 3,
    history: { initialFen, moves: historyMoves }
  }
  const acceptanceLines = new Map<number, EngineLine>()
  let unrestricted: SearchResult | null = null
  let forcedPlayedResult: SearchResult | null = null
  let playedOutsideCandidates = false
  let rankContradiction = false
  const evaluate = async (depth: number): Promise<MoveReview> => {
    forcedPlayedResult = null
    const candidate = await search({ ...request, id: randomUUID(), depth })
    unrestricted = candidate
    playedOutsideCandidates = false
    rankContradiction = false
    if (!candidate.lines[0]) throw new Error('Engine returned no evaluation for this position.')
    let played = candidate.lines.find((line) => line.pv[0] === node.uci)
    // Moves imported after an already adjudicated draw cannot change
    // its result, even if the engine stops at a shallow root iteration.
    if (!played && knownDrawContinuation) played = { ...candidate.lines[0], pv: [node.uci] }
    if (!played) {
      playedOutsideCandidates = true
      const forced = await search({
        ...request,
        depth: candidate.lines[0].depth,
        id: randomUUID(),
        multiPV: 1,
        searchMoves: [node.uci]
      })
      forcedPlayedResult = forced
      played = forced.lines[0]
      rankContradiction =
        !!played && sideScore(played, side) > sideScore(candidate.lines[0], side) + 10
    }
    const before = knownDrawContinuation
      ? {
          ...candidate.lines[0],
          cp: 0,
          mate: null,
          wdl: [0, 1000, 0] as [number, number, number]
        }
      : candidate.lines[0]
    if (!played) throw new Error('Engine could not evaluate the played move.')
    const after = projectPlayedAfter(played, side, positionAfter)
    const preliminary = classifyMove(game, node, before, after, candidate.lines, rating, previous)
    const actual = expectedPoints(sideScore(after, side), rating)
    const soundBoundary = rating < 1200 ? 0.4 : 0.45
    if (
      preliminary.classification === 'book' ||
      preliminary.expectedPointsLoss >= 0.02 ||
      actual < soundBoundary ||
      positionAfter.isGameOver() ||
      new Chess(parent.fen).moves().length === 1
    )
      return preliminary
    const offer = neededSacrifice(parent.fen, node, before, candidate.lines, rating)
    if (!offer) return preliminary
    const captures = positionAfter
      .moves({ verbose: true })
      .filter((move) => move.to === offer.square && move.captured)
      .map((move) => move.from + move.to + (move.promotion || ''))
    if (!captures.length) return preliminary
    // The accepting reply is searched from the resulting position. Keep
    // the same total horizon and retain the complete repetition history.
    const acceptanceDepth = Math.max(1, before.depth - 1)
    let sacrificeLine = acceptanceLines.get(acceptanceDepth)
    if (!sacrificeLine) {
      const accepting = await search({
        ...request,
        id: randomUUID(),
        fen: node.fen,
        depth: acceptanceDepth,
        multiPV: 1,
        searchMoves: captures,
        history: { initialFen, moves: [...historyMoves, node.uci] }
      })
      sacrificeLine = accepting.lines[0]
      if (!sacrificeLine) throw new Error('Engine could not evaluate the sacrifice acceptance.')
      acceptanceLines.set(acceptanceDepth, sacrificeLine)
    }
    return classifyMove(game, node, before, after, candidate.lines, rating, previous, sacrificeLine)
  }
  let review = await evaluate(baseDepth)
  const initialDepth = Math.min(review.before.depth, review.after.depth)
  const reasons = knownDrawContinuation
    ? []
    : reviewVerificationReasons(
        parent.fen,
        node.uci,
        review,
        unrestricted!,
        baseDepth,
        playedOutsideCandidates
      )
  // Book exemptions cover ordinary opening preference changes, not an
  // omitted root overtaking every candidate in the restricted search.
  if (rankContradiction) {
    for (const reason of ['root-instability', 'played-outside-candidates'] as const)
      if (!reasons.includes(reason)) reasons.push(reason)
  }
  // The reranking safeguard shares the one verification budget with
  // boundary, tactic and stability checks instead of stacking searches.
  const rerankOnly =
    rankContradiction &&
    reasons.every((reason) => ['root-instability', 'played-outside-candidates'].includes(reason))
  const verifiedDepth = reasons.length ? Math.min(30, baseDepth + (rerankOnly ? 2 : 3)) : baseDepth
  if (verifiedDepth > baseDepth) review = await evaluate(verifiedDepth)
  const remainingReasons = knownDrawContinuation
    ? []
    : unresolvedSearchReasons(parent.fen, review, unrestricted!, verifiedDepth, {
        move: node.uci,
        forcedResult: forcedPlayedResult,
        outcomeKnown: positionAfter.isGameOver()
      })
  review.verification = {
    initialDepth,
    finalDepth: Math.min(review.before.depth, review.after.depth),
    reasons,
    unresolved: remainingReasons.length > 0,
    remainingReasons
  }
  return review
}

/**
 * Grades the whole main line, handing its stretches to the engines as they become free. An engine
 * that stops (another program may have taken its memory) leaves its stretch to the others.
 * `check` throws once the review is cancelled. What `memory` knows already needs no engine.
 */
export async function reviewMoves(
  context: MoveReviewContext,
  profile: EngineProfile,
  engines: UciEngine[],
  stretches: Stretch[],
  check: () => void,
  graded: (move: MoveReview, completed: number) => void,
  memory?: GameMemory
): Promise<MoveReview[]> {
  const { game, nodes } = context
  const moves: MoveReview[] = []
  const waiting = stretches.filter((stretch) => !memory?.known.has(stretch))
  /** The searches of each stretch's first move, which may have to be graded once more. */
  const firstSearches = new Map<number, Map<string, SearchResult>>()
  /** Moves with a search that ran out of time. The next one can get further, so none is kept. */
  const cutOff = new Set<number>()
  let completed = 0
  for (const [{ start }, known] of memory?.known ?? []) {
    firstSearches.set(start, known[0].searches!)
    for (const [i, { move }] of known.entries()) moves[start + i] = move
    completed += known.length
  }
  let failure: unknown
  const searchWith = (
    engine: UciEngine,
    index: number,
    newGame: boolean
  ): ((request: SearchRequest) => Promise<SearchResult>) => {
    const known = firstSearches.get(index)
    return async (request) => {
      const key = [request.fen, request.depth, request.multiPV, request.searchMoves].join()
      let result = known?.get(key)
      if (!result) {
        result = await engine.search(request, profile, () => {}, { newGame })
        newGame = false
        known?.set(key, result)
      }
      if (result.cutOff) cutOff.add(index)
      check()
      return result
    }
  }
  /** Only whole stretches: the engine's own memory carries over from each move to the next. */
  const remember = ({ start, end }: Stretch): void => {
    for (let index = start; index < end; index++) if (cutOff.has(index)) return
    for (let index = start; index < end; index++)
      memory?.keep(start, index, {
        move: moves[index],
        searches: index === start ? firstSearches.get(start) : undefined
      })
  }
  const reviewWith = async (engine: UciEngine): Promise<void> => {
    const cursor = new ReviewCursor(game, nodes)
    for (let stretch = waiting.shift(); stretch; stretch = waiting.shift()) {
      const { start, end } = stretch
      let previous = start ? ordinaryMove : undefined
      firstSearches.set(start, new Map())
      try {
        for (let index = start; index < end; index++) {
          check()
          const search = searchWith(engine, index, index === start)
          const move = await reviewMove(context, index, cursor, previous, search)
          if (!moves[index]) completed++
          previous = moves[index] = move
          graded(move, completed)
        }
        remember(stretch)
      } catch (error) {
        check()
        if (!engine.isClosed()) throw error
        failure = error
        waiting.unshift(stretch)
        return
      }
    }
  }
  const running = (): UciEngine | undefined => engines.find((engine) => !engine.isClosed())
  await Promise.all(engines.map(reviewWith))
  while (waiting.length) {
    const engine = running()
    if (!engine) throw failure
    await reviewWith(engine)
  }
  // Every stretch assumed that an ordinary move came before it. Grade its first moves again where
  // that was wrong, so the parts make the same review as the game in one piece.
  const cursor = new ReviewCursor(game, nodes)
  for (const { start, end } of stretches.slice(1)) {
    let assumed = ordinaryMove
    for (let index = start; index < end; index++) {
      const previous = previousMoveContext(moves[index - 1])
      if (previousMoveContext(assumed) === previous) break
      assumed = moves[index]
      const known = memory?.recall(start, index, previous)
      if (known) {
        moves[index] = known.move
        continue
      }
      const engine = running()
      if (!engine) throw failure ?? new Error('The engine stopped during the review.')
      const search = searchWith(engine, index, true)
      moves[index] = await reviewMove(context, index, cursor, moves[index - 1], search)
      if (!cutOff.has(index)) memory?.keep(start, index, { move: moves[index] }, previous)
    }
  }
  return moves
}
