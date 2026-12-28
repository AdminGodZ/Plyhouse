import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Chess } from 'chess.js'
import { exportPgn, importPgn, mainline, setupPosition } from '../src/shared/game'
import { GAMES } from '../src/shared/games'
import { importGame } from '../src/shared/import-game'
import { parseGameJson, validateGame } from '../src/shared/validation'
import type { GameDocument } from '../src/shared/types'

/** The moves with all variations, without the ids that differ each time. */
function tree(game: GameDocument, id = game.rootId): unknown[] {
  return game.nodes[id].children.map((child) => [game.nodes[child].uci, tree(game, child)])
}
const messageFor = (read: () => unknown): string => {
  try {
    read()
  } catch (error) {
    return (error as Error).message
  }
  return ''
}

test('an en passant square without a pawn that just passed it is dropped', () => {
  for (const fen of [
    '4k3/8/8/8/1p6/n7/8/4K3 b - a3 0 1',
    '4k3/8/N7/1P6/8/8/8/4K3 w - a6 0 1',
    '4k3/8/8/1P6/8/8/8/4K3 w - a6 0 1'
  ]) {
    assert.equal(setupPosition(fen), fen.replace(/a[36]/, '-'))
    // The rules can list the moves again.
    assert.ok(new Chess(setupPosition(fen)).moves().length > 0)
  }
  const passed = 'rnbqkbnr/ppp1pppp/8/8/3pP3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 3'
  assert.equal(setupPosition(passed), passed)
})

test('a side has at most 16 pieces', () => {
  assert.throws(
    () => setupPosition('4k3/8/8/8/NNNNNNNN/NNNNNNNN/8/4K3 w - - 0 1'),
    /White has more than 16 pieces/
  )
  assert.ok(setupPosition('4k3/8/8/8/NNNNNNNN/NNNNNNN1/8/4K3 w - - 0 1'))
})

test('a game that imports can also be saved', () => {
  const long = (length: number): string => 'x'.repeat(length)
  const moves = { chess: '1. e4 e5 *', checkers: '1. 11-15 23-19 *' }
  for (const text of Object.values(moves)) {
    const titled = importGame(`[White "${long(110)}"]\n[Black "${long(110)}"]\n\n${text}`)
    assert.equal(titled.title.length, 200)
    assert.deepEqual(validateGame(titled), titled)
    assert.throws(() => importGame(`[Event "${long(2001)}"]\n\n${text}`), /at most 2,000/)
    assert.throws(() => importGame(`${text.slice(0, -1)}{${long(100_001)}} *`), /at most 100,000/)
    assert.throws(() => importGame(`${text}\n;${long(2_000_000)}`), /at most 2 MB/)
  }
  assert.equal(importGame(moves.checkers).kind, 'checkers')
})

test('texts that never end a comment, a drawing or a move are read or refused quickly', () => {
  const texts = {
    comments: '1. e4 ' + '{'.repeat(1_900_000),
    tags: '1. e4 ' + '['.repeat(1_900_000),
    drawings: '1. e4 {' + '[%csl '.repeat(300_000) + '}',
    spaces: '1. e4 {[%csl' + ' '.repeat(1_900_000) + '}',
    move: '1. e4 e5' + '!'.repeat(1_900_000) + 'x',
    checkersMove: '1. 11-15 23-19' + '!'.repeat(1_900_000) + 'x'
  }
  for (const [name, text] of Object.entries(texts)) {
    const start = performance.now()
    messageFor(() => importGame(text))
    const ms = performance.now() - start
    assert.ok(ms < 1000, `${name} took ${Math.round(ms)} ms`)
  }
})

test('an unclosed comment runs to the end of the text', () => {
  const game = importPgn('1. e4 e5 {A comment 2. Nf3')
  const last = mainline(game).at(-1)!
  assert.equal(last.san, 'e5')
  assert.equal(last.comment, 'A comment 2. Nf3')
})

test('messages repeat only the start of an unreadable text', () => {
  const word = 'x'.repeat(20_000)
  for (const text of [
    word,
    `1. e4 ${word}`,
    `1. 11-15 ${word}`,
    `B:W${word}:B1`,
    `[GameType "25${word}"]\n\n1. 11-15`
  ]) {
    const message = messageFor(() => importGame(text))
    assert.ok(message.length > 10 && message.length < 200, message.slice(0, 300))
  }
})

test('an exported game holds the same moves, whatever its result tag says', () => {
  for (const result of ['e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# {mate} 1-0', 'White wins', '2-0', '']) {
    const game = importPgn(`[White "A"]\n[Black "B"]\n[Result "${result}"]\n\n1. e4`)
    const text = exportPgn(game)
    assert.match(text, /\[Result "\*"\]/)
    assert.deepEqual(tree(importPgn(text)), tree(game))
  }
  assert.match(exportPgn(importPgn('1. e4 e5 1/2-1/2')), /\[Result "1\/2-1\/2"\][^]* 1\/2-1\/2$/)
})

