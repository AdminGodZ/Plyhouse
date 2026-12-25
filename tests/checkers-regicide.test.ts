import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  applyMove,
  legalMoves,
  parseFen,
  perft,
  startPosition,
  toFen
} from '../src/shared/games/checkers'

// Expected values come from the Regicide engine (github.com/AdminGodZ/Regicide), built
// from its current source (Regicide 0.2; the 0.1 build wrote captures by their two ends only).
// Regenerate or recheck them with:
//   node --import tsx scripts/compare-checkers-regicide.ts <regicide binary> 6 <FEN ...>
// which prints, for each FEN, the FEN Regicide reads back (`d`), its `moves` list, the FEN after
// each move (`position fen <FEN> moves <text>`, so Regicide also parsed our move text) and
// `perft 1..6`.

// Regicide `position startpos` + `perft N`. Depth 9 is 3963680 and depth 10 is 18391564 (too slow
// for the test run).
const START_PERFT = [7, 49, 302, 1469, 7361, 36768, 179740, 845931]

test('perft from the start position matches Regicide to depth 8', () => {
  const position = startPosition()
  assert.deepEqual(
    START_PERFT.map((_, i) => perft(position, i + 1)),
    START_PERFT
  )
})

test("start position moves come in Regicide's order", () => {
  // Regicide lists plain moves by direction, then by destination square in its bit order.
  assert.deepEqual(
    legalMoves(startPosition()).map((m) => m.text),
    ['9-13', '10-14', '11-15', '12-16', '9-14', '10-15', '11-16']
  )
})

interface Case {
  name: string
  fen: string
  moves: string[]
  after: string[]
  perft: number[]
}

