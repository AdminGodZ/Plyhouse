import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  applyMove,
  gameOutcome,
  legalMoves,
  NO_PROGRESS_PLIES,
  parseFen,
  parseMove,
  pieceAt,
  reversiblePlies,
  START_FEN,
  startPosition,
  toFen,
  type CheckersPosition
} from '../src/shared/games/checkers'

test('the start position has Black on 1-12 to move and White on 21-32', () => {
  const position = startPosition()
  assert.equal(position.turn, 'black')
  assert.equal(toFen(position), START_FEN)
  assert.deepEqual(pieceAt(position, 12), { color: 'black', king: false })
  assert.equal(pieceAt(position, 13), null)
  assert.deepEqual(pieceAt(position, 21), { color: 'white', king: false })
})

test('FEN reading accepts what Regicide accepts and writes its canonical form', () => {
  assert.equal(toFen(parseFen('B:W21-32:B1-12')), START_FEN)
  assert.equal(toFen(parseFen(' w : bk30, 1 :wK3,21 ')), 'W:WK3,21:B1,K30')
  assert.equal(toFen(parseFen('W:WK1-3:B9.')), 'W:WK1,K2,K3:B9')
  assert.equal(toFen(parseFen('B:W:B5')), 'B:W:B5')
  assert.equal(toFen(parseFen('W:W29,K4:BK32,1')), 'W:WK4,29:B1,K32')
})

test('FEN reading rejects malformed and impossible positions', () => {
  const invalid = {
    'X:W21:B1': /side to move/,
    'B:W0:B1': /1 to 32/,
    'B:W33:B1': /1 to 32/,
    'B:W21-20:B1': /1 to 32/,
    'B:W21,22,21:B1': /listed twice/,
    'B:W21:B21': /listed twice/,
    'B:W2:B9': /white man on square 2/,
    'B:W21:B30': /black man on square 30/,
    'B:WK1-13:B20': /13 pieces/,
    'B:W21:Bx1': /cannot read/,
    'B:W21:Q1': /must start with B or W/
  }
  for (const [fen, message] of Object.entries(invalid)) assert.throws(() => parseFen(fen), message)
})

test('moves report their path, captures in jump order, crowning and text', () => {
  const position = parseFen('W:W10,K32:B7,8,27')
  assert.deepEqual(legalMoves(position), [
    { from: 32, to: 23, path: [32, 23], captures: [27], crowns: false, text: '32x23' },
    // The man is crowned on 3 and stops there, though a king could jump on over 8.
    { from: 10, to: 3, path: [10, 3], captures: [7], crowns: true, text: '10x3' }
  ])
  const crowning = parseFen('W:W6,22:B3')
  assert.deepEqual(
    legalMoves(crowning).map((m) => [m.text, m.crowns]),
    [
      ['22-17', false],
      ['6-1', true],
      ['22-18', false],
      ['6-2', true]
    ]
  )
  const double = legalMoves(parseFen('W:W27,K32:B8,15,16,23,24'))
  assert.deepEqual(double[0].path, [27, 18, 11, 4])
  assert.deepEqual(double[0].captures, [23, 15, 8])
  assert.equal(double[0].crowns, true)
})

test('captures are compulsory and men only go forward', () => {
  // Black could step 14-17 or 14-18, but must take 22.
  assert.deepEqual(
    legalMoves(parseFen('B:W22:B14,18')).map((m) => m.text),
    ['18x25']
  )
  // A man cannot capture backwards; a king can.
  assert.deepEqual(
    legalMoves(parseFen('B:W14:B18')).map((m) => m.text),
    ['18-22', '18-23']
  )
  assert.deepEqual(
    legalMoves(parseFen('B:W14:BK18')).map((m) => m.text),
    ['18x9']
  )
})

test('move text: full paths, unambiguous shorthand and Regicide separators', () => {
  const twoRoutes = parseFen('W:W27,K32:B8,15,16,23,24')
  assert.equal(parseMove(twoRoutes, '27x18x11x4')?.text, '27x18x11x4')
  assert.equal(parseMove(twoRoutes, '27x20x11x4')?.text, '27x20x11x4')
  // Two captures go from 27 to 4: the ends alone are ambiguous.
  assert.equal(parseMove(twoRoutes, '27x4'), null)
  assert.equal(parseMove(twoRoutes, '27x18x4'), null)

  const kings = parseFen('B:W6,7,14,15,22,23,24,K31:B1,K18,K19')
  // Ends one jump apart read as that single jump (Regicide's exact reading) ...
  assert.equal(parseMove(kings, '19x28')?.text, '19x28')
  // ... and the longer capture between the same squares needs its full path.
  assert.equal(parseMove(kings, '19x10x17x26x19x28')?.text, '19x10x17x26x19x28')
  // Shorthand that only one capture fits; two captures end on 20.
  assert.equal(parseMove(kings, '18x20'), null)
  assert.equal(parseMove(kings, '18x27x20')?.text, '18x27x20')
  assert.equal(parseMove(kings, '1x26')?.text, '1x10x17x26')
  // A king's route through the same captures in another order names the same move.
  assert.equal(parseMove(kings, '19x26x17x10x3')?.text, '19x26x17x10x3')

  const start = startPosition()
  assert.equal(parseMove(start, '11-15')?.text, '11-15')
  assert.equal(parseMove(start, ' 11x15 ')?.text, '11-15')
  assert.equal(parseMove(start, '11:15')?.text, '11-15')
  for (const text of ['11-16x', '11--15', '11', '0-4', '11-33', '11-19', 'e3-d4', '22-18'])
    assert.equal(parseMove(start, text), null, text)
})