test('annotation numbers that no program knows are left out', () => {
  const game = importPgn('1. e4 $1 $1000000000000000000000 e5 $256 $255')
  assert.deepEqual(
    mainline(game).map(({ nags }) => nags),
    [[1], [255]]
  )
  mainline(game)[0].nags.push(1e21)
  assert.match(exportPgn(game), /1\. e4 \$1 e5 \$255/)
})

test('very long games and deeply nested variations can be exported', () => {
  const knights = ['Nf3', 'Nf6', 'Ng1', 'Ng8']
  const long = Array.from({ length: 10_000 }, (_, i) => knights[i % 4]).join(' ')
  // Every move is replaced by another one, whose answer is replaced again.
  const board = new Chess('4k3/8/8/8/8/8/8/4K3 w - - 0 1')
  let nested = `[FEN "${board.fen()}"]\n\n`
  for (let depth = 0; depth < 2500; depth++) {
    const [move, instead] = board.moves()
    nested += `${move} (${instead} `
    board.move(instead)
  }
  const kings = ['1-6', '32-27', '6-1', '27-32']
  const checkers = Array.from({ length: 10_000 }, (_, i) => kings[i % 4]).join(' ')
  for (const [text, count] of [
    [long, 10_000],
    [nested + ')'.repeat(2500), 5000],
    [`[GameType "21"]\n[FEN "B:WK32:BK1"]\n\n${checkers}`, 10_000]
  ] as const) {
    const game = importGame(text)
    assert.equal(Object.keys(game.nodes).length, count + 1)
    const again = importGame(GAMES[game.kind ?? 'chess'].exportText(game))
    const moves = ({ nodes }: GameDocument): string[] => Object.values(nodes).map(({ uci }) => uci)
    assert.deepEqual(moves(again), moves(game))
  }
})

test('damaged extras of a study are dropped, and its moves stay', () => {
  const game = importPgn('1. e4 e5')
  const line = { multipv: 1, depth: 14, cp: 20, mate: null, pv: ['e2e4'], nodes: 1, nps: 1 }
  const review = {
    version: 8,
    engineName: 'Stockfish 19',
    engineId: 'stockfish',
    depth: 14,
    rating: 1500,
    completedAt: '',
    whiteAccuracy: 90,
    blackAccuracy: null,
    moves: mainline(game).map(({ id }) => ({
      nodeId: id,
      classification: 'best',
      before: line,
      after: line,
      bestMove: 'e2e4',
      expectedPointsLoss: 0,
      accuracy: 100
    }))
  }
  const read = (change: object): GameDocument =>
    parseGameJson(JSON.stringify({ ...game, ...change }))
  assert.deepEqual(read({ review }).review, review)
  const [move] = review.moves
  for (const damaged of [
    null,
    { version: 1 },
    { ...review, moves: [null] },
    { ...review, engineName: {} },
    { ...review, whiteAccuracy: 'much' },
    { ...review, moves: [{ ...move, nodeId: 'constructor' }] },
    { ...review, moves: [{ ...move, classification: 'constructor' }] },
    { ...review, moves: [{ ...move, after: { ...line, pv: [1] } }] }
  ]) {
    const read = parseGameJson(JSON.stringify({ ...game, review: damaged }))
    assert.equal(read.review, undefined)
    assert.deepEqual(tree(read), tree(game))
  }
  const root = game.nodes[game.rootId]
  const arrow = { from: 'e2', to: 'e4' }
  const nodes = {
    ...game.nodes,
    [root.id]: { ...root, arrows: [null, arrow, { from: 1 }], nags: [1, {}, -1, 1e21] }
  }
  assert.deepEqual(read({ nodes }).nodes[root.id].arrows, [arrow])
  assert.deepEqual(read({ nodes }).nodes[root.id].nags, [1])
  assert.equal(read({ updatedAt: 5 }).updatedAt, '1970-01-01T00:00:00.000Z')
  assert.throws(() => read({ currentId: 'constructor' }), /invalid move tree/)
  assert.throws(() => read({ rootId: '__proto__' }), /invalid move tree/)
})

test('a move of a study is a move and nothing else', () => {
  const chess = importPgn('1. e4')
  const checkers = GAMES.checkers.importText('1. 11-15')
  for (const game of [chess, checkers]) {
    assert.ok(validateGame(game))
    const [move] = mainline(game)
    const { uci } = move
    for (const text of ['', 'e2e4\nquit', `${uci}\nsetoption name Log value x`, ` ${uci}`]) {
      move.uci = text
      assert.throws(() => validateGame(game), /Invalid move node/)
    }
    move.uci = uci
    game.nodes[game.rootId].uci = uci
    assert.throws(() => validateGame(game), /Invalid move node/)
  }
})

test('thousands of comments on one move are refused before they take long', () => {
  const comment = '{a longer comment, again and again} '
  const text = comment.repeat(Math.floor(1_900_000 / comment.length))
  for (const moves of ['1. e4 ', '1. 11-15 ']) {
    const started = performance.now()
    assert.throws(() => importGame(moves + text), /A comment has at most 100,000 characters/)
    assert.ok(performance.now() - started < 1000)
  }
})
