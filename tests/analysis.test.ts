import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Chess } from 'chess.js'
import {
  expectedPoints,
  standardClassification,
  classifyMove,
  moveAccuracy,
  isBookMove,
  isSoundSacrifice,
  averageAccuracy
} from '../src/shared/analysis'
import { addMove, createGame, importPgn, mainline } from '../src/shared/game'
import { parseInfo, parseOption } from '../src/main/uci'
import {
  staticExchange,
  lineMaterialChange,
  lineMaterialDeficit,
  sacrificedMaterial,
  tacticalMaterialChange
} from '../src/shared/tactics'
import type { EngineLine } from '../src/shared/types'
const line = (cp: number, pv: string[]): EngineLine => ({
  cp,
  pv,
  mate: null,
  depth: 14,
  multipv: 1,
  nodes: 100,
  nps: 1000
})

test('classification bands follow the published expected-points boundaries', () => {
  const cases = [
    [0, 'excellent'],
    [0.019, 'excellent'],
    [0.02, 'good'],
    [0.049, 'good'],
    [0.05, 'inaccuracy'],
    [0.099, 'inaccuracy'],
    [0.1, 'mistake'],
    [0.199, 'mistake'],
    [0.2, 'blunder'],
    [1, 'blunder']
  ] as const
  for (const [loss, label] of cases) assert.equal(standardClassification(loss, false), label)
  assert.equal(standardClassification(0, true), 'best')
})
test('expected points and accuracy are bounded, symmetric and monotonic', () => {
  assert.equal(expectedPoints(0, 1500), 0.5)
  assert.ok(Math.abs(expectedPoints(300, 1500) + expectedPoints(-300, 1500) - 1) < 1e-9)
  assert.ok(expectedPoints(500, 1500) > expectedPoints(100, 1500))
  assert.equal(moveAccuracy(0), 100)
  assert.ok(moveAccuracy(0.2) < moveAccuracy(0.1))
})
test('book moves require known opening positions, not a move-number shortcut', () => {
  const opening = importPgn('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *')
  for (const node of mainline(opening)) assert.equal(isBookMove(opening, node), true)
  const unusual = importPgn('1. a4 h5 2. Ra3 *')
  unusual.currentId = mainline(unusual).at(-1)!.id
  assert.equal(isBookMove(unusual, unusual.nodes[unusual.currentId]), false)
})
test('book includes positions common in strong games beyond the named lines', () => {
  // Chess.com marked 3. Nc3 as book; no named lichess line reaches it.
  const marshall = importPgn('1. d4 d5 2. c4 Nf6 3. Nc3 *')
  for (const node of mainline(marshall)) assert.equal(isBookMove(marshall, node), true)
  // Continuations strong players do try, but Chess.com did not mark as book.
  const sideline = importPgn('1. d4 d5 2. c4 Nf6 3. Nc3 Bf5 *')
  assert.equal(isBookMove(sideline, mainline(sideline).at(-1)!), false)
  const caroKann = importPgn('1. e4 c6 2. c3 *')
  assert.equal(isBookMove(caroKann, mainline(caroKann).at(-1)!), false)
})
test('dubious known opening moves stay Book until the loss reaches Mistake size', () => {
  const game = importPgn('1. f4 *')
  const node = mainline(game)[0]
  const best = line(30, ['e2e4'])
  // Chess.com marks 1. f4 as book although it loses about 0.06 expected points.
  assert.equal(classifyMove(game, node, best, line(-30, []), [best], 1500).classification, 'book')
  assert.notEqual(
    classifyMove(game, node, best, line(-120, []), [best], 1500).classification,
    'book'
  )
})
test('black evaluations and WDL are normalized to white perspective', () => {
  const fen = mainline(importPgn('1. e4 *'))[0].fen
  const info = parseInfo(
    'info depth 16 multipv 2 score cp 80 nodes 123 nps 456 wdl 600 300 100 pv e7e5 g1f3',
    fen
  )!
  assert.equal(info.cp, -80)
  assert.deepEqual(info.wdl, [100, 300, 600])
  assert.equal(info.multipv, 2)
  assert.equal(parseInfo('info depth 8 score cp 100 lowerbound pv e7e5', fen), null)
})
test('mate evaluations preserve winner and distance', () => {
  const root = createGame().nodes
  const fen = Object.values(root)[0].fen
  const info = parseInfo('info depth 10 score mate -3 pv e2e4', fen)!
  assert.equal(info.mate, -3)
  assert.ok(info.cp < -99000)
})
test('UCI option parser retains typed ranges and combo alternatives', () => {
  assert.deepEqual(parseOption('option name MultiPV type spin default 1 min 1 max 256'), {
    name: 'MultiPV',
    type: 'spin',
    default: '1',
    min: 1,
    max: 256,
    values: []
  })
  assert.deepEqual(
    parseOption('option name Style type combo default Normal var Solid var Normal var Risky')
      ?.values,
    ['Solid', 'Normal', 'Risky']
  )
})
test('a mere best move is not Brilliant', () => {
  const game = addMove(createGame('7k/8/8/8/8/8/8/R6K w - - 0 1'), 'Ra2')
  const node = game.nodes[game.currentId]
  const before = line(0, ['a1a2'])
  assert.equal(classifyMove(game, node, before, before, [before], 1500).classification, 'best')
  assert.equal(isSoundSacrifice(game.nodes[game.rootId].fen, node.fen, node.uci), false)
})
test('a sole legal move is Best with full accuracy despite inconsistent search scores', () => {
  for (const [fen, uci, sign] of [
    ['7k/8/6KR/8/8/8/8/8 b - - 0 1', 'h8g8', -1],
    ['8/8/8/8/8/6kr/8/7K w - - 0 1', 'h1g1', 1]
  ] as const) {
    assert.equal(new Chess(fen).moves().length, 1)
    const game = addMove(createGame(fen), uci.slice(0, 2), uci.slice(2, 4))
    const node = game.nodes[game.currentId]
    const before = { ...line(sign * 99997, [uci]), mate: sign * 3 }
    for (const afterScore of [-500, 500]) {
      const after = line(sign * afterScore, [])
      const review = classifyMove(game, node, before, after, [before], 1500)
      assert.equal(review.classification, 'best')
      assert.equal(review.expectedPointsLoss, 0)
      assert.equal(review.accuracy, 100)
    }
  }
})
test('ordinary queen exchange is not a brilliant sacrifice', () => {
  const game = importPgn(
    '1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 h6 7. Bxf6 Bxf6 *'
  )
  const node = mainline(game).at(-1)!
  assert.equal(isSoundSacrifice(game.nodes[node.parentId!].fen, node.fen, node.uci), false)
})
test('a sound non-pawn sacrifice can receive Brilliant but a losing sacrifice cannot', () => {
  const game = importPgn('1. e4 e5 2. Bc4 Nc6 3. Bxf7+ *')
  const node = mainline(game).at(-1)!
  const before = line(0, [node.uci])
  assert.equal(
    classifyMove(game, node, before, line(0, ['e8f7', 'd1f3']), [before], 1500).classification,
    'brilliant'
  )
  const otherBest = line(0, ['c4b3'])
  assert.equal(
    classifyMove(
      game,
      node,
      otherBest,
      line(-700, ['e8f7', 'd1f3', 'f7e8', 'f3h5', 'g7g6', 'h5e5', 'e8f7', 'e5d4']),
      [otherBest],
      1500
    ).classification,
    'blunder'
  )
})
test('Great requires the best move and a meaningful gap to the next candidate', () => {
  const game = addMove(createGame('7k/8/8/8/8/8/8/R6K w - - 0 1'), 'Ra2')
  const node = game.nodes[game.currentId]
  const before = line(0, [node.uci])
  assert.equal(
    classifyMove(game, node, before, before, [before, line(-250, ['d2d4'])], 1500).classification,
    'great'
  )
})
test('taking back is not Great, even when it is the only good move', () => {
  const grade = (fen: string, move: string, answer: string): string => {
    const game = addMove(addMove(createGame(fen), move), answer)
    const node = game.nodes[game.currentId]
    const best = line(0, [node.uci])
    const lines = [best, line(-300, ['e1f1'])]
    return classifyMove(game, node, best, best, lines, 1500).classification
  }
  assert.equal(grade('4k3/8/8/8/3p4/4N3/3Q4/4K3 b - - 0 1', 'dxe3', 'Qxe3+'), 'best')
  // Taking a piece that only moved there is something to find.
  assert.equal(grade('4k3/8/8/3p4/8/4N3/3Q4/4K3 b - - 0 1', 'd4', 'Qxd4'), 'great')
})
test('legal static exchange ignores pinned captures', () => {
  assert.equal(staticExchange('4k3/Q3r3/8/8/8/8/8/4R1K1 b - - 0 1', 'a7'), 0)
  assert.equal(staticExchange('4k3/Q3r3/8/8/8/8/8/6K1 b - - 0 1', 'a7'), 900)
})
test('large positional declines need settled material or mate evidence to become Blunder', () => {
  const game = addMove(createGame('8/6k1/8/6P1/8/8/4K3/8 w - - 0 1'), 'Kd3')
  const node = game.nodes[game.currentId]
  assert.equal(
    classifyMove(game, node, line(0, ['e2f3']), line(-400, []), [], 1500).classification,
    'mistake'
  )
})
test('losing a pawn more or walking into a mate is a Mistake even in a lost game', () => {
  const game = addMove(createGame('8/6k1/8/6P1/8/8/4K3/8 w - - 0 1'), 'Kd3')
  const node = game.nodes[game.currentId]
  const grade = (before: EngineLine, after: EngineLine): string =>
    classifyMove(game, node, before, after, [], 1500).classification
  const mated = (moves: number): EngineLine => ({ ...line(moves - 100000, []), mate: -moves })
  assert.equal(grade(line(-900, ['e2f3']), line(-960, [])), 'excellent')
  assert.equal(grade(line(-900, ['e2f3']), line(-1000, [])), 'mistake')
  assert.equal(grade(line(-900, ['e2f3']), mated(4)), 'mistake')
  // The mate was there before the move, so being mated sooner is no new mistake.
  assert.equal(grade({ ...mated(6), pv: ['e2f3'] }, mated(4)), 'excellent')
  // The side that is still winning may let a pawn go.
  assert.equal(grade(line(1200, ['e2f3']), line(1080, [])), 'excellent')
})
test('a queen loss remains a Blunder when its PV ends on an unrecaptured capture', () => {
  const fen = 'r1b2rk1/pp2bppp/2p2n2/q2Nn3/8/P5P1/1PPBNPBP/R2Q1RK1 b - - 2 12'
  const game = addMove(createGame(fen), 'Nxd5')
  const node = game.nodes[game.currentId]
  const pv = ['d2a5', 'b7b6', 'a5d2', 'f8d8', 'h2h3', 'a7a5', 'e2d4', 'c8a6', 'c2c3', 'a6f1']
  const before = line(20, ['a5d8'])
  const review = classifyMove(game, node, before, line(744, pv), [before], 1445)
  assert.ok(review.expectedPointsLoss > 0.4)
  assert.equal(review.classification, 'blunder')
})
test('a declined piece offer with a discovered queen threat is not Brilliant', () => {
  const fen = 'r1b2rk1/pp2bppp/2p2n2/q3n3/8/P1N3P1/1PPBNPBP/R2Q1RK1 w - - 1 12'
  const game = addMove(createGame(fen), 'Nd5')
  const node = game.nodes[game.currentId]
  const pv = ['a5d8', 'd2a5', 'd8a5', 'd5e7', 'g8h8']
  const before = line(23, [node.uci, ...pv])
  assert.equal(isSoundSacrifice(fen, node.fen, node.uci), true)
  assert.equal(lineMaterialDeficit(fen, before.pv, 'w'), 0)
  assert.equal(
    classifyMove(game, node, before, line(23, pv), [before], 1479).classification,
    'best'
  )
  const accepted = line(744, ['f6d5', 'd2a5', 'b7b6', 'a5d2'])
  assert.equal(
    classifyMove(game, node, before, line(23, pv), [before], 1479, undefined, accepted)
      .classification,
    'best'
  )
})
test('a declined Greek gift is Brilliant when accepting it leaves a sound material deficit', () => {
  const fen = 'r1bq1rk1/pppnbppp/4p3/3pP3/3P4/2NB1N2/PPP2PPP/R1BQ1RK1 w - - 0 1'
  const game = addMove(createGame(fen), 'Bxh7+')
  const node = game.nodes[game.currentId]
  const before = line(0, [node.uci, 'g8h8'])
  const after = line(0, ['g8h8'])
  const accepted = line(0, ['g8h7', 'f3g5', 'h7g8', 'd1h5'])
  assert.equal(classifyMove(game, node, before, after, [before], 1500).classification, 'best')
  const review = classifyMove(game, node, before, after, [before], 1500, undefined, accepted)
  assert.equal(review.classification, 'brilliant')
  assert.equal(review.sacrificeLine, accepted)
  for (const invalidEvidence of [
    { ...accepted, cp: -700 },
    { ...accepted, pv: ['g8h7'] },
    { ...accepted, pv: ['g8h8'] }
  ])
    assert.equal(
      classifyMove(game, node, before, after, [before], 1500, undefined, invalidEvidence)
        .classification,
      'best'
    )
})
test('a declined queen offer can be Brilliant when acceptance permits a proven mate', () => {
  const fen = '6k1/5Npp/4B2Q/8/8/8/8/6KR w - - 0 1'
  const game = addMove(createGame(fen), 'Qg6')
  const node = game.nodes[game.currentId]
  const before = line(0, [node.uci, 'g8f8'])
  const accepted = { ...line(99999, ['h7g6', 'h1h8']), mate: 1 }
  assert.equal(
    classifyMove(game, node, before, line(0, ['g8f8']), [before], 1500, undefined, accepted)
      .classification,
    'brilliant'
  )
})
test('an equal queen exchange is not Brilliant even with an acceptance search', () => {
  const game = addMove(createGame('3qk3/8/8/8/8/8/8/3QK3 w - - 0 1'), 'Qxd8+')
  const node = game.nodes[game.currentId]
  const before = line(0, [node.uci, 'e8d8'])
  const accepted = line(0, ['e8d8'])
  assert.equal(
    classifyMove(game, node, before, accepted, [before], 1500, undefined, accepted).classification,
    'best'
  )
})
test('winning the material back with a check is still a sacrifice, taking the piece back is not', () => {
  // The queen forks king and rook.
  const forkFen = '4k2r/5p2/8/8/2B5/8/8/3Q2K1 w k - 0 1'
  const forked = addMove(createGame(forkFen), 'Bxf7+')
  const bishop = forked.nodes[forked.currentId]
  const fork = ['e8f7', 'd1h5', 'f7g8', 'h5h8', 'g8f7', 'h8h3']
  const before = line(500, [bishop.uci, ...fork])
  assert.equal(sacrificedMaterial(forkFen, before.pv, 'w', 'f7'), 230)
  assert.equal(
    sacrificedMaterial(forkFen, before.pv.slice(0, 3), 'w', 'f7'),
    0,
    'A line that ends with the check proves nothing.'
  )
  assert.equal(
    classifyMove(forked, bishop, before, line(500, fork), [before], 1500, undefined, line(0, fork))
      .classification,
    'brilliant'
  )
  // The bishop on d6 gives a check, which lets the rook take back on d5.
  const fen = '3r1k2/p5Bp/1p1b4/3r4/1P2p3/P7/5PPP/3R1RK1 b - - 0 26'
  const game = addMove(createGame(fen), 'Kxg7')
  const node = game.nodes[game.currentId]
  const pv = ['d1d5', 'd6h2', 'g1h2', 'd8d5', 'f1c1', 'g7f6']
  assert.equal(lineMaterialDeficit(fen, [node.uci, ...pv], 'b'), 70)
  assert.equal(sacrificedMaterial(fen, [node.uci, ...pv], 'b', 'd5'), 0)
  assert.equal(sacrificedMaterial(fen, [node.uci, ...pv.slice(0, 2)], 'b', 'd5'), 0)
})
test('a queen sacrifice is Brilliant even if another queen sacrifice also wins', () => {
  // Gukesh against Sindarov, World Championship 2026, game 12.
  const fen = '1k2r3/1p1brpR1/p2pq3/2p4p/2P2b1P/1PPB1P2/P1K2BQ1/7R b - - 1 33'
  const game = addMove(createGame(fen), 'Qe2+')
  const node = game.nodes[game.currentId]
  const accepted = [
    ...['d3e2', 'e7e2', 'c2d1', 'e2d2', 'd1c1', 'd2f2', 'c1d1', 'f2g2', 'g7g2'],
    ...['f4e5', 'h1g1', 'd7c6']
  ]
  const before = line(-644, [node.uci, ...accepted])
  const otherSacrifice = line(-638, ['e6f5', 'd3f5', 'e7e2', 'c2d1', 'e2d2', 'd1c1', 'd7f5'])
  const quiet = line(-180, ['e6f6', 'h1e1'])
  const grade = (alternatives: EngineLine[]): string =>
    classifyMove(
      game,
      node,
      before,
      line(-644, accepted),
      alternatives,
      2750,
      undefined,
      line(-554, accepted)
    ).classification
  assert.equal(lineMaterialDeficit(fen, before.pv, 'b', true), 0, 'Black wins it all with checks.')
  assert.equal(sacrificedMaterial(fen, before.pv, 'b', 'e2'), 570)
  assert.equal(grade([before, otherSacrifice, quiet]), 'brilliant')
  assert.equal(grade([before, otherSacrifice, line(-600, quiet.pv)]), 'best', 'A quiet move wins.')
  assert.equal(grade([before, otherSacrifice]), 'best', 'Whether a quiet move wins is unknown.')
})
test('sacrifice material evidence excludes immediate recaptures and survives later recovery', () => {
  const game = importPgn('1. e4 e5 2. Bc4 Nc6 3. Bxf7+ *')
  const node = mainline(game).at(-1)!
  const fen = game.nodes[node.parentId!].fen
  assert.equal(lineMaterialDeficit(fen, [node.uci], 'w'), 0)
  assert.equal(lineMaterialDeficit(fen, [node.uci, 'e8f7', 'd1f3'], 'w'), 230)
  const recoveringLine = [node.uci, 'e8f7', 'd1f3', 'f7e8', 'f3h5', 'g7g6', 'h5e5', 'e8f7', 'e5d4']
  assert.equal(lineMaterialChange(fen, recoveringLine, 'w'), -130)
  assert.equal(lineMaterialDeficit(fen, recoveringLine, 'w'), 230)
  const exchangeFen = '4k3/8/4p3/3p4/4P3/8/8/4K3 w - - 0 1'
  assert.equal(lineMaterialDeficit(exchangeFen, ['e4d5', 'e6d5', 'e1d2'], 'w'), 0)
})
test('a finite winning estimate after reported mate retains its meaningful expected-point penalty', () => {
  const game = addMove(createGame('7k/8/8/8/8/8/8/R6K w - - 0 1'), 'Ra2')
  const node = game.nodes[game.currentId]
  const before = { ...line(99997, ['a1b1']), mate: 3 }
  const review = classifyMove(game, node, before, line(500, []), [], 1500)
  assert.equal(review.classification, 'mistake')
  assert.ok(review.expectedPointsLoss >= 0.1 && review.expectedPointsLoss < 0.2)
  assert.equal(review.accuracy, moveAccuracy(review.expectedPointsLoss))
})

