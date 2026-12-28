import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addCheckersMove,
  createCheckersGame,
  exportPdn,
  gameOutcome,
  gamePositions,
  importPdn,
  normalizeResult,
  START_FEN,
  toFen,
  type CheckersGame
} from '../src/shared/games/checkers'
import { exportCheckers, importCheckers } from '../src/shared/games/checkers-document'
import { DRAWING_COLORS } from '../src/shared/drawings'
import { NoGame } from '../src/shared/game-file'

const mainline = (game: CheckersGame): string[] => {
  const moves: string[] = []
  for (let node = game.nodes[game.rootId]; node.children.length;) {
    node = game.nodes[node.children[0]]
    moves.push(node.move)
  }
  return moves
}

const SAMPLE = `[Event "Club match"]
[Black "Ann"]
[White "Bo"]
[Result "1-0"]

{Start} 1. 11-15 22-18 {Single corner} (1... 23-19 {Old fourteenth} 2. 8-11) 2. 15x22 $1
25x18 (2... 26x17 $2 3. 9-14!?) 3. 8-11 1-0`

test('PDN import builds the move tree with comments, NAGs, variations and the result', () => {
  const game = importPdn(SAMPLE)
  assert.equal(game.currentId, game.rootId)
  assert.deepEqual(game.headers, {
    Event: 'Club match',
    Black: 'Ann',
    White: 'Bo',
    Result: '2-0',
    GameType: '21'
  })
  assert.deepEqual(mainline(game), ['11-15', '22-18', '15x22', '25x18', '8-11'])
  const root = game.nodes[game.rootId]
  assert.equal(root.fen, START_FEN)
  assert.equal(root.comment, 'Start')
  const reply = game.nodes[game.nodes[root.children[0]].children[1]]
  assert.equal(reply.move, '23-19')
  assert.equal(reply.comment, 'Old fourteenth')
  const capture = game.nodes[game.nodes[game.nodes[root.children[0]].children[0]].children[0]]
  assert.equal(capture.move, '15x22')
  assert.deepEqual(capture.nags, [1])
  const side = game.nodes[capture.children[1]]
  assert.deepEqual([side.move, side.nags], ['26x17', [2]])
  assert.deepEqual(game.nodes[side.children[0]].nags, [5])
})

test('PDN export writes move numbers, variations and English results, and reads back', () => {
  const text = exportPdn(importPdn(SAMPLE))
  assert.equal(
    text,
    `[Event "Club match"]
[Black "Ann"]
[White "Bo"]
[Result "2-0"]
[GameType "21"]

{Start} 1. 11-15 22-18 {Single corner} (1... 23-19 {Old fourteenth} 2. 8-11) 2. 15x22 $1 25x18 (2... 26x17 $2 3. 9-14 $5) 3. 8-11 2-0`
  )
  assert.equal(exportPdn(importPdn(text)), text)
})

test('results: 2-0, 0-2, 1-1 and * are kept, 1-0, 0-1 and 1/2-1/2 converted', () => {
  const results = {
    '2-0': '2-0',
    '0-2': '0-2',
    '1-1': '1-1',
    '*': '*',
    '1-0': '2-0',
    '0-1': '0-2',
    '1/2-1/2': '1-1'
  }
  for (const [written, stored] of Object.entries(results)) {
    assert.equal(normalizeResult(written), stored)
    const game = importPdn(`1. 11-15 23-19 ${written}`)
    assert.equal(game.headers.Result, stored)
    assert.ok(exportPdn(game).endsWith(`23-19 ${stored}`))
  }
  assert.equal(normalizeResult('toString'), '*')
})

