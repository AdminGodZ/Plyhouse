import type { Arrow } from './types'

export const DRAWING_COLORS = {
  yellow: '#e3a83c',
  red: '#d4563a',
  green: '#4f9a6a',
  blue: '#4a86c5'
}

/** The letters that game files use. */
const COLORS: Record<string, string> = {
  Y: DRAWING_COLORS.yellow,
  R: DRAWING_COLORS.red,
  G: DRAWING_COLORS.green,
  B: DRAWING_COLORS.blue
}
/** What older studies hold. */
const OLD_COLORS: Record<string, string> = {
  '#ca8a04': 'Y',
  yellow: 'Y',
  '#dc2626': 'R',
  red: 'R',
  '#15803d': 'G',
  green: 'G',
  '#2563eb': 'B',
  blue: 'B'
}

const letterOf = (color = DRAWING_COLORS.yellow): string =>
  Object.keys(COLORS).find((letter) => COLORS[letter] === color) ?? OLD_COLORS[color] ?? 'G'

/** The color a drawing is shown in, also when an older study named another shade of it. */
const drawingColor = (drawing: Arrow): string => COLORS[letterOf(drawing.color)]

/**
 * The color that the keys choose. Arrows are yellow and marks are red, because a yellow square looks
 * like the last move. Shift swaps the two, Alt is green, and both together are blue.
 */
export function colorFor(keys: { shiftKey: boolean; altKey: boolean }, isMark: boolean): string {
  if (keys.altKey) return keys.shiftKey ? DRAWING_COLORS.blue : DRAWING_COLORS.green
  return keys.shiftKey === isMark ? DRAWING_COLORS.yellow : DRAWING_COLORS.red
}

const samePlace = (a: Arrow, b: Arrow): boolean => a.from === b.from && a.to === b.to

/** Whether the same drawing is there in the same color, so that drawing it again takes it away. */
const isDrawn = (drawings: Arrow[], drawing: Arrow): boolean =>
  drawings.some((old) => samePlace(old, drawing) && drawingColor(old) === drawingColor(drawing))

/** Adds a drawing. Drawn again, it goes away; drawn in another color, it changes its color. */
export function toggleDrawing(drawings: Arrow[], drawing: Arrow): Arrow[] {
  const others = drawings.filter((old) => !samePlace(old, drawing))
  return isDrawn(drawings, drawing) ? others : [...others, drawing]
}

/** A drawing as the board shows it. One that has just gone is `leaving`, while it fades. */
export interface ShownDrawing extends Arrow {
  color: string
  leaving: boolean
}

/** What the board shows. Files can hold a drawing twice, boards don't. */
export function shownDrawings(drawings: Arrow[], gone: Arrow[] = []): ShownDrawing[] {
  const show = (drawing: Arrow, leaving: boolean): [string, ShownDrawing] => [
    `${drawing.from}-${drawing.to}`,
    { ...drawing, color: drawingColor(drawing), leaving }
  ]
  const places = new Map([
    ...gone.map((drawing) => show(drawing, true)),
    ...drawings.map((drawing) => show(drawing, false))
  ])
  return [...places.values()]
}

/** The drawings that are no longer on the board. One in another color is still there. */
export const goneDrawings = (before: Arrow[], now: Arrow[]): Arrow[] =>
  before.filter((old) => !now.some((drawing) => samePlace(old, drawing)))

/** How a game's files write its squares: `e4`, or `09` for square 9 of checkers. */
export interface SquareNames {
  pattern: RegExp
  read(name: string): string
  write(square: string): string
}
export const CHESS_SQUARES: SquareNames = {
  pattern: /^[a-h][1-8]$/,
  read: (name) => name,
  write: (square) => square
}
export const CHECKERS_SQUARES: SquareNames = {
  pattern: /^(?:0[1-9]|[12]\d|3[0-2])$/,
  read: (name) => String(Number(name)),
  write: (square) => square.padStart(2, '0')
}

/**
 * Takes the drawings out of a comment in a game file: `[%csl Gd4,Rd5]` marks squares and
 * `[%cal Ye2e4]` draws arrows, as Lichess and Chess.com write them.
 */
export function readDrawings(
  comment: string,
  squares: SquareNames
): { text: string; drawings: Arrow[] } {
  const drawings: Arrow[] = []
  const text = comment
    .replace(/\[%c([sa])l\s([^\][]*)\]/g, (_, kind: string, list: string) => {
      for (const entry of list.split(',')) {
        const [, letter, from, to = from] = entry.trim().match(/^([GRBY])(..)(..)?$/) ?? []
        if (!letter || (kind === 's') !== (from === to)) continue
        if (![from, to].every((name) => squares.pattern.test(name))) continue
        drawings.push({ from: squares.read(from), to: squares.read(to), color: COLORS[letter] })
      }
      return ''
    })
    .trim()
  return { text, drawings }
}

/** The drawings as a comment in a game file holds them, or nothing. */
export function writeDrawings(drawings: Arrow[], squares: SquareNames): string {
  const marks: string[] = []
  const arrows: string[] = []
  for (const { from, to, color } of drawings) {
    const names = [from, to].map(squares.write)
    if (!names.every((name) => squares.pattern.test(name))) continue
    if (from === to) marks.push(letterOf(color) + names[0])
    else arrows.push(letterOf(color) + names.join(''))
  }
  return (
    (marks.length ? `[%csl ${marks.join(',')}]` : '') +
    (arrows.length ? `[%cal ${arrows.join(',')}]` : '')
  )
}