test('equal-scoring alternatives are Best even when the engine lists another move first', () => {
  const game = addMove(createGame('7k/8/8/8/8/8/8/R6K w - - 0 1'), 'Ra2')
  const node = game.nodes[game.currentId]
  const best = line(25, ['a1b1'])
  assert.equal(classifyMove(game, node, best, line(25, []), [best], 1500).classification, 'best')
})

test('established opening moves can be Book without being the engine first choice', () => {
  const game = importPgn('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *')
  const node = mainline(game).at(-1)!
  const best = line(-100, ['g8f6'])
  assert.equal(classifyMove(game, node, best, line(-60, []), [best], 1500).classification, 'book')
})

test('ordinary best moves after an opponent error are not automatically Great', () => {
  const game = addMove(createGame('7k/8/8/8/8/8/8/R6K w - - 0 1'), 'Ra2')
  const node = game.nodes[game.currentId]
  const best = line(500, [node.uci])
  const previous = {
    ...classifyMove(game, node, best, best, [best], 1500),
    expectedPointsLoss: 0.3,
    before: line(0, [])
  }
  assert.equal(
    classifyMove(game, node, best, best, [best, line(450, ['a1b1'])], 1500, previous)
      .classification,
    'best'
  )
})

test('game accuracy penalizes a major error more than a plain average of move scores', () => {
  const game = importPgn('1. a4 h5 2. Ra3 *')
  const nodes = mainline(game)
  const reviews = nodes.map((node, index) => ({
    nodeId: node.id,
    classification: 'best' as const,
    before: line(0, []),
    after: line(0, []),
    bestMove: node.uci,
    expectedPointsLoss: index === 2 ? 0.5 : 0,
    accuracy: moveAccuracy(index === 2 ? 0.5 : 0)
  }))
  const arithmetic = (reviews[0].accuracy + reviews[2].accuracy) / 2
  assert.ok(averageAccuracy(reviews, game, 'w')! < arithmetic)
  assert.equal(averageAccuracy([], game, 'w'), null)
  assert.equal(averageAccuracy(reviews.slice(0, 1), game, 'w'), 100)
})

