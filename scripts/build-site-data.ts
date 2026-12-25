/**
 * Writes site/src/data/review.json: the grades and scores the website shows, from Plyhouse's own
 * review.
 * Run it again after the review model or the bundled Stockfish changes.
 *
 * node --import tsx scripts/build-site-data.ts
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Chess } from 'chess.js'
import { EngineManager } from '../src/main/engines'
import { Storage } from '../src/main/storage'
import { addMove, createGame, importPgn, mainline, pvToSan } from '../src/shared/game'
import type { EngineLine, GameDocument, ReviewReport } from '../src/shared/types'

const OPERA = `[White "Paul Morphy"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6
9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7
16. Qb8+ Nxb8 17. Rd8# 1-0`
/** The first screen asks for White's tenth move, after 9...b5. */
const PUZZLE_PLY = 18
const PUZZLE_DEPTH = 14
/** At depth 14 the search before 15...Nxd7 misses the queen sacrifice that mates in two. */
const GAME_DEPTH = 16
const RATING = 1500
const WORKERS = 6

/** Runs `task` with a review engine of its own and a library that is thrown away afterwards. */
async function withReviewer<T>(
  depth: number,
  task: (review: (game: GameDocument) => Promise<ReviewReport>) => Promise<T>
): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-site-'))
  const storage = new Storage(directory)
  await storage.initialize()
  const engines = new EngineManager(
    storage,
    resolve('node_modules/stockfish/bin/stockfish-19-single.js')
  )
  let count = 0
  try {
    return await task((game) =>
      engines.review(
        { id: `site-${++count}`, engineId: 'stockfish', game, depth, rating: RATING },
        () => {}
      )
    )
  } finally {
    engines.dispose()
    await rm(directory, { recursive: true, force: true })
  }
}

/** Centipawns from White's side, or a mate as `#3` / `#-3`. */
const score = (line: EngineLine): number | string =>
  line.mate === null ? line.cp : `#${line.mate}`

async function main(): Promise<void> {
  const opera = importPgn(OPERA)
  const nodes = mainline(opera)
  const puzzle = nodes[PUZZLE_PLY - 1].fen
  const queue = new Chess(puzzle).moves({ verbose: true })
  const moves: object[] = []

  const [report] = await Promise.all([
    withReviewer(GAME_DEPTH, (review) => review(opera)),
    ...Array.from({ length: WORKERS }, () =>
      withReviewer(PUZZLE_DEPTH, async (review) => {
        for (let move = queue.shift(); move; move = queue.shift()) {
          const game = addMove(createGame(puzzle), move.from, move.to)
          const [graded] = (await review(game)).moves
          moves.push({
            san: move.san,
            uci: move.lan,
            grade: graded.classification,
            before: score(graded.before),
            after: score(graded.after),
            reply: pvToSan(move.after, graded.after.pv.slice(0, 1))[0] ?? null,
            replyUci: graded.after.pv[0] ?? null
          })
        }
      })
    )
  ])

  const data = {
    engine: `${report.engineName}, depth ${report.depth}`,
    puzzle: { fen: puzzle, moves },
    game: {
      start: opera.nodes[opera.rootId].fen,
      white: { name: 'Paul Morphy', accuracy: report.whiteAccuracy },
      black: { name: 'Duke Karl and Count Isouard', accuracy: report.blackAccuracy },
      moves: nodes.map((node, index) => {
        const graded = report.moves[index]
        const before = opera.nodes[node.parentId!].fen
        return {
          san: node.san,
          uci: node.uci,
          fen: node.fen,
          grade: graded.classification,
          score: score(graded.after),
          best: pvToSan(before, [graded.bestMove])[0] ?? null
        }
      })
    }
  }
  await writeFile('site/src/data/review.json', `${JSON.stringify(data, null, 2)}\n`)
}
void main()