const CASES: Case[] = [
  {
    name: 'king captures in all four directions',
    fen: 'B:W14,15,22,23:BK18',
    moves: ['18x9', '18x11', '18x25', '18x27'],
    after: ['W:W15,22,23:BK9', 'W:W14,22,23:BK11', 'W:W14,15,23:BK25', 'W:W14,15,22:BK27'],
    perft: [4, 24, 96, 458, 1205, 5822]
  },
  {
    name: 'men multi-jumps, branching',
    fen: 'B:W6,7,15,16,22,23,24:B1,2,3',
    moves: [
      '1x10x19x26',
      '1x10x19x28',
      '2x9',
      '2x11x18x25',
      '2x11x18x27',
      '2x11x20x27',
      '3x10x19x26',
      '3x10x19x28'
    ],
    after: [
      'W:W7,16,22,24:B2,3,26',
      'W:W7,16,22,23:B2,3,28',
      'W:W7,15,16,22,23,24:B1,3,9',
      'W:W6,16,23,24:B1,3,25',
      'W:W6,16,22,24:B1,3,27',
      'W:W6,15,22,23:B1,3,27',
      'W:W6,16,22,24:B1,2,26',
      'W:W6,16,22,23:B1,2,28'
    ],
    perft: [8, 56, 110, 595, 2785, 12933]
  },
  {
    name: 'crowning mid-jump ends the move (a king would go on 3x12)',
    fen: 'W:W10,K32:B7,8,27',
    moves: ['32x23', '10x3'],
    after: ['B:W10,K23:B7,8', 'B:WK3,K32:B8,27'],
    perft: [2, 4, 7, 18, 71, 205]
  },
  {
    name: 'two men captures with the same start and end squares',
    fen: 'W:W27,K32:B8,15,16,23,24',
    moves: ['27x18x11x4', '27x20x11x4'],
    after: ['B:WK4,K32:B16,24', 'B:WK4,K32:B15,23'],
    perft: [2, 8, 19, 45, 158, 467]
  },
  {
    name: 'king capturing round a circuit back to its origin (one move for both routes)',
    fen: 'B:W6,7,14,15:BK18',
    moves: ['18x9x2x11x18'],
    after: ['W:W:BK18'],
    perft: [1, 0, 0, 0, 0, 0]
  },
  {
    name: 'kings with circuits and captures sharing both ends',
    fen: 'B:W6,7,14,15,22,23,24,K31:B1,K18,K19',
    moves: [
      '18x9x2x11x18x25',
      '18x9x2x11x18x27x20',
      '18x25',
      '18x27x20',
      '19x10x3',
      '19x10x17x26x19x28',
      '19x26x17x10x3',
      '19x28',
      '1x10x17x26'
    ],
    after: [
      'W:W23,24,K31:B1,K19,K25',
      'W:W22,K31:B1,K19,K20',
      'W:W6,7,14,15,23,24,K31:B1,K19,K25',
      'W:W6,7,14,15,22,K31:B1,K19,K20',
      'W:W6,14,22,23,24,K31:B1,K3,K18',
      'W:W6,7,K31:B1,K18,K28',
      'W:W6,15,24,K31:B1,K3,K18',
      'W:W6,7,14,15,22,23,K31:B1,K18,K28',
      'W:W7,15,23,24,K31:BK18,K19,26'
    ],
    perft: [9, 45, 168, 833, 3826, 22027]
  },
  {
    name: 'king circuit continuing past its origin',
    fen: 'W:WK22:B9,10,17,18,25,26,K30',
    moves: ['22x13x6x15x22x29', '22x13x6x15x22x31', '22x29', '22x31'],
    after: [
      'B:WK29:B26,K30',
      'B:WK31:B25,K30',
      'B:WK29:B9,10,17,18,26,K30',
      'B:WK31:B9,10,17,18,25,K30'
    ],
    perft: [4, 24, 36, 123, 303, 1911]
  },
  {
    name: 'black men blocked',
    fen: 'B:W32:B28',
    moves: [],
    after: [],
    perft: [0, 0, 0, 0, 0, 0]
  },
  {
    name: 'white men blocked',
    fen: 'W:W5:B1',
    moves: [],
    after: [],
    perft: [0, 0, 0, 0, 0, 0]
  },
  {
    name: 'white king blocked',
    fen: 'W:WK4:B8,11',
    moves: [],
    after: [],
    perft: [0, 0, 0, 0, 0, 0]
  },
  {
    name: 'side to move has no pieces',
    fen: 'B:WK1:B',
    moves: [],
    after: [],
    perft: [0, 0, 0, 0, 0, 0]
  },
  {
    name: 'middlegame with kings on both sides',
    fen: 'W:WK2,K4,18,19,21,23,26,32:B5,6,9,10,12,K29',
    moves: ['32-27', '26-22', '18-14', '19-15', '32-28', '21-17', '18-15', '19-16', '4-8', '2-7'],
    after: [
      'B:WK2,K4,18,19,21,23,26,27:B5,6,9,10,12,K29',
      'B:WK2,K4,18,19,21,22,23,32:B5,6,9,10,12,K29',
      'B:WK2,K4,14,19,21,23,26,32:B5,6,9,10,12,K29',
      'B:WK2,K4,15,18,21,23,26,32:B5,6,9,10,12,K29',
      'B:WK2,K4,18,19,21,23,26,28:B5,6,9,10,12,K29',
      'B:WK2,K4,17,18,19,23,26,32:B5,6,9,10,12,K29',
      'B:WK2,K4,15,19,21,23,26,32:B5,6,9,10,12,K29',
      'B:WK2,K4,16,18,21,23,26,32:B5,6,9,10,12,K29',
      'B:WK2,K8,18,19,21,23,26,32:B5,6,9,10,12,K29',
      'B:WK4,K7,18,19,21,23,26,32:B5,6,9,10,12,K29'
    ],
    perft: [10, 45, 164, 750, 3492, 15162]
  }
]

for (const c of CASES)
  test(`matches Regicide: ${c.name} (${c.fen})`, () => {
    const position = parseFen(c.fen)
    assert.equal(toFen(position), c.fen)
    const moves = legalMoves(position)
    assert.deepEqual(
      moves.map((m) => m.text),
      c.moves
    )
    assert.deepEqual(
      moves.map((m) => toFen(applyMove(position, m))),
      c.after
    )
    assert.deepEqual(
      moves.map((m) => toFen(applyMove(position, m.text))),
      c.after
    )
    assert.deepEqual(
      c.perft.map((_, i) => perft(position, i + 1)),
      c.perft
    )
  })