test('game accuracy measures choices and excludes forced moves from its denominator', () => {
  let game = createGame('7k/8/6KR/8/8/8/8/8 b - - 0 1')
  for (const san of ['Kg8', 'Kf5', 'Kf8']) game = addMove(game, san)
  const nodes = mainline(game)
  assert.equal(new Chess(game.nodes[nodes[0].parentId!].fen).moves().length, 1)
  assert.ok(new Chess(game.nodes[nodes[2].parentId!].fen).moves().length > 1)
  const reviews = nodes.map((node, index) => ({
    nodeId: node.id,
    classification: 'best' as const,
    before: line(0, []),
    after: line(0, []),
    bestMove: node.uci,
    expectedPointsLoss: 0,
    accuracy: [100, 80, 20][index]
  }))
  assert.equal(averageAccuracy(reviews, game, 'b'), 20)
  assert.equal(averageAccuracy(reviews.slice(0, 1), game, 'b'), null)
  assert.equal(averageAccuracy(reviews, game, 'w'), 80)
})

test('promotion and en passant gains are not mistaken for a non-pawn sacrifice', () => {
  for (const [fen, uci] of [
    ['7k/P7/8/8/8/8/8/7K w - - 0 1', 'a7a8q'],
    ['7k/8/8/3pP3/8/8/8/7K w - d6 0 1', 'e5d6']
  ]) {
    const game = addMove(createGame(fen), uci.slice(0, 2), uci.slice(2, 4), uci[4])
    assert.equal(isSoundSacrifice(fen, game.nodes[game.currentId].fen, uci), false)
  }
})

