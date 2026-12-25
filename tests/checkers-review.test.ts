import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  CHECKERS_LABELS,
  CHECKERS_REVIEW_MODEL_VERSION,
  CHECKERS_SCORE_SCALE,
  checkersAverageAccuracy,
  checkersExpectedPoints,
  checkersResultLine,
  classifyCheckersMove,
  isForcedCheckersPosition
} from '../src/shared/checkers-review'
import { GAMES } from '../src/shared/games'
import { mainline } from '../src/shared/game'
import { START_FEN, applyMove, startPosition, toFen } from '../src/shared/games/checkers'
import { importCheckers, playCheckersMove } from '../src/shared/games/checkers-document'
import { EngineManager, defaultRegicidePath } from '../src/main/engines'
import { Storage } from '../src/main/storage'
import type { EngineLine, GameDocument, MoveReview } from '../src/shared/types'

/** A White-perspective line, as the Regicide driver reports it. */
const line = (cp: number, pv: string[] = [], extra: Partial<EngineLine> = {}): EngineLine => ({
  multipv: 1,
  depth: 14,
  cp,
  mate: null,
  pv,
  nodes: 100,
  nps: 1000,
  ...extra
})
const mate = (mate: number, pv: string[] = [], extra: Partial<EngineLine> = {}): EngineLine =>
  line(Math.sign(mate) * (100000 - Math.abs(mate)), pv, { mate, ...extra })

// Black moves first in checkers; after 11-15 it is White's move.
const afterFirstMove = toFen(applyMove(startPosition(), '11-15'))
// Black's king has one legal move: it captures all four white men round a circuit.
const forcedFen = 'B:W6,7,14,15:BK18'

test('expected score follows the logistic curve fitted to Regicide self-play', () => {
  assert.equal(CHECKERS_SCORE_SCALE, 110)
  assert.equal(checkersExpectedPoints(0), 0.5)
  for (const cm of [10, 50, 100, 300])
    assert.ok(Math.abs(checkersExpectedPoints(cm) + checkersExpectedPoints(-cm) - 1) < 1e-12)
  // One man up is worth about 71% of the points; two men about 86%.
  assert.ok(Math.abs(checkersExpectedPoints(100) - 0.7128) < 0.001)
  assert.ok(Math.abs(checkersExpectedPoints(200) - 0.8604) < 0.001)
  // Proven wins and losses saturate.
  assert.equal(checkersExpectedPoints(99990), 1)
  assert.equal(checkersExpectedPoints(-99990), 0)
  assert.ok(checkersExpectedPoints(30) > checkersExpectedPoints(20))
})

test('labels follow the expected-score bands on the centi-man scale', () => {
  // Black to move from the start, with a level score: the loss in centi-men decides the label.
  const graded = (lost: number): string =>
    classifyCheckersMove({ id: 'n', uci: '9-13' }, START_FEN, line(0, ['11-15']), line(lost))
      .classification
  // White's score is the negative of Black's: a positive White score is Black's loss.
  assert.equal(graded(5), 'excellent')
  assert.equal(graded(15), 'good')
  assert.equal(graded(30), 'inaccuracy')
  assert.equal(graded(50), 'mistake') // half a man
  assert.equal(graded(100), 'blunder') // a man
  assert.equal(graded(-20), 'best') // the deeper look finds the move at least as good
  // The boundaries in centi-men from a level position, as documented.
  const limit = (loss: number): number => CHECKERS_SCORE_SCALE * Math.log(1 / (0.5 - loss) - 1)
  assert.deepEqual(
    [0.02, 0.05, 0.1, 0.2].map((loss) => Math.round(limit(loss))),
    [9, 22, 45, 93]
  )
})

test('a move is graded from the mover’s side for either colour', () => {
  // White to move after 11-15; in this made-up search 22-18 leaves White a man down.
  const white = classifyCheckersMove(
    { id: 'w', uci: '22-18' },
    afterFirstMove,
    line(10, ['23-19']),
    line(-110)
  )
  assert.equal(white.classification, 'blunder')
  assert.equal(white.bestMove, '23-19')
  assert.ok(white.expectedPointsLoss > 0.2)
  assert.ok(white.accuracy < 30)
  // The same scores are a gain for Black.
  const black = classifyCheckersMove(
    { id: 'b', uci: '9-13' },
    START_FEN,
    line(10, ['11-15']),
    line(-110)
  )
  assert.equal(black.classification, 'best')
  assert.equal(black.expectedPointsLoss, 0)
  assert.equal(black.accuracy, 100)
})