test('applying a move returns a new position and leaves the old one alone', () => {
  const start = startPosition()
  const after = applyMove(start, '11-15')
  assert.equal(toFen(start), START_FEN)
  assert.equal(after.turn, 'white')
  assert.equal(toFen(after), 'W:W21,22,23,24,25,26,27,28,29,30,31,32:B1,2,3,4,5,6,7,8,9,10,12,15')
  assert.throws(() => applyMove(start, '22-18'), /Illegal or ambiguous move: 22-18/)
  // A move object is matched by its ends and captured squares.
  const position = parseFen('W:W27,K32:B8,15,16,23,24')
  const moved = applyMove(position, {
    ...legalMoves(position)[1],
    captures: [8, 24, 16],
    path: [],
    text: ''
  })
  assert.equal(toFen(moved), 'B:WK4,K32:B15,23')
  // A king circuit back to its origin.
  assert.equal(toFen(applyMove(parseFen('B:W6,7,14,15:BK18'), '18x9x2x11x18')), 'W:W:BK18')
})

test('a side without moves loses: no pieces or all blocked', () => {
  assert.equal(gameOutcome(startPosition()), null)
  assert.deepEqual(gameOutcome(parseFen('B:W32:B28')), {
    kind: 'win',
    winner: 'white',
    reason: 'blocked'
  })
  assert.deepEqual(gameOutcome(parseFen('W:WK4:B8,11')), {
    kind: 'win',
    winner: 'black',
    reason: 'blocked'
  })
  assert.deepEqual(gameOutcome(parseFen('B:WK1:B')), {
    kind: 'win',
    winner: 'white',
    reason: 'no-pieces'
  })
})

/** Plays moves from a FEN, returning every position, the first one included. */
function line(fen: string, moves: string[]): CheckersPosition[] {
  const positions = [parseFen(fen)]
  for (const move of moves) positions.push(applyMove(positions[positions.length - 1], move))
  return positions
}

test('the third occurrence of a position since the last capture or man move is a draw', () => {
  const shuffle = ['1-6', '32-27', '6-1', '27-32']
  const positions = line('B:WK32,21:BK1,12', [...shuffle, ...shuffle])
  const at = (i: number): ReturnType<typeof gameOutcome> =>
    gameOutcome(positions[i], positions.slice(0, i))
  assert.equal(at(4), null)
  assert.deepEqual(at(8), { kind: 'draw', reason: 'repetition' })
  // Only king moves that capture nothing count; a man move starts the count again.
  const reset = line('B:WK32,21:BK1,12', [...shuffle, '12-16', '32-27'])
  assert.equal(reversiblePlies(reset[4], reset.slice(0, 4)), 4)
  assert.equal(reversiblePlies(reset[5], reset.slice(0, 5)), 0)
  assert.equal(reversiblePlies(reset[6], reset.slice(0, 6)), 1)
})

test('79 plies without a capture or man move draw the game, unless the mover is stuck', () => {
  assert.equal(NO_PROGRESS_PLIES, 79)
  // A walk of king moves without captures that never repeats a position (found depth first), so
  // only the ply count can end it.
  const positions = [parseFen('B:WK29,K30:BK3,K4')]
  const seen = new Set([toFen(positions[0])])
  const walk = (): boolean => {
    if (positions.length > NO_PROGRESS_PLIES) return true
    const current = positions[positions.length - 1]
    for (const move of legalMoves(current)) {
      const next = applyMove(current, move)
      if (move.captures.length || seen.has(toFen(next))) continue
      seen.add(toFen(next))
      positions.push(next)
      if (walk()) return true
      positions.pop()
    }
    return false
  }
  assert.ok(walk())
  const last = positions.length - 1
  assert.equal(reversiblePlies(positions[last], positions.slice(0, last)), 79)
  assert.equal(gameOutcome(positions[last - 1], positions.slice(0, last - 1)), null)
  assert.deepEqual(gameOutcome(positions[last], positions.slice(0, last)), {
    kind: 'draw',
    reason: 'no-progress'
  })
  // The count is checked after the no-moves rule.
  const stuck = parseFen('W:WK4:B8,11')
  const history = Array.from({ length: 80 }, (_, i) =>
    parseFen(`${i % 2 ? 'B' : 'W'}:WK${[1, 2, 3, 5, 6, 7, 9, 10][i % 8]}:B8,11`)
  )
  assert.equal(reversiblePlies(stuck, history), 80)
  assert.equal(gameOutcome(stuck, history)?.kind, 'win')
  // A capture resets the count.
  const capture = line('B:WK22,K30:BK18,K1', ['18x25'])
  assert.equal(reversiblePlies(capture[1], [...positions, capture[0]]), 0)
})
