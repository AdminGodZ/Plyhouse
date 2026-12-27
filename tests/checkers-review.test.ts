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
  checkersBookMoves,
  checkersExpectedPoints,
  checkersResultLine,
  classifyCheckersMove,
  isCheckersSacrifice,
  isForcedCheckersPosition,
  othersLimit,
  piecesGivenAway
} from '../src/shared/checkers-review'
import { GAMES } from '../src/shared/games'
import { mainline } from '../src/shared/game'
import { START_FEN, applyMove, startPosition, toFen } from '../src/shared/games/checkers'
import { importCheckers, playCheckersMove } from '../src/shared/games/checkers-document'
import { reviewCheckersMoves } from '../src/main/checkers-review'
import { EngineManager, defaultRegicidePath } from '../src/main/engines'
import { RegicideEngine } from '../src/main/regicide'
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

test('proven wins: letting one slip is a Miss, a slower one is Excellent', () => {
  // Black (to move) wins in 5 by search; the played move leaves a level game.
  const thrown = classifyCheckersMove(
    { id: 'n', uci: '9-13' },
    START_FEN,
    mate(-5, ['11-15']),
    line(0)
  )
  assert.equal(thrown.classification, 'miss')
  assert.ok(thrown.expectedPointsLoss > 0.49)
  // Losing the game instead is worse than missing something.
  assert.equal(
    classifyCheckersMove({ id: 'n', uci: '9-13' }, START_FEN, mate(-5, ['11-15']), mate(4))
      .classification,
    'blunder'
  )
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

test('Brilliant: a man given away for more, or for good, and never in an exchange', () => {
  // One man for two at once.
  const shot = 'W:W13,21,22,23,25,27,30,31,32:B1,2,3,4,5,10,14,15,20'
  const shotLine = ['23-18', '14x23', '27x18x11', '3-7', '22-18']
  assert.equal(isCheckersSacrifice(shot, shotLine), true)
  // A man for a free way to the crown.
  const run = 'B:W9,10,13,14,26,32:B1,2,5,20,24,28'
  const runLine = ['24-27', '32x23', '20-24', '23-18', '24-27', '26-23', '27-31']
  assert.equal(isCheckersSacrifice(run, runLine), true)
  for (const [why, fen, line] of [
    ['taken back at once', 'B:W18,27,28:B5,9,10', ['9-14', '18x9', '5x14']],
    [
      'taken back a move later',
      'W:W17,22,23,24,25,26,27,28,30,32:B1,2,3,4,8,10,12,13,15,16',
      ['17-14', '10x17', '25-21', '3-7', '21x14', '16-19', '23x16', '12x19']
    ],
    [
      'attacked anyway',
      'W:W11,13,21,22,25,30,31,32:B1,2,4,5,7,10,20',
      ['22-18', '7x16', '21-17', '4-8', '30-26', '16-19']
    ],
    ['nothing taken', START_FEN, ['11-15', '23-19', '8-11']]
  ] as const)
    assert.equal(isCheckersSacrifice(fen, [...line]), false, why)

  const grade = (cp: number, second?: number, played = 0): string =>
    classifyCheckersMove(
      { id: 'n', uci: '23-18' },
      shot,
      line(cp, shotLine),
      line(cp - played, shotLine.slice(1)),
      second === undefined ? {} : { second: line(second) }
    ).classification
  assert.equal(grade(60), 'brilliant')
  // Giving a man away is no feat when everything wins, or when the game is lost anyway.
  assert.equal(grade(500, 400), 'best')
  assert.equal(grade(500, 40), 'brilliant')
  assert.equal(grade(-100), 'best')
  assert.deepEqual(othersLimit('23-18', shot, line(500, shotLine), line(500, shotLine.slice(1))), {
    limit: 0.9,
    obvious: true
  })
})

test('Great: the only good move, unless the others are good enough or it is the only legal one', () => {
  const grade = (best: number, second: number | undefined, after = best): string =>
    classifyCheckersMove(
      { id: 'n', uci: '11-15' },
      START_FEN,
      line(-best, ['11-15']),
      line(-after),
      second === undefined ? {} : { second: line(-second) }
    ).classification
  assert.equal(grade(0, -100), 'great')
  assert.equal(grade(200, -5), 'great')
  assert.equal(grade(0, -30), 'best')
  assert.equal(grade(200, 60), 'best', 'The second move is better than even.')
  assert.equal(grade(-120, -400), 'best', 'The game is lost either way.')
  assert.equal(grade(0, -300, -200), 'best', 'It does not hold after all.')
  assert.equal(grade(0, undefined), 'best', 'The others were not looked at, or it was obvious.')
  assert.equal(othersLimit('9-13', START_FEN, line(0, ['11-15']), line(50)), null)
  assert.equal(othersLimit('18x9x2x11x18', forcedFen, line(0), line(0)), null)
})

test('Miss: a man or a won game passed up, but giving something away stays a Blunder', () => {
  // White wins two men for one with 23-18.
  const fen = 'W:W13,21,22,23,25,27,30,31,32:B1,2,3,4,5,10,14,15,20'
  const best = ['23-18', '14x23', '27x18x11', '3-7', '22-18']
  const grade = (before: EngineLine, after: EngineLine, loss?: number): string =>
    classifyCheckersMove({ id: 'n', uci: '32-28' }, fen, before, after, {
      previous:
        loss === undefined ? undefined : { classification: 'mistake', expectedPointsLoss: loss }
    }).classification
  assert.equal(grade(line(110, best), line(10)), 'miss')
  assert.equal(grade(line(110, best), line(95)), 'good', 'It hardly mattered.')
  // Without a man to win, letting the opponent's mistake go is a Miss, and a Mistake otherwise.
  assert.equal(grade(line(140, ['22-18']), line(80)), 'mistake')
  assert.equal(grade(line(140, ['22-18']), line(80), 0.2), 'miss')
  assert.equal(grade(line(140, ['22-18']), line(80), 0.05), 'mistake')
  // 23-19 just loses a man.
  assert.equal(
    classifyCheckersMove({ id: 'n', uci: '23-19' }, fen, line(110, best), line(-90, ['15x24']))
      .classification,
    'blunder'
  )
})

test('giving pieces away is a Mistake even when the game is lost anyway', () => {
  // White is three pieces down. Every move loses, but 17-14 gives two men away at once.
  const fen = 'W:W17,20,22,25,28,32:BK26,3,5,6,7,12,15,19,23'
  const depth = { depth: 18 }
  const grade = (uci: string, before: EngineLine, after: EngineLine, from = fen): MoveReview =>
    classifyCheckersMove({ id: 'n', uci }, from, before, after)
  const best = line(-738, ['20-16', '26-30', '17-14', '30x21'], depth)
  const jump = ['26x17x10', '25-22', '7-11']
  const given = grade('17-14', best, mate(-7, jump, depth))
  assert.equal(given.classification, 'mistake')
  assert.equal(given.expectedPointsLoss, 0.1)
  assert.equal(piecesGivenAway(fen, ['17-14', ...jump], best.pv), 2)
  // Neither a shorter search nor one that sees the whole loss changes that.
  const short = { depth: 14 }
  assert.equal(
    grade('17-14', line(-736, best.pv, short), mate(-7, jump, short)).classification,
    'mistake'
  )
  assert.equal(
    grade('17-14', mate(-9, best.pv, depth), mate(-7, jump, depth)).classification,
    'mistake'
  )
  // This keeps everything. That it loses in 9 was too far away to see before the move.
  const quiet = mate(-9, ['7-11', '20-16', '11x20'], depth)
  assert.equal(piecesGivenAway(fen, ['25-21', ...quiet.pv], best.pv), 0)
  assert.equal(grade('25-21', best, quiet).classification, 'excellent')
  // Losing in 5 was near enough to see.
  assert.equal(grade('25-21', best, mate(-5, quiet.pv, depth)).classification, 'mistake')

  // A man's worth of score is a Mistake for the side that is behind, not for the one ahead.
  assert.equal(grade('9-13', line(500, ['11-15']), line(620), START_FEN).classification, 'mistake')
  assert.equal(
    grade('9-13', line(500, ['11-15']), line(560), START_FEN).classification,
    'excellent'
  )
  assert.equal(
    grade('9-13', line(-900, ['11-15']), line(-780), START_FEN).classification,
    'excellent'
  )
})

test('Book: a known opening move costs nothing, whatever a short search thinks of it', () => {
  const move = classifyCheckersMove(
    { id: 'n', uci: '9-13' },
    START_FEN,
    line(-13, ['11-15']),
    line(45),
    { book: true }
  )
  assert.deepEqual(
    [move.classification, move.expectedPointsLoss, move.accuracy, move.after.cp],
    ['book', 0, 100, 45]
  )
  assert.equal(
    classifyCheckersMove({ id: 'n', uci: '18x9x2x11x18' }, forcedFen, line(0), line(0), {
      book: true
    }).classification,
    'forced'
  )
})

test('the opening lasts as long as the book knows it and finds nothing wrong', () => {
  const none = undefined
  // The three drawn moves count together. The book knows the positions after them.
  assert.equal(checkersBookMoves([none, none, line(8), line(8), line(-3), none, line(0)]), 5)
  assert.equal(checkersBookMoves([none, none]), 0)
  assert.equal(checkersBookMoves([none, none, none, line(0)]), 0)
  assert.equal(checkersBookMoves([]), 0)
  // A drawn opening that is all but lost, and a bad move that the book knows the answer to.
  assert.equal(checkersBookMoves([none, none, line(80), line(80)]), 0)
  assert.equal(checkersBookMoves([none, none, line(0), line(30), line(30)]), 3)
})

const realBinary = defaultRegicidePath()

test(
  'the real Regicide build finds Brilliant, Great and Book moves, the same with any number of engines',
  { skip: !existsSync(realBinary), timeout: 60000 },
  async () => {
    // White gives a man with 17-14 and another with 26-23 for a jump over three.
    const moves =
      '9-13 21-17 5-9 23-18 11-15 18x11 8x15 25-21 4-8 27-23 15-19 23x16 12x19 24x15 10x19 29-25 ' +
      '7-11 17-14 9x18 22x15 11x18 32-27 3-7 26-23 19x26 30x23x14 8-11 25-22 6-10 22-18'
    let game = GAMES.checkers.createGame()
    for (const move of moves.split(' ')) game = GAMES.checkers.play(game, move)
    const nodes = mainline(game)
    const profile = {
      id: 'regicide',
      name: 'Regicide',
      bundled: true,
      options: { Threads: 1, Hash: 64 }
    }
    const review = async (count: number): Promise<MoveReview[]> => {
      const engines = Array.from({ length: count }, () => new RegicideEngine(realBinary))
      try {
        const graded: string[] = []
        const report = await reviewCheckersMoves(
          game,
          nodes,
          14,
          profile,
          engines,
          () => {},
          (move, completed) => {
            graded.push(move.nodeId)
            assert.equal(completed, graded.length)
          }
        )
        assert.deepEqual(
          graded,
          nodes.map((node) => node.id)
        )
        return report
      } finally {
        for (const engine of engines) engine.dispose()
      }
    }
    const [alone, shared] = await Promise.all([review(1), review(4)])
    // Only the speed of the searches may differ.
    const still = (moves: MoveReview[]): unknown =>
      JSON.parse(JSON.stringify(moves, (key, value) => (key === 'nps' ? undefined : value)))
    assert.deepEqual(still(shared), still(alone))
    const graded = (label: string): number[] =>
      alone.flatMap((move, index) => (move.classification === label ? [index + 1] : []))
    // 18x11 was the only legal move.
    assert.deepEqual(graded('book'), [1, 2, 3, 4, 5, 7])
    assert.ok(graded('brilliant').includes(24), JSON.stringify(graded('brilliant')))
    assert.ok(graded('great').length > 0)
  }
)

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
      resolve('node_modules/stockfish/bin/stockfish-19.js'),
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
