import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateFen } from 'chess.js'
import { isOpeningPosition, packOpeningBook, unpackOpeningBook } from '../src/shared/opening-book'
import { OPENING_BOOK } from '../src/shared/opening-book-data'

test('the opening book opens to whole positions, and packs to the same again', () => {
  const positions = unpackOpeningBook(OPENING_BOOK)
  assert.equal(positions.size, 12042)
  for (const position of positions) assert.ok(validateFen(position + ' 0 1').ok, position)
  assert.deepEqual(packOpeningBook(positions), OPENING_BOOK)
  // 1. e4 e5 2. Nf3 Nc6 3. Bb5, and the same with the other side to move.
  const spanish = 'r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R'
  assert.equal(isOpeningPosition(spanish + ' b KQkq -'), true)
  assert.equal(isOpeningPosition(spanish + ' w KQkq -'), false)
})

test('a packed opening book keeps every part of a position', () => {
  const positions = new Set([
    '8/8/8/8/8/8/8/K6k w - -',
    '8/8/8/8/8/8/8/K6k b - -',
    '8/8/8/3pP3/8/8/8/K6k w - d6',
    'K6k/8/8/8/8/8/8/8 w - -'
  ])
  assert.deepEqual(unpackOpeningBook(packOpeningBook(positions)), positions)
})