test('the engine’s own move is Best even when the deeper child search scores it lower', () => {
  const review = classifyCheckersMove(
    { id: 'n', uci: '11-15' },
    START_FEN,
    line(-20, ['11-15', '23-19']),
    line(60)
  )
  assert.equal(review.classification, 'best')
  assert.equal(review.expectedPointsLoss, 0)
  assert.equal(review.accuracy, 100)
})

test('a sole legal move is Forced with no loss despite inconsistent scores', () => {
  assert.equal(isForcedCheckersPosition(forcedFen), true)
  assert.equal(isForcedCheckersPosition(START_FEN), false)
  const review = classifyCheckersMove(
    { id: 'n', uci: '18x9x2x11x18' },
    forcedFen,
    line(-50, ['18x9x2x11x18']),
    line(400)
  )
  assert.equal(review.classification, 'forced')
  assert.equal(review.expectedPointsLoss, 0)
  assert.equal(review.accuracy, 100)
  assert.ok(CHECKERS_LABELS.includes('forced'))
})

test('proven wins: throwing one away is a Blunder, a slower one is Excellent', () => {
  // Black (to move) wins in 5 by search; the played move leaves a level game.
  const thrown = classifyCheckersMove(
    { id: 'n', uci: '9-13' },
    START_FEN,
    mate(-5, ['11-15']),
    line(0)
  )
  assert.equal(thrown.classification, 'blunder')
  assert.ok(thrown.expectedPointsLoss > 0.49)
  // Kept on track: after Black's move, a win in 4 for Black.
  assert.equal(
    classifyCheckersMove({ id: 'n', uci: '9-13' }, START_FEN, mate(-5, ['11-15']), mate(-4))
      .classification,
    'best'
  )
  // Kept, but slower: still a win in 5 after Black's move.
  const slower = classifyCheckersMove(
    { id: 'n', uci: '9-13' },
    START_FEN,
    mate(-5, ['11-15']),
    mate(-5)
  )
  assert.equal(slower.classification, 'excellent')
  assert.equal(slower.expectedPointsLoss, 0)
  // A database distance counts moves to the next conversion, so it is not compared.
  assert.equal(
    classifyCheckersMove(
      { id: 'n', uci: '9-13' },
      START_FEN,
      mate(-5, ['11-15'], { proof: 'database' }),
      mate(-9, [], { proof: 'database' })
    ).classification,
    'best'
  )
  // Losing: holding out longer is Best, losing faster is not.
  assert.equal(
    classifyCheckersMove({ id: 'n', uci: '9-13' }, START_FEN, mate(6, ['11-15']), mate(5))
      .classification,
    'excellent'
  )
  assert.equal(
    classifyCheckersMove({ id: 'n', uci: '9-13' }, START_FEN, mate(6, ['11-15']), mate(7))
      .classification,
    'best'
  )
})

test('accuracy is per side, leaves out forced moves and uses the chess power mean', () => {
  let game = GAMES.checkers.createGame()
  for (const move of ['11-15', '23-19', '8-11']) game = GAMES.checkers.play(game, move)
  const [first, second, third] = mainline(game)
  const review = (nodeId: string, accuracy: number, classification = 'good'): MoveReview => ({
    nodeId,
    classification: classification as MoveReview['classification'],
    before: line(0),
    after: line(0),
    bestMove: '',
    expectedPointsLoss: 0,
    accuracy
  })
  const moves = [review(first.id, 100), review(second.id, 64), review(third.id, 36)]
  // Black made the first and third moves: (sqrt(100) + sqrt(36)) / 2 = 8, squared.
  assert.equal(checkersAverageAccuracy(moves, game, 'b'), 64)
  assert.equal(checkersAverageAccuracy(moves, game, 'w'), 64)
  moves[2] = review(third.id, 100, 'forced')
  assert.equal(checkersAverageAccuracy(moves, game, 'b'), 100)
  assert.equal(checkersAverageAccuracy([moves[2]], game, 'b'), null)
})

test('a finished game is scored from its result', () => {
  assert.deepEqual(
    [checkersResultLine(1, 8), checkersResultLine(0, 8), checkersResultLine(0.5, 8)].map(
      (result) => [result.cp, result.mate, result.pv.length]
    ),
    [
      [100000, 0, 0],
      [-100000, 0, 0],
      [0, null, 0]
    ]
  )
})