test('a FEN setup, White to move, numbers its first move with an ellipsis', () => {
  const fen = 'W:W27,K32:B8,15,16,23,24'
  // Shorthand that names one capture is written out in full.
  const game = importPdn(`[SetUp "1"]\n[FEN "${fen}"]\n\n1... 27x18x11x4 2. 16-19 32-27 *`)
  assert.deepEqual(mainline(game), ['27x18x11x4', '16-19', '32-27'])
  const text = exportPdn(game)
  assert.ok(text.includes(`[SetUp "1"]\n[FEN "${fen}"]`))
  assert.ok(text.endsWith('\n\n1... 27x18x11x4 2. 16-19 32-27 *'))
  assert.equal(exportPdn(importPdn(text)), text)
  // The two ends alone fit two captures here.
  assert.throws(() => importPdn(`[FEN "${fen}"]\n\n1... 27x4 *`), /Invalid move: 27x4/)
  const shorthand = importPdn('[FEN "B:W6,7,15,16,22,23,24:B1,2,3"]\n\n1. 2x25 *')
  assert.deepEqual(mainline(shorthand), ['2x11x18x25'])
})

test('PDN import errors and edge cases', () => {
  assert.throws(() => importPdn(''), NoGame)
  assert.throws(() => importPdn('1. 11-15 22-18 2-0 1. 9-13'), /more than one game/)
  assert.throws(() => importPdn('1. 11-15 22-14 *'), /Invalid move: 22-14/)
  assert.throws(() => importPdn('(1. 11-15) *'), /starts before the first move/)
  assert.throws(() => importPdn('1. 11-15 23-19 (1... 22-18 *'), /bracket/)
  assert.throws(() => importPdn('[GameType "20"]\n\n1. 32-28 *'), /only American checkers/)
  assert.throws(() => importPdn('[FEN "B:W2:B9"]\n\n*'), /would have been crowned/)
  assert.throws(() => importPdn('hello'), NoGame)
  // A tag-like text inside a comment stays in the comment.
  const game = importPdn('1. 11-15 {see [Event "x"]} 23-19 *')
  assert.equal(game.headers.Event, undefined)
  assert.equal(game.nodes[game.nodes[game.rootId].children[0]].comment, 'see [Event "x"]')
  // A bare FEN starts a game from that position.
  const bare = importPdn('W:WK3,21:B1,K30')
  assert.equal(bare.nodes[bare.rootId].fen, 'W:WK3,21:B1,K30')
  assert.equal(
    exportPdn(bare),
    '[Black "Black"]\n[White "White"]\n[Result "*"]\n[GameType "21"]\n[SetUp "1"]\n[FEN "W:WK3,21:B1,K30"]\n\n*'
  )
})

test('games are built immutably and give the history for the game outcome', () => {
  const start = createCheckersGame()
  const one = addCheckersMove(start, '11-15')
  assert.equal(Object.keys(start.nodes).length, 1)
  assert.equal(one.nodes[one.currentId].move, '11-15')
  // Playing the same move again reuses the node.
  assert.equal(addCheckersMove({ ...one, currentId: one.rootId }, '11-15').currentId, one.currentId)
  assert.throws(() => addCheckersMove(start, '22-18'), /Illegal or ambiguous move/)

  let game = createCheckersGame('B:WK32,21:BK1,12')
  for (const move of ['1-6', '32-27', '6-1', '27-32', '1-6', '32-27', '6-1', '27-32'])
    game = addCheckersMove(game, move)
  const positions = gamePositions(game)
  assert.equal(positions.length, 9)
  assert.equal(toFen(positions[0]), 'B:W21,K32:BK1,12')
  assert.deepEqual(gameOutcome(positions[8], positions.slice(0, 8)), {
    kind: 'draw',
    reason: 'repetition'
  })
})

test('marked squares and arrows survive PDN export, with squares in two digits', () => {
  const text = '{[%csl Y09,R32]} 1. 11-15 {Best [%csl G18][%cal Y0914,B2218]} 1... 22-18 *'
  const game = importCheckers(text)
  const root = game.nodes[game.rootId]
  assert.deepEqual(root.arrows, [
    { from: '9', to: '9', color: DRAWING_COLORS.yellow },
    { from: '32', to: '32', color: DRAWING_COLORS.red }
  ])
  const first = game.nodes[root.children[0]]
  assert.equal(first.comment, 'Best')
  assert.deepEqual(first.arrows.at(-1), { from: '22', to: '18', color: DRAWING_COLORS.blue })
  assert.ok(exportCheckers(game).endsWith(text))
})