test('material witnesses include a delayed recapture instead of stopping with a temporary gain', () => {
  const fen = 'r2qkb1r/ppp2ppp/2n1pn2/2Pp1b2/3P4/1QN2N2/PP2PPPP/R1B1KB1R b KQkq - 0 6'
  const pv = [
    'f8e7',
    'b3b7',
    'c6a5',
    'b7a6',
    'c7c6',
    'c1d2',
    'a5c4',
    'e2e3',
    'c4d2',
    'a6c6',
    'e8f8',
    'f3d2',
    'a8b8',
    'f1b5',
    'g7g5',
    'c6a6'
  ]
  assert.equal(lineMaterialChange(fen, pv, 'b'), -190)
})

test('material Misses are possible from equal, losing and still-winning positions for either side', () => {
  const positions = [
    {
      fen: '7k/8/8/8/n7/8/8/R6K w - - 0 1',
      best: ['a1a4', 'h8g8', 'h1h2'],
      played: ['h1h2', 'a4b6', 'h2g3'],
      sign: 1
    },
    {
      fen: 'r6k/8/8/N7/8/8/8/7K b - - 0 1',
      best: ['a8a5', 'h1g1', 'h8h7'],
      played: ['h8h7', 'a5b3', 'h7g6'],
      sign: -1
    }
  ]
  for (const { fen, best, played, sign } of positions) {
    const game = addMove(createGame(fen), played[0].slice(0, 2), played[0].slice(2, 4))
    const node = game.nodes[game.currentId]
    for (const [beforeCp, afterCp] of [
      [0, -150],
      [-100, -300],
      [800, 400]
    ]) {
      const before = line(sign * beforeCp, best)
      const after = line(sign * afterCp, played.slice(1))
      assert.equal(classifyMove(game, node, before, after, [before], 1500).classification, 'miss')
    }
    const before = line(0, best)
    assert.notEqual(
      classifyMove(game, node, before, line(-sign * 10, played.slice(1)), [before], 1500)
        .classification,
      'miss',
      'a small evaluation difference is not enough to mark a missed chance'
    )
  }
})

