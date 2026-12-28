import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CHECKERS_SQUARES,
  CHESS_SQUARES,
  DRAWING_COLORS,
  colorFor,
  goneDrawings,
  readDrawings,
  shownDrawings,
  toggleDrawing,
  writeDrawings
} from '../src/shared/drawings'
import type { Arrow } from '../src/shared/types'

const { yellow, red, green, blue } = DRAWING_COLORS

test('drawing the same again takes it away, and another color replaces it', () => {
  const mark = { from: 'e4', to: 'e4', color: yellow }
  const arrow = { from: 'e4', to: 'd5', color: yellow }
  const both = toggleDrawing(toggleDrawing([], mark), arrow)
  assert.deepEqual(both, [mark, arrow])
  assert.deepEqual(toggleDrawing(both, mark), [arrow])
  assert.deepEqual(toggleDrawing(both, { ...mark, color: red }), [arrow, { ...mark, color: red }])
  // An older study may hold another shade of the same color, or none.
  assert.deepEqual(toggleDrawing([{ ...arrow, color: '#ca8a04' }], arrow), [])
  assert.deepEqual(toggleDrawing([{ from: 'e4', to: 'd5' }], arrow), [])
  // The other way round it is another arrow.
  assert.equal(toggleDrawing(both, { from: 'd5', to: 'e4', color: yellow }).length, 3)
})

test('the board shows each place once, and what has just gone while it fades', () => {
  const mark = { from: 'e4', to: 'e4', color: red }
  const arrow = { from: 'e4', to: 'd5', color: yellow }
  const seen = (drawings: Arrow[], gone?: Arrow[]): string[] =>
    shownDrawings(drawings, gone).map(
      ({ from, to, color, leaving }) => `${from}${to} ${color}${leaving ? ' leaving' : ''}`
    )
  // An older study may hold another shade of the same color.
  assert.deepEqual(seen([mark, arrow, { ...mark, color: '#2563eb' }]), [
    `e4e4 ${blue}`,
    `e4d5 ${yellow}`
  ])
  assert.deepEqual(goneDrawings([mark, arrow], [arrow]), [mark])
  assert.deepEqual(goneDrawings([mark], [{ ...mark, color: blue }]), [])
  assert.deepEqual(seen([arrow], [mark]), [`e4e4 ${red} leaving`, `e4d5 ${yellow}`])
  // Drawn again before it has faded.
  assert.deepEqual(seen([mark], [mark]), [`e4e4 ${red}`])
})

test('Shift, Alt and both choose the color, and marks are red where arrows are yellow', () => {
  const colors = (isMark: boolean): string[] =>
    [
      { shiftKey: false, altKey: false },
      { shiftKey: true, altKey: false },
      { shiftKey: false, altKey: true },
      { shiftKey: true, altKey: true }
    ].map((keys) => colorFor(keys, isMark))
  assert.deepEqual(colors(false), [yellow, red, green, blue])
  assert.deepEqual(colors(true), [red, yellow, green, blue])
})

test('only drawings on real squares are read, and the other text stays', () => {
  const { text, drawings } = readDrawings(
    'A plan [%csl Ge4,Xe5,Gz9,Ge4d5][%cal Ge2e4,Re2] [%clk 0:01:00]',
    CHESS_SQUARES
  )
  assert.equal(text, 'A plan  [%clk 0:01:00]')
  assert.deepEqual(drawings, [
    { from: 'e4', to: 'e4', color: green },
    { from: 'e2', to: 'e4', color: green }
  ])
  assert.deepEqual(readDrawings('[%csl G33,G00,G32]', CHECKERS_SQUARES).drawings, [
    { from: '32', to: '32', color: green }
  ])
  assert.equal(writeDrawings([], CHESS_SQUARES), '')
  assert.equal(writeDrawings([{ from: 'z9', to: 'e4' }], CHESS_SQUARES), '')
})
