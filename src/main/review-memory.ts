import { createHash } from 'node:crypto'
import { deserialize, serialize } from 'node:v8'
import { ANALYSIS_MODEL_VERSION } from '../shared/analysis'
import type { MoveReviewContext, Stretch } from './chess-review'
import type { MoveReview, SearchResult } from '../shared/types'

/** Room for the last 50 games or so. What was not used for longest goes first. */
const MAX_BYTES = 12 * 1048576
const MAX_MOVES = 5000
/** Roughly what a move takes besides its grade: its name, its place, and what is lost in between. */
const ENTRY_BYTES = 1024

/** A grade, and for the first move of a stretch its searches, in case it is graded once more. */
export interface RememberedMove {
  move: MoveReview
  searches?: Map<string, SearchResult>
}

/**
 * The moves graded since Plyhouse started, so that no engine has to grade them again. They are kept
 * as bytes: smaller, and every review gets copies of its own.
 */
export class ReviewMemory {
  private moves = new Map<string, Buffer>()
  private bytes = 0
  constructor(
    private maxMoves = MAX_MOVES,
    private maxBytes = MAX_BYTES
  ) {}
  size(): { moves: number; bytes: number } {
    return { moves: this.moves.size, bytes: this.bytes }
  }
  private forget(name: string): void {
    this.bytes -= this.moves.get(name)!.byteLength + ENTRY_BYTES
    this.moves.delete(name)
  }
  recall(name: string): RememberedMove | undefined {
    const found = this.moves.get(name)
    if (!found) return undefined
    // In use, so others are forgotten first.
    this.moves.delete(name)
    this.moves.set(name, found)
    return deserialize(found) as RememberedMove
  }
  keep(name: string, remembered: RememberedMove): void {
    if (this.moves.has(name)) this.forget(name)
    // Copied, because the first buffer is up to twice as long as what is in it.
    const bytes = Buffer.from(serialize(remembered))
    this.moves.set(name, bytes)
    this.bytes += bytes.byteLength + ENTRY_BYTES
    while (this.moves.size > this.maxMoves || this.bytes > this.maxBytes)
      this.forget(this.moves.keys().next().value!)
  }
}

/**
 * What the memory knows about one review. A grade depends on the engine, the settings, all moves up
 * to its own, and where its stretch starts, because the engine has forgotten everything there. All
 * of that is part of its name.
 */
export class GameMemory {
  /** The stretches that need no engine. */
  readonly known = new Map<Stretch, RememberedMove[]>()
  private names: string[]
  constructor(
    private memory: ReviewMemory,
    /** Whatever tells this engine and its options from any other. */
    engine: unknown[],
    private context: MoveReviewContext,
    stretches: Stretch[]
  ) {
    const { game, nodes, depth, ratings } = context
    const start = game.nodes[game.rootId].fen
    const played = createHash('sha256').update(
      JSON.stringify([ANALYSIS_MODEL_VERSION, engine, depth, ratings.w, ratings.b, start])
    )
    this.names = nodes.map(({ uci, san, fen }) =>
      played
        .update(JSON.stringify([uci, san, fen]))
        .copy()
        .digest('base64')
    )
    for (const stretch of stretches) {
      const moves: RememberedMove[] = []
      for (let index = stretch.start; index < stretch.end; index++) {
        const found = this.recall(stretch.start, index)
        if (!found) break
        moves.push(found)
      }
      if (moves.length === stretch.end - stretch.start) this.known.set(stretch, moves)
    }
  }
  /** `previous` is what a move graded once more took from the move before it. */
  recall(start: number, index: number, previous = ''): RememberedMove | undefined {
    const found = this.memory.recall(`${start} ${this.names[index]} ${previous}`)
    // The same moves can be those of another study.
    if (found) found.move.nodeId = this.context.nodes[index].id
    return found
  }
  keep(start: number, index: number, remembered: RememberedMove, previous = ''): void {
    this.memory.keep(`${start} ${this.names[index]} ${previous}`, remembered)
  }
}