test('a severe material Blunder retains precedence over an alternative material opportunity', () => {
  const game = addMove(createGame('7k/8/8/8/n7/8/1b6/R6K w - - 0 1'), 'Kh2')
  const node = game.nodes[game.currentId]
  const best = line(100, ['a1a4'])
  const after = line(-400, ['b2a1', 'h2g3'])
  assert.equal(classifyMove(game, node, best, after, [best], 1500).classification, 'blunder')
})

test('an unrelated material loss after quiet moves does not hide an early missed recovery', () => {
  const fen = '2r4k/8/8/8/n1P5/8/8/R6K w - - 0 1'
  const game = addMove(createGame(fen), 'Kh2')
  const node = game.nodes[game.currentId]
  const played = [node.uci, 'h8g8', 'h2h3', 'g8f8', 'h3h4', 'c8c4', 'h4h5']
  const chess = new Chess(fen)
  for (const uci of played) chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4) })
  assert.equal(lineMaterialDeficit(fen, played, 'w', true), 100)
  assert.equal(tacticalMaterialChange(fen, played, 'w'), 0)
  const best = line(0, ['a1a4', 'h8g8', 'h1h2'])
  assert.equal(
    classifyMove(game, node, best, line(-400, played.slice(1)), [best], 1500).classification,
    'miss'
  )
})

