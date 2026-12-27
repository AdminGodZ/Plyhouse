import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  GAMES,
  detectKind,
  gameKind,
  numberedLine,
  numberedMove,
  positionNumber,
  rulesFor,
  takeBackTarget,
  variationLabels
} from '../src/shared/games'
import { createGame, mainline, toLibraryEntry } from '../src/shared/game'
import { validateGame } from '../src/shared/validation'
import type { GameDocument } from '../src/shared/types'

const play = (game: GameDocument, ...moves: string[]): GameDocument =>
  moves.reduce((g, move) => rulesFor(g).play(g, move), game)

test('pasted text is recognised as chess or checkers', () => {
  assert.equal(detectKind('[Event "x"]\n[White "A"]\n\n1. e4 e5 2. Nf3 1-0'), 'chess')
  assert.equal(detectKind('1. e4 e5 2. Nf3 Nc6'), 'chess')
  assert.equal(detectKind('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), 'chess')
  assert.equal(detectKind('[White "A"]\n[Black "B"]\n\n1-0'), 'chess')
  assert.equal(
    detectKind('B:W21,22,23,24,25,26,27,28,29,30,31,32:B1,2,3,4,5,6,7,8,9,10,11,12'),
    'checkers'
  )
  assert.equal(
    detectKind('[Event "Club"]\n[White "A"]\n\n1. 11-15 23-19 2. 8-11 22-17 2-0'),
    'checkers'
  )
  assert.equal(detectKind('[GameType "21"]\n\n*'), 'checkers')
  assert.equal(detectKind('[FEN "W:W18:B14"]\n\n1. 18x9 *'), 'checkers')
  assert.equal(detectKind('1. 11-15 24-20 2. 15x24 28x19'), 'checkers')
})

test('a checkers study plays, numbers and round-trips its moves', () => {
  const game = play(GAMES.checkers.createGame(), '11-15', '23-19', '8-11', '22-17')
  assert.equal(gameKind(game), 'checkers')
  assert.deepEqual(
    mainline(game).map((node) => numberedMove(game, node.id)),
    ['1. 11-15', '1… 23-19', '2. 8-11', '2… 22-17']
  )
  assert.deepEqual(positionNumber(game, game.currentId), { number: 3, side: 'b' })
  assert.deepEqual(numberedLine(game, game.currentId, ['9-14', '17x10', '7x14']), [
    '3. 9-14',
    '17x10',
    '4. 7x14'
  ])
  const pdn = GAMES.checkers.exportText(game)
  const restored = GAMES.checkers.importText(pdn)
  assert.equal(restored.kind, 'checkers')
  assert.deepEqual(
    mainline(restored).map((node) => [node.uci, node.fen]),
    mainline(game).map((node) => [node.uci, node.fen])
  )
  assert.equal(validateGame(restored).kind, 'checkers')
  assert.equal(toLibraryEntry(restored).kind, 'checkers')
})

test('the library shows how a game ended, wherever it was left', () => {
  const game = GAMES.chess.importText('1. e4 e5 2. Nf3')
  const last = mainline(game).at(-1)!
  const left = { ...game, currentId: game.rootId }
  assert.equal(toLibraryEntry(left).fen, last.fen)
  assert.equal(toLibraryEntry(createGame()).fen, GAMES.chess.startFen)
})

test('a checkers setup with White to move numbers its first move as a reply', () => {
  const game = GAMES.checkers.createGame('W:W18,K30:B14,K3', 'Endgame')
  assert.deepEqual(positionNumber(game, game.rootId), { number: 1, side: 'w' })
  const after = play(game, '18x9')
  assert.equal(numberedMove(after, after.currentId), '1… 18x9')
})

test('chess keeps reading move numbers from the FEN', () => {
  const game = play(createGame(), 'e2e4', 'e5', 'Nf3')
  assert.deepEqual(
    mainline(game).map((node) => numberedMove(game, node.id)),
    ['1. e4', '1… e5', '2. Nf3']
  )
  assert.deepEqual(numberedLine(game, game.currentId, ['Nc6', 'Bb5']), ['2… Nc6', '3. Bb5'])
  assert.equal(gameKind(game), 'chess')
})

test('legal moves describe paths and captures for both games', () => {
  const jump = GAMES.checkers.legalMoves('B:W18,32:B14')
  assert.deepEqual(
    jump.map((move) => ({ id: move.id, path: move.path, captures: move.captures })),
    [{ id: '14x23', path: ['23'], captures: ['18'] }]
  )
  const double = GAMES.checkers.legalMoves('B:W18,27:B14')
  assert.deepEqual(
    double.map((move) => move.id),
    ['14x23x32']
  )
  assert.deepEqual(double[0].path, ['23', '32'])
  assert.equal(double[0].promotes, true)
  const chess = GAMES.chess.legalMoves('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1')
  const enPassant = chess.find((move) => move.id === 'e5d6')!
  assert.deepEqual(enPassant.captures, ['d5'])
})

test('game ends are reported in each game’s own terms', () => {
  const mated = play(createGame(), 'f3', 'e5', 'g4', 'Qh4#')
  assert.deepEqual(GAMES.chess.outcome(mated), {
    result: '0-1',
    reason: 'Black wins by checkmate'
  })
  const wiped = play(GAMES.checkers.createGame('B:W18:B14'), '14x23')
  assert.deepEqual(GAMES.checkers.outcome(wiped), {
    result: '2-0',
    reason: 'Black wins: no pieces left to move'
  })
  assert.equal(GAMES.checkers.outcome(GAMES.checkers.createGame()), null)
})

test('navigating identical boards on different lines preserves each repetition history', () => {
  const game = GAMES.chess.importText(
    '1. Nf3 (1. Nc3 Nc6 2. Nf3 Nf6 3. Ng1 Ng8 4. Nb1 Nb8) Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8 *'
  )
  const line = mainline(game)
  const other = lineOf(game, game.nodes[game.rootId].children[1]).at(-1)!
  assert.equal(game.nodes[other].fen, line[7].fen)
  const draw = { result: '1/2-1/2', reason: 'Draw by threefold repetition' }
  assert.deepEqual(GAMES.chess.outcome(game, line[7].id), draw)
  assert.equal(GAMES.chess.outcome(game, line[6].id), null)
  assert.equal(GAMES.chess.outcome(game, other), null)
  assert.deepEqual(GAMES.chess.outcome(game, line[7].id), draw)
  const fresh = play({ ...game, currentId: line[6].id }, 'Nc6')
  assert.equal(GAMES.chess.outcome(fresh), null)
  assert.deepEqual(GAMES.chess.outcome(fresh, line[7].id), draw)
  assert.equal(GAMES.chess.outcome(fresh, other), null)
  const fifty = createGame('7k/8/6K1/8/8/8/8/R7 w - - 100 70')
  assert.equal(GAMES.chess.outcome(fifty)?.reason, 'Draw by fifty-move rule')
  assert.deepEqual(GAMES.chess.outcome(structuredClone(game), line[7].id), draw)
})

test('long checkers variations keep their numbers and annotations when imported out of order', () => {
  const game = GAMES.checkers.importText(
    '[FEN "W:WK29,K30:BK3,K4"]\n\n29-25 (29-25 {same move}) (30-26 3-7) 3-7 25-29 7-3 ' +
      '29-25 3-7 25-29 7-3 '.repeat(249) +
      '*'
  )
  const moves = mainline(game)
  const root = game.nodes[game.rootId]
  assert.equal(root.children.length, 2)
  assert.equal(moves[0].comment, 'same move')
  assert.equal(numberedMove(game, moves.at(-1)!.id), '501. 7-3')
  assert.equal(numberedMove(game, root.children[1]), '1… 30-26')
  assert.equal(numberedMove(game, game.nodes[root.children[1]].children[0]), '2. 3-7')
  assert.equal(numberedMove(game, moves[2].id), '2… 25-29')
  assert.equal(GAMES.checkers.outcome(game, moves[7].id)?.reason, 'Draw by threefold repetition')
  assert.equal(GAMES.checkers.outcome(game, moves[3].id), null)
})

test('studies saved before the game layer still load as chess, unknown games do not', () => {
  const legacy = createGame()
  delete (legacy as { kind?: string }).kind
  assert.equal(validateGame(legacy).kind, undefined)
  assert.equal(rulesFor(legacy).kind, 'chess')
  assert.throws(() => validateGame({ ...legacy, kind: 'go' }), /Unknown game type/)
  const broken = GAMES.checkers.createGame()
  broken.nodes[broken.rootId].fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
  assert.throws(() => validateGame(broken))
})

test('one king each is a dead draw in checkers', () => {
  const game = GAMES.checkers.createGame('W:WK5:BK13')
  assert.deepEqual(GAMES.checkers.outcome(game), {
    result: '1-1',
    reason: 'Draw: one king each'
  })
  assert.equal(GAMES.checkers.outcome(GAMES.checkers.createGame('W:WK5,K6:BK13')), null)
  assert.equal(GAMES.checkers.outcome(GAMES.checkers.createGame('W:WK5:B13')), null)
})

/** The ids along a line from `from`, always taking the first child. */
function lineOf(game: GameDocument, from: string): string[] {
  const ids = [from]
  while (game.nodes[ids.at(-1)!].children.length) ids.push(game.nodes[ids.at(-1)!].children[0])
  return ids
}

test('variation moves carry move numbers where a move list writes them', () => {
  // 1. e4 e5 2. Nf3 d6 (2... Nc6 3. Bb5 a6 4. Ba4)
  let game = play(createGame(), 'e4', 'e5', 'Nf3', 'd6')
  const branch = game.nodes[game.currentId].parentId!
  game = play({ ...game, currentId: branch }, 'Nc6', 'Bb5', 'a6', 'Ba4')
  const variation = lineOf(game, game.nodes[branch].children[1])
  assert.deepEqual(variationLabels(game, variation), ['2… Nc6', '3. Bb5', 'a6', '4. Ba4'])
  // A reply that follows a nested variation (3... Nf6) is numbered again.
  const bb5 = variation[1]
  game = play({ ...game, currentId: bb5 }, 'Nf6')
  assert.deepEqual(variationLabels(game, variation, new Set([bb5])), [
    '2… Nc6',
    '3. Bb5',
    '3… a6',
    '4. Ba4'
  ])

  // Checkers: Black starts each move number. 1. 11-15 23-19 (1... 22-18 2. 15x22 25x18)
  let checkers = play(GAMES.checkers.createGame(), '11-15', '23-19')
  const reply = checkers.nodes[checkers.currentId].parentId!
  checkers = play({ ...checkers, currentId: reply }, '22-18', '15x22', '25x18')
  assert.deepEqual(variationLabels(checkers, lineOf(checkers, checkers.nodes[reply].children[1])), [
    '1… 22-18',
    '2. 15x22',
    '25x18'
  ])
})

test('a take-back returns to the person’s turn in both games', () => {
  // Chess, the person plays White against an engine: 1. e4 e5 2. Nf3 takes back to before Nf3.
  const chess = play(createGame(), 'e4', 'e5', 'Nf3')
  const [, , nf3] = mainline(chess)
  assert.equal(takeBackTarget(chess, 'w'), nf3.id)
  // After the engine's reply, the reply goes too.
  const replied = play(chess, 'Nc6')
  assert.equal(takeBackTarget(replied, 'w'), nf3.id)

  // Checkers, the person plays White (Black moves first): 1. 11-15 22-18 2. 15x22.
  const checkers = play(GAMES.checkers.createGame(), '11-15', '22-18', '15x22')
  const [, reply] = mainline(checkers)
  assert.equal(takeBackTarget(checkers, 'w'), reply.id)
  // Only the engine has moved: nothing of the person's to take back.
  assert.equal(takeBackTarget(play(GAMES.checkers.createGame(), '11-15'), 'w'), null)
  // Between two people, the last move.
  assert.equal(takeBackTarget(checkers, null), checkers.currentId)
})
