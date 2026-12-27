import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changeText } from '../src/renderer/src/lib/quality'
import { movesText, resultText } from '../src/renderer/src/lib/study-text'
import { formatDate } from '../src/renderer/src/lib/utils'
import type { EngineLine } from '../src/shared/types'

const line = (cp: number, mate: number | null = null): EngineLine =>
  ({ cp, mate, pv: [] }) as unknown as EngineLine

test('a reviewed move says what it changed', () => {
  assert.equal(changeText(line(30), line(-150)), 'White went from +0.3 to −1.5.')
  assert.equal(changeText(line(30), line(32)), '')
  assert.equal(changeText(line(30), line(10000, 3)), 'White now has mate in 3.')
  assert.equal(changeText(line(10000, 4), line(10000, 3)), 'White still has mate in 3.')
  assert.equal(changeText(line(-10000, -2), line(-300)), 'Black had mate in 2.')
  assert.equal(changeText(line(10000, 1), line(10000, 0)), '')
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