test('a poisoned capture is not evidence of a missed material win', () => {
  const game = addMove(createGame('7k/8/8/8/8/4p3/3p4/3R3K w - - 0 1'), 'Kh2')
  const node = game.nodes[game.currentId]
  const best = line(0, ['d1d2'])
  assert.notEqual(
    classifyMove(game, node, best, line(-150, []), [best], 1500).classification,
    'miss'
  )
})

test('a meaningful decline after reported mate is a Miss, but missing mate output alone is not', () => {
  const fen = 'rrq4k/b4Q2/6K1/8/8/8/8/8 w - - 0 1'
  const game = addMove(createGame(fen), 'Qe7')
  const node = game.nodes[game.currentId]
  const best = { ...line(99999, ['f7g7']), mate: 1 }
  for (const cp of [-250, 0]) {
    const after = line(cp, ['c8g4', 'g6f6'])
    assert.equal(classifyMove(game, node, best, after, [best], 1500).classification, 'miss')
  }
  // A fabricated finite score is not proof that the position has no mate.
  assert.notEqual(
    classifyMove(game, node, best, line(10000, ['c8g4', 'g6f6']), [best], 1500).classification,
    'miss'
  )
  const matingGame = addMove(createGame(fen), 'Qh7#')
  assert.notEqual(
    classifyMove(
      matingGame,
      matingGame.nodes[matingGame.currentId],
      best,
      { ...line(100000, []), mate: 0 },
      [best],
      1500
    ).classification,
    'miss'
  )
})