test('a checkers review is kept by the study until its mainline changes', async () => {
  let game = GAMES.checkers.createGame()
  for (const move of ['11-15', '23-19']) game = GAMES.checkers.play(game, move)
  const report = {
    version: CHECKERS_REVIEW_MODEL_VERSION,
    game: 'checkers' as const,
    engineId: 'regicide',
    engineName: 'Regicide',
    depth: 8,
    rating: 1500,
    completedAt: new Date().toISOString(),
    moves: mainline(game).map((node) =>
      classifyCheckersMove(node, game.nodes[node.parentId!].fen, line(0, [node.uci]), line(0))
    ),
    whiteAccuracy: 100,
    blackAccuracy: 100
  }
  const reviewed: GameDocument = { ...game, review: report }
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-checkers-review-'))
  try {
    const storage = new Storage(directory)
    await storage.initialize()
    await storage.saveGame(reviewed)
    const loaded = await storage.loadGame(reviewed.id)
    assert.deepEqual(loaded.review, report)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
  // A variation keeps the review; extending the mainline drops it.
  const root = { ...reviewed, currentId: mainline(reviewed)[0].id }
  assert.deepEqual(playCheckersMove(root, '22-18').review, report)
  assert.equal(playCheckersMove(reviewed, '8-11').review, undefined)
})

const realBinary = defaultRegicidePath()

test(
  'the real Regicide build reviews a checkers game: labels, a blunder, forced moves and the result',
  {
    skip: existsSync(realBinary)
      ? false
      : `no Regicide build at ${realBinary}; run "npm run build:regicide"`,
    timeout: 60000
  },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plyhouse-checkers-review-real-'))
    const storage = new Storage(directory)
    await storage.initialize()
    const manager = new EngineManager(
      storage,
      resolve('node_modules/stockfish/bin/stockfish-19-single.js'),
      undefined,
      realBinary
    )
    try {
      // 3… 12-16 gives a man away for nothing; White's 19x12 is then the only legal move.
      const game = importCheckers('[GameType "21"]\n1. 11-15 23-19 2. 12-16 19x12 3. 8-11 *')
      const nodes = mainline(game)
      const progress: number[] = []
      const report = await manager.review(
        { id: 'real-checkers-review', game, engineId: 'regicide', depth: 14, rating: 1500 },
        (update) => {
          assert.equal(update.total, nodes.length)
          progress.push(update.completed)
        }
      )
      assert.deepEqual(progress, [0, 1, 2, 3, 4, 5])
      assert.equal(report.game, 'checkers')
      assert.equal(report.version, CHECKERS_REVIEW_MODEL_VERSION)
      assert.equal(report.engineName, 'Regicide')
      assert.equal(report.depth, 14)
      assert.deepEqual(
        report.moves.map((move) => move.nodeId),
        nodes.map((node) => node.id)
      )
      for (const move of report.moves) {
        assert.ok(CHECKERS_LABELS.includes(move.classification), move.classification)
        assert.equal(move.before.depth, 14)
        assert.ok(move.after.depth >= 1)
      }
      const labels = report.moves.map((move) => move.classification)
      const summary = JSON.stringify(
        report.moves.map((move) => [move.classification, move.before.cp, move.after.cp])
      )
      assert.ok(['best', 'excellent', 'good'].includes(labels[1]), summary)
      assert.equal(labels[2], 'blunder', summary)
      assert.ok(report.moves[2].after.cp > 100, 'White is at least a man up after 12-16')
      assert.equal(labels[3], 'forced')
      // The search after a move is the search before the next one.
      for (let i = 1; i < report.moves.length; i++)
        assert.deepEqual(report.moves[i].before, report.moves[i - 1].after)
      assert.ok(report.blackAccuracy !== null && report.blackAccuracy < 80)
      assert.ok(report.whiteAccuracy !== null && report.whiteAccuracy > report.blackAccuracy)

      // A game that ends: Black's king takes every white man, the only legal move.
      const ending = GAMES.checkers.play(GAMES.checkers.createGame(forcedFen), '18x9x2x11x18')
      const ended = await manager.review(
        { id: 'real-checkers-ending', game: ending, engineId: 'regicide', depth: 6, rating: 1500 },
        () => {}
      )
      assert.equal(ended.moves[0].classification, 'forced')
      assert.deepEqual([ended.moves[0].after.cp, ended.moves[0].after.mate], [-100000, 0])
      assert.equal(ended.blackAccuracy, null)
    } finally {
      manager.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  }
)
