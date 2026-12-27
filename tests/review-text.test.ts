import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changeText, givenAwayText } from '../src/renderer/src/lib/quality'
import { movesText, resultText } from '../src/renderer/src/lib/study-text'
import { formatDate } from '../src/renderer/src/lib/utils'
import type { Classification, EngineLine, GameDocument, MoveReview } from '../src/shared/types'

const line = (cp: number, mate: number | null = null): EngineLine =>
  ({ cp, mate, pv: [] }) as unknown as EngineLine

test('a reviewed move says what it changed', () => {
  assert.equal(changeText(line(30), line(-150), 'chess'), 'White went from +0.3 to −1.5.')
  assert.equal(changeText(line(30), line(32), 'chess'), '')
  assert.equal(changeText(line(30), line(10000, 3), 'chess'), 'White now has mate in 3.')
  assert.equal(changeText(line(10000, 4), line(10000, 3), 'chess'), 'White still has mate in 3.')
  assert.equal(changeText(line(-10000, -2), line(-300), 'chess'), 'Black had mate in 2.')
  assert.equal(changeText(line(10000, 1), line(10000, 0), 'chess'), '')
  assert.equal(changeText(line(-738), line(-10000, -7), 'checkers'), 'Black now has a win in 7.')
})

test('a bad checkers move says what it gave away', () => {
  const fen = 'W:W17,20,22,25,28,32:BK26,3,5,6,7,12,15,19,23'
  const game = {
    kind: 'checkers',
    nodes: { start: { id: 'start', fen }, move: { id: 'move', parentId: 'start', uci: '17-14' } }
  } as unknown as GameDocument
  const text = (classification: Classification): string =>
    givenAwayText(game, {
      nodeId: 'move',
      classification,
      before: { ...line(-738), pv: ['20-16', '26-30'] },
      after: { ...line(-10000, -7), pv: ['26x17x10'] }
    } as unknown as MoveReview)
  assert.equal(text('mistake'), 'This gives away two pieces.')
  assert.equal(text('best'), '')
  assert.equal(givenAwayText({ ...game, kind: 'chess' }, { nodeId: 'move' } as MoveReview), '')
})

test('studies are described in few words', () => {
  assert.equal(movesText(0), 'Position')
  assert.equal(movesText(1), '1 move')
  assert.equal(movesText(5), '3 moves')
  assert.equal(resultText('chess', '1-0'), 'White won')
  assert.equal(resultText('chess', '*'), '')
})

test('dates name the last two days', () => {
  const now = new Date(2026, 11, 27, 0, 30)
  const on = (...date: [number, number, number, number]): string =>
    formatDate(new Date(...date).toISOString(), now)
  assert.equal(on(2026, 11, 27, 0), 'Today')
  assert.equal(on(2026, 11, 26, 23), 'Yesterday')
  assert.equal(on(2026, 11, 25, 23), 'Dec 25')
  assert.equal(on(2025, 11, 25, 12), 'Dec 25, 2025')
  assert.equal(formatDate('unknown', now), 'unknown')
})