test('finite winning played-root scores do not turn reported mate horizons into Miss labels', () => {
  for (const [fen, san, bestPv, playedPv, cp, expectedLoss] of [
    [
      '4r2k/2pr4/1p3pQP/p7/3N4/B1P3P1/4P1KP/8 w - - 2 33',
      'Qxf6+',
      ['g6e8', 'h8h7', 'e8d7', 'h7h6', 'd7f7', 'f6f5', 'a3f8', 'h6g5', 'f7f5'],
      ['h8h7', 'f6f5', 'h7h6', 'a3c1', 'h6g7', 'f5d7'],
      1768,
      0.0020353879838707067
    ],
    [
      '4r1k1/2pr4/1p3Q1P/p7/3N4/B1P3P1/4P1KP/8 w - - 1 34',
      'Nf5',
      ['f6g6', 'g8h8', 'g6e8', 'h8h7', 'e8d7', 'h7g6', 'd7f5', 'g6h6', 'a3f8'],
      ['c7c5', 'f6g6', 'g8f8', 'h6h7', 'e8e2', 'g2f3'],
      1257,
      0.01207464783033263
    ]
  ] as const) {
    const game = addMove(createGame(fen), san)
    const before = { ...line(99995, [...bestPv]), mate: 5 }
    const review = classifyMove(
      game,
      game.nodes[game.currentId],
      before,
      line(cp, [...playedPv]),
      [before],
      823
    )
    assert.equal(review.classification, 'excellent')
    assert.equal(review.after.mate, null, 'Do not invent a mate certificate or distance.')
    assert.equal(review.expectedPointsLoss, expectedLoss)
    assert.equal(review.accuracy, moveAccuracy(expectedLoss))
  }
})

test('a missed material opportunity retains its independent Miss path while still winning', () => {
  const game = addMove(createGame('7k/8/8/8/n7/8/8/R6K w - - 0 1'), 'Kh2')
  const node = game.nodes[game.currentId]
  const before = { ...line(99995, ['a1a4', 'h8g8', 'h1h2']), mate: 5 }
  const after = line(400, ['h8g8', 'h2h3'])
  assert.ok(expectedPoints(after.cp, 1500) >= 0.78)
  assert.equal(classifyMove(game, node, before, after, [before], 1500).classification, 'miss')
})

