import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Chess, DEFAULT_POSITION, validateFen } from 'chess.js'
import {
  addMove,
  chessAt,
  createGame,
  exportPgn,
  historyOf,
  importPgn,
  isNullMove,
  mainline,
  pathTo,
  promoteVariation,
  pvToSan,
  removeNode,
  setupPosition
} from '../src/shared/game'
import { DRAWING_COLORS } from '../src/shared/drawings'
import { rulesFor } from '../src/shared/games'
import {
  isOrdinaryFen,
  playSearchDepth,
  validateGame,
  validateSearch
} from '../src/shared/validation'
import type { SearchRequest } from '../src/shared/types'

test('legal movement rejects illegal moves and preserves the original document', () => {
  const initial = createGame()
  const next = addMove(initial, 'e2', 'e4')
  assert.equal(Object.keys(initial.nodes).length, 1)
  assert.equal(next.nodes[next.currentId].san, 'e4')
  assert.throws(() => addMove(initial, 'e2', 'e5'))
})
test('branching retains mainline and selecting the same move reuses the child', () => {
  const first = addMove(createGame(), 'e4')
  const second = addMove(first, 'e5')
  const branch = addMove({ ...second, currentId: first.currentId }, 'c5')
  assert.deepEqual(
    mainline(branch).map((n) => n.san),
    ['e4', 'e5']
  )
  assert.deepEqual(
    pathTo(branch).map((n) => n.san),
    ['e4', 'c5']
  )
  assert.equal(addMove({ ...branch, currentId: first.currentId }, 'c5').currentId, branch.currentId)
  assert.deepEqual(
    mainline(promoteVariation(branch, branch.currentId)).map((n) => n.san),
    ['e4', 'c5']
  )
})
test('PGN nested variations, NAGs, comments and headers survive roundtrip', () => {
  const source =
    '[Event "Test"]\n[White "A"]\n[Black "B"]\n\n1.e4 {Played at 1.25 seconds} e5 (1...c5 $1 2.Nf3 (2.Nc3 Nc6) d6) 2.Nf3 Nc6 *'
  const game = importPgn(source)
  const output = exportPgn(game)
  const restored = importPgn(output)
  assert.equal(exportPgn(restored), output)
  assert.equal(game.nodes[mainline(game)[0].id].comment, 'Played at 1.25 seconds')
  assert.equal(game.headers.White, 'A')
  assert.equal(mainline(game)[1].children.length, 1)
  assert.match(output, /\(1\.\.\. c5 \$1/)
})

test('bulk PGN import reuses children and keeps annotations and legal positions on long lines', () => {
  const game = importPgn(
    'Nf3 (Nf3! {also played} Nf6) (Nc3 {other line}) Nf6 Ng1 Ng8 ' +
      'Nf3 Nf6 Ng1 Ng8 '.repeat(249) +
      '*'
  )
  const line = mainline(game)
  assert.equal(line.length, 1000)
  assert.equal(Object.keys(game.nodes).length, 1002)
  assert.equal(line[0].comment, 'also played')
  assert.deepEqual(line[0].nags, [1])
  assert.equal(game.nodes[game.nodes[game.rootId].children[1]].comment, 'other line')
  assert.equal(game.currentId, game.rootId)
  assert.equal(line.at(-1)!.fen, chessAt(game, line.at(-1)!.id).fen())
})
test('semicolon comments are retained without swallowing next move', () => {
  const game = importPgn('1. e4 ; comment\ne5 2. Nf3 *')
  assert.equal(mainline(game)[0].comment, 'comment')
  assert.equal(mainline(game).length, 3)
})
test('FEN setup and black-to-move move numbers survive PGN export', () => {
  const game = addMove(createGame('8/8/8/8/8/8/5k2/7K b - - 0 42'), 'Kf3')
  const output = exportPgn(game)
  assert.match(output, /42\.\.\. Kf3/)
  assert.match(output, /\[SetUp "1"\]/)
  assert.equal(exportPgn(importPgn(output)), output)
})
test('castling, en passant and underpromotion', () => {
  let game = createGame()
  for (const san of ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'O-O']) game = addMove(game, san)
  assert.equal(new Chess(game.nodes[game.currentId].fen).get('g1')?.type, 'k')
  let ep = createGame()
  for (const san of ['e4', 'a6', 'e5', 'd5', 'exd6']) ep = addMove(ep, san)
  assert.equal(new Chess(ep.nodes[ep.currentId].fen).get('d5'), undefined)
  const promotion = addMove(createGame('7k/P7/8/8/8/8/8/7K w - - 0 1'), 'a7', 'a8', 'n')
  assert.equal(new Chess(promotion.nodes[promotion.currentId].fen).get('a8')?.type, 'n')
})
test('position reconstruction detects repetition rather than losing history to FEN', () => {
  let game = createGame()
  for (const san of ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8'])
    game = addMove(game, san)
  assert.equal(chessAt(game).isThreefoldRepetition(), true)
})
test('terminal positions report mate, stalemate and fifty-move draw', () => {
  const game = importPgn('1. f3 e5 2. g4 Qh4# 0-1')
  assert.equal(chessAt(game, mainline(game).at(-1)!.id).isCheckmate(), true)
  assert.equal(new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').isStalemate(), true)
  assert.equal(new Chess('7k/8/6K1/8/8/8/8/R7 w - - 100 70').isDrawByFiftyMoves(), true)
})
test('PGN input errors are actionable and do not produce a partial document', () => {
  for (const input of ['', '1. e4 e9', '1. e4 (1. d4', '1. e4) e5', '1. e4 1-0 1. d4'])
    assert.throws(() => importPgn(input))
})
test('PV conversion stops on illegal continuation', () => {
  assert.deepEqual(pvToSan(new Chess().fen(), ['e2e4', 'e7e5', 'bad']), ['e4', 'e5'])
})
test('invalid move trees and unbounded engine requests are rejected', () => {
  const game = createGame()
  assert.equal(validateGame(game).id, game.id)
  game.nodes[game.rootId].children.push(game.rootId)
  assert.throws(() => validateGame(game))
  assert.throws(() =>
    validateSearch({
      id: 'test',
      engineId: 'stockfish',
      channel: 'live',
      fen: new Chess().fen(),
      depth: 100,
      multiPV: 3
    })
  )
})
test('the quick check knows the positions of games and accepts none that chess.js refuses', () => {
  let seed = 1
  /** The same choices every time. */
  const any = (count: number): number => (seed = (seed * 48271) % 2147483647) % count
  const positions: string[] = []
  for (let game = 0; game < 12; game++) {
    const board = new Chess()
    for (let ply = 0; ply < 150 && !board.isGameOver(); ply++) {
      const moves = board.moves()
      board.move(moves[any(moves.length)])
      positions.push(board.fen())
    }
  }
  assert.deepEqual(
    positions.filter((fen) => !isOrdinaryFen(fen)),
    []
  )
  const position = (): string => positions[any(positions.length)]
  const signs = [...'0123456789KQRBNPkqrbnp/ -wbacehx36\n\t\u00a0\u0663\u212a', '']
  const damage = [
    (fen: string, at: number) => fen.slice(0, at) + signs[any(signs.length)] + fen.slice(at + 1),
    (fen: string, at: number) => fen.slice(0, at) + signs[any(signs.length)] + fen.slice(at),
    (fen: string, at: number) => fen.slice(0, at) + position().slice(any(40)),
    // Whole parts in the wrong place: rows, the side to move, castling, en passant, counters.
    (fen: string) => {
      const [parts, others] = [fen.split(/([ /])/), position().split(/([ /])/)]
      parts[2 * any(13)] = others[2 * any(13)]
      return parts.join('')
    }
  ]
  const wrong = [
    'KKKKKKKK/KKKKKKKK/K7/8/8/8/8/8 w - - 0 1',
    'k6K/8/8/8/8/8/8/8 w - - 0 1\n',
    'k6K/8/8/8/8/8/8/8 w - - 0 0',
    'k6K/8/8/8/8/8/8/8 w - e3 0 1',
    'k6K/44/8/8/8/8/8/8 w - - 0 1',
    'k6K/8/8/8/8/8/8/7P w - - 0 1'
  ]
  for (const fen of wrong) assert.equal(isOrdinaryFen(fen), false, fen)
  let accepted = 0
  for (let i = 0; i < 60_000; i++) {
    const fen = position()
    const damaged = damage[i % damage.length](fen, any(fen.length))
    if (!isOrdinaryFen(damaged)) continue
    accepted++
    assert.ok(validateFen(damaged).ok, damaged)
  }
  // Without any, the damage would prove nothing.
  assert.ok(accepted > 1000)
})
test('a search has to follow from its history, however the last one went', () => {
  const start = new Chess().fen()
  const check = (fen: string, moves: string[], initialFen = start): SearchRequest =>
    validateSearch({
      id: 'test',
      engineId: 'stockfish',
      channel: 'live',
      fen,
      depth: 10,
      multiPV: 1,
      history: { initialFen, moves }
    })
  const after = (moves: string[], fen = start): string => {
    const board = new Chess(fen)
    for (const move of moves) board.move(move)
    return board.fen()
  }
  const line = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', 'b5a4', 'g8f6', 'e1g1']
  // Forward, back, into a variation and from another start: each time a different way to get there.
  for (let count = 0; count <= line.length; count++)
    check(after(line.slice(0, count)), line.slice(0, count))
  check(after(line.slice(0, 4)), line.slice(0, 4))
  const other = [...line.slice(0, 5), 'g8f6', 'd2d3']
  check(after(other), other)
  const late = '4k3/P7/8/8/8/8/8/4K3 w - - 0 1'
  check(after(['a7a8q'], late), ['a7a8q'], late)
  check(after(line), line)
  assert.throws(() => check(after(line), line.slice(0, -1)), /does not match/)
  assert.throws(() => check(after(line), [...line, 'e1g1']), /illegal move/)
  assert.throws(() => check(after(line), ['e4', ...line.slice(1)]), /illegal move/)
  assert.throws(() => check(start, [], 'no position'))
  check(after(line), line)
})
test('root comments, standard annotation suffixes and colored arrows survive PGN export', () => {
  const game = importPgn('{Root note} 1. e4! {[%cal Ge2e4,Rd2d4]} e5?! *')
  const nodes = mainline(game)
  assert.deepEqual(nodes[0].nags, [1])
  assert.deepEqual(nodes[1].nags, [6])
  assert.equal(nodes[0].arrows.length, 2)
  const restored = importPgn(exportPgn(game))
  assert.equal(restored.nodes[restored.rootId].comment, 'Root note')
  assert.deepEqual(mainline(restored)[0].arrows, nodes[0].arrows)
})
test('an unplayed custom position also survives a PGN roundtrip', () => {
  const game = createGame('7k/8/6K1/8/8/8/8/R7 w - - 0 1')
  const restored = importPgn(exportPgn(game))
  assert.equal(restored.nodes[restored.rootId].fen, game.nodes[game.rootId].fen)
})

test('removing a node drops its subtree and returns to the parent', () => {
  const e4 = addMove(createGame(), 'e4')
  const e5 = addMove(e4, 'e5')
  const nf3 = addMove(e5, 'Nf3')
  const taken = removeNode(nf3, e5.currentId)
  assert.equal(taken.currentId, e4.currentId)
  assert.deepEqual(
    mainline(taken).map((n) => n.san),
    ['e4']
  )
  assert.equal(Object.keys(taken.nodes).length, 2)
  assert.equal(removeNode(taken, taken.rootId), taken)
})
test('PGN export numbers a Black move that follows a comment or variation', () => {
  const output = exportPgn(importPgn('1. e4 {Main} e5 2. Nf3 (2. Nc3) Nc6 3. Bb5 a6 *'))
  assert.match(output, /1\. e4 \{Main\} 1\.\.\. e5 2\. Nf3 \(2\. Nc3\) 2\.\.\. Nc6 3\. Bb5 a6 \*$/)
  assert.equal(exportPgn(importPgn(output)), output)
})
test('arrows drawn on the board keep their colour in PGN export', () => {
  let game = addMove(createGame(), 'e4')
  const node = game.nodes[game.currentId]
  game = {
    ...game,
    nodes: {
      ...game.nodes,
      [node.id]: {
        ...node,
        arrows: [
          { from: 'e2', to: 'e4', color: DRAWING_COLORS.yellow },
          { from: 'd2', to: 'd4', color: DRAWING_COLORS.red },
          { from: 'g1', to: 'f3', color: DRAWING_COLORS.green }
        ]
      }
    }
  }
  assert.match(exportPgn(game), /\{\[%cal Ye2e4,Rd2d4,Gg1f3\]\}/)
})
test('setup positions drop impossible castling rights and reject a waiting side in check', () => {
  // chess.js keeps KQkq without rooks and then castles the king alone.
  const game = createGame('4k3/8/8/8/8/8/8/4K3 w KQkq - 0 1')
  assert.equal(game.nodes[game.rootId].fen, '4k3/8/8/8/8/8/8/4K3 w - - 0 1')
  assert.throws(() => addMove(game, 'O-O'))
  assert.equal(
    setupPosition('r3k3/8/8/8/8/8/8/4K2R w KQkq - 0 1'),
    'r3k3/8/8/8/8/8/8/4K2R w Kq - 0 1'
  )
  assert.equal(setupPosition(DEFAULT_POSITION), DEFAULT_POSITION)
  // White to move while Black's king is attacked: Stockfish crashes on this.
  assert.throws(() => createGame('4k3/8/8/8/8/8/4Q3/4K3 w - - 0 1'), /Illegal position/)
  assert.throws(() => importPgn('4k3/8/8/8/8/8/4Q3/4K3 w - - 0 1'), /Illegal position/)
  assert.throws(
    () => importPgn('[SetUp "1"]\n[FEN "4k3/8/8/8/8/8/4Q3/4K3 w - - 0 1"]\n\n1. Qe7+ *'),
    /Illegal position/
  )
  // The side to move may be in check.
  const checked = createGame('4k3/8/8/8/8/8/4q3/4K3 w - - 0 1')
  assert.equal(checked.nodes[checked.rootId].fen, '4k3/8/8/8/8/8/4q3/4K3 w - - 0 1')
  assert.throws(
    () =>
      validateSearch({
        id: 'test',
        engineId: 'stockfish',
        channel: 'live',
        fen: '4k3/8/8/8/8/8/4Q3/4K3 w - - 0 1',
        depth: 10,
        multiPV: 1
      }),
    /Illegal position/
  )
})
test('a comment that opens a variation stays in that variation', () => {
  const game = importPgn('1. e4 e5 2. Nf3 ({Weaker [%cal Rb1c3]} 2. Nc3) Nc6 *')
  const [, e5, nf3] = mainline(game)
  assert.equal(e5.comment, '')
  assert.deepEqual(e5.arrows, [])
  const nc3 = game.nodes[e5.children[1]]
  assert.equal(nc3.san, 'Nc3')
  assert.equal(nc3.comment, 'Weaker')
  assert.equal(nc3.arrows.length, 1)
  assert.equal(nf3.comment, '')
  const output = exportPgn(game)
  assert.equal(exportPgn(importPgn(output)), output)
})

test('a tag pair inside a comment stays comment text instead of becoming a header', () => {
  const game = importPgn('[White "Real"]\n[Black "Opponent"]\n\n1. e4 {see [White "x"] here} e5 *')
  assert.equal(game.headers.White, 'Real')
  const first = game.nodes[game.nodes[game.rootId].children[0]]
  assert.equal(first.comment, 'see [White "x"] here')
})

test('a second game in the same PGN is rejected rather than merged', () => {
  assert.throws(
    () => importPgn('[White "A"]\n\n1. e4 e5 1-0\n\n[White "B"]\n\n1. d4 d5 0-1'),
    /more than one game/
  )
})

test('a bare FEN with only board and side to move is imported', () => {
  const game = importPgn('8/8/8/8/8/8/8/K6k w')
  assert.equal(game.nodes[game.rootId].fen, '8/8/8/8/8/8/8/K6k w - - 0 1')
})

test('an engine opponent can move while analysis depth is unlimited', () => {
  const request = (depth: number): SearchRequest => ({
    id: 'play',
    engineId: 'stockfish',
    channel: 'play' as const,
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    depth,
    multiPV: 1,
    moveTime: 800
  })
  // Unlimited (0) is only accepted for live analysis, so play searches to the move time instead.
  assert.throws(() => validateSearch(request(0)), /Depth must be between 1 and 30/)
  assert.equal(validateSearch(request(playSearchDepth(0))).depth, 30)
  assert.equal(playSearchDepth(12), 12)
})

test('marked squares are saved next to the arrows, and older colors still count', () => {
  const game = importPgn('1. e4 {Center [%csl Gd5,Re5][%cal Ye4d5]} *')
  const [e4] = mainline(game)
  assert.equal(e4.comment, 'Center')
  assert.deepEqual(e4.arrows, [
    { from: 'd5', to: 'd5', color: DRAWING_COLORS.green },
    { from: 'e5', to: 'e5', color: DRAWING_COLORS.red },
    { from: 'e4', to: 'd5', color: DRAWING_COLORS.yellow }
  ])
  assert.match(exportPgn(game), /\{Center \[%csl Gd5,Re5\]\[%cal Ye4d5\]\}/)
  e4.arrows = [{ from: 'a1', to: 'a1', color: '#2563eb' }]
  assert.match(exportPgn(game), /\{Center \[%csl Ba1\]\}/)
})

test('a side may pass in a line, and engines get the line from there', () => {
  const pgn = '1. e4 e5 (1... -- 2. d4 d5) 2. -- Nc6 3. Nf3 Nf6 *'
  const game = importPgn(pgn)
  assert.ok(exportPgn(game).endsWith('1. e4 e5 (1... -- 2. d4 d5) 2. -- Nc6 3. Nf3 Nf6 *'))
  const line = mainline(game)
  // Back and forth over it, as someone steps through the game.
  for (const { id } of [...line, ...line.toReversed(), ...line])
    assert.equal(rulesFor(game).outcome(game, id), null)
  const variation = game.nodes[line[0].children[1]]
  assert.deepEqual([variation.san, isNullMove(variation.uci)], ['--', true])
  assert.deepEqual(
    line.map((node) => historyOf({ ...game, currentId: node.id }).moves),
    [['e2e4'], ['e2e4', 'e7e5'], [], ['b8c6'], ['b8c6', 'g1f3'], ['b8c6', 'g1f3', 'g8f6']]
  )
  for (const { id, fen } of [...line, variation]) {
    const history = historyOf({ ...game, currentId: id })
    const request: SearchRequest = {
      id: 'request',
      engineId: 'stockfish',
      channel: 'live',
      fen,
      depth: 12,
      multiPV: 1,
      history
    }
    assert.deepEqual(validateSearch(request).history, history)
  }
  // A move to the square it came from exists in no other line.
  assert.equal(isNullMove('e2e4'), false)
  // Passing out of a check is no move.
  assert.throws(() => importPgn('1. e4 f6 2. Qh5+ -- *'), /--/)
})