test('mate ordering compares a common root horizon for both colors without inventing score loss', () => {
  for (const [fen, san, bestMove, sign] of [
    ['7k/8/8/8/8/8/8/R6K w - - 0 1', 'Ra2', 'a1b1', 1],
    ['r6k/8/8/8/8/8/8/7K b - - 0 1', 'Ra7', 'a8b8', -1]
  ] as const) {
    const game = addMove(createGame(fen), san)
    const node = game.nodes[game.currentId]
    const before = { ...line(sign * 99998, [bestMove]), mate: sign * 2 }
    const delayed = { ...line(sign * 99996, []), mate: sign * 4 }
    const review = classifyMove(game, node, before, delayed, [before], 1500)
    assert.equal(review.classification, 'excellent')
    assert.equal(review.expectedPointsLoss, 0)
    assert.equal(review.accuracy, 100)
    for (const distance of [0, 1]) {
      const after = { ...line(sign * (100000 - distance), []), mate: sign * distance }
      assert.equal(classifyMove(game, node, before, after, [before], 1500).classification, 'best')
    }
    const losing = { ...line(-sign * 99995, [bestMove]), mate: -sign * 5 }
    const shortened = { ...line(-sign * 99997, []), mate: -sign * 3 }
    assert.equal(
      classifyMove(game, node, losing, shortened, [losing], 1500).classification,
      'excellent'
    )
    for (const distance of [5, 7]) {
      const after = { ...line(-sign * (100000 - distance), []), mate: -sign * distance }
      assert.equal(classifyMove(game, node, losing, after, [losing], 1500).classification, 'best')
    }
  }
})

test('mate distance disagreements do not penalize a forced move or an uncertain root best', () => {
  const game = addMove(createGame('7k/8/8/8/8/8/8/R6K w - - 0 1'), 'Ra2')
  const node = game.nodes[game.currentId]
  const before = { ...line(99998, [node.uci]), mate: 2 }
  const delayed = { ...line(99996, []), mate: 4 }
  assert.equal(classifyMove(game, node, before, delayed, [before], 1500).classification, 'best')
  const otherBest = { ...before, pv: ['a1b1'] }
  assert.equal(
    classifyMove(game, node, otherBest, { ...delayed, depth: before.depth - 1 }, [otherBest], 1500)
      .classification,
    'best'
  )
  const forcedGame = addMove(createGame('7k/8/6KR/8/8/8/8/8 b - - 0 1'), 'Kg8')
  const forcedNode = forcedGame.nodes[forcedGame.currentId]
  const forcedBefore = { ...line(-99998, []), mate: -2 }
  const forcedAfter = { ...line(-99996, []), mate: -4 }
  const forced = classifyMove(forcedGame, forcedNode, forcedBefore, forcedAfter, [], 1500)
  assert.equal(forced.classification, 'best')
  assert.equal(forced.accuracy, 100)
})

test('distant quiet material changes do not establish a tactical Miss or material Blunder', () => {
  const quiet = [
    'h1h2',
    'h8g8',
    'h2h3',
    'g8f8',
    'h3h4',
    'f8e8',
    'h4h5',
    'e8d8',
    'h5h6',
    'd8c8',
    'h6g6',
    'c8b8',
    'g6f6',
    'b8c8',
    'f6e6',
    'c8d8',
    'e6e5',
    'd8e8'
  ]
  const gainGame = addMove(createGame('7k/p7/8/8/8/8/8/R6K w - - 0 1'), 'Kg1')
  const gain = line(300, [...quiet, 'a1a7'])
  assert.equal(
    classifyMove(gainGame, gainGame.nodes[gainGame.currentId], gain, line(0, []), [gain], 1500)
      .classification,
    'mistake'
  )
  const lossGame = addMove(createGame('r6k/8/8/8/8/8/P7/7K w - - 0 1'), 'Kh2')
  const best = line(0, ['a2a3'])
  assert.equal(
    classifyMove(
      lossGame,
      lossGame.nodes[lossGame.currentId],
      best,
      line(-500, [...quiet.slice(1), 'e5d5', 'a8a2']),
      [best],
      1500
    ).classification,
    'mistake'
  )
})
