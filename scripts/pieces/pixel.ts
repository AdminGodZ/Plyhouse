/** Pixel: 32 × 32 dots, set row by row and lit from the left like the figures of an old console. */
import type { PieceSet, PieceType } from './outline'

export const SIZE = 32
export const COLORS = {
  w: { lit: '#75606a', line: '#33283a', tones: ['#fffdf6', '#f3e8d2', '#d8c3a5', '#ab9182'] },
  b: { lit: '#17141c', line: '#0b090e', tones: ['#8f879a', '#4f4959', '#332e3b', '#211d28'] }
}

/**
 * The rows of a symmetric piece from top to bottom. A number is half the width of a row. After it,
 * `s` puts the row in the shadow of the one above, `r` makes it a ring that catches the light and `o`
 * a part of the pawn's round head. Other rows draw their left half, `x` for each dot.
 */
const foot = (half: number): string[] => [`${half - 1}r`, `${half}s`, `${half}`, `${half}`]
const words = (rows: string): string[] => rows.split(' ')
const ROWS: Record<Exclude<PieceType, 'n'>, string[]> = {
  p: [...words('2o 3o 4o 4o 4o 4o 3o 2o 5r 2s 2 2 3 3 3 4 5'), ...foot(7)],
  r: [...words('xx..xx xx..xx xxxxxx xxxxxx 6 5s 6r 4s 4 4 4 4 4 4 4 5 5 6'), ...foot(8)],
  b: [...words('1 2 2 1s 2 3 4 4 5 5 4 4 3 5r 2s 3 3 3 3 3 4 5'), ...foot(8)],
  q: [
    ...words(
      '1 2 2 1s x...x...x xx..xx..x xxx.xxx.x 9 .xxxxxxxx .xxxxxxxx ..xxxxxxx ..xxxxxxx ...xxxxxx 7r 3s 3 3 3 3 3 4 5 6'
    ),
    ...foot(9)
  ],
  k: [...words('1 1 3 3 1 1 1s 5 7 8 8s 8 7 6 6 7r 3s 3 3 3 3 3 4 5 6'), ...foot(9)]
}
/** The knight's head, with the tone of every dot. `#` is a dark line. */
const HEAD = [
  '.........0.........',
  '........00.........',
  '........0012.......',
  '.......000112......',
  '......00001#2......',
  '......000011#2.....',
  '.....00000111#2....',
  '.....0##00011#22...',
  '....00#000111#223..',
  '...0000000111#223..',
  '..00000000111#2233.',
  '.000000001111#2233.',
  '.000000011111#2233.',
  '.0#0000112#11#2233.',
  '.000000112#11#2233.',
  '.1##001122#12#2233.',
  '..1112#.00112#223..',
  '.......001112#223..',
  '.......001122#223..',
  '......0011122#23...',
  '.....00111222223...',
  '....001111222233...'
]
/** The cut in the bishop's hat. */
const CUT = [
  [19, 11],
  [18, 12],
  [18, 13],
  [17, 14]
]

type Dot = number | 'line' | undefined

/** The tone at a part of the way across a row: a bright band on the left, shadow on the right. */
function across(at: number, width: number): number {
  if (width < 4) return at < 0.5 ? 0 : 2
  if (at < 0.1 && width > 9) return 1
  return at < 0.4 ? 0 : at < 0.66 ? 1 : at < 0.88 ? 2 : 3
}

function turn(dots: Dot[][], rows: string[]): void {
  const top = SIZE - 1 - rows.length
  for (const [i, row] of rows.entries()) {
    const gaps = row.includes('x')
    const half = gaps ? row.length : parseInt(row)
    for (let x = 0; x < 2 * half; x++) {
      if (gaps && row[Math.min(x, 2 * half - 1 - x)] !== 'x') continue
      const at = (x + 0.5) / (2 * half)
      let tone = across(at, 2 * half)
      if (row.endsWith('s')) tone = Math.min(3, tone + 1)
      if (row.endsWith('r')) tone = at < 0.6 ? 0 : at < 0.85 ? 1 : 2
      if (row.endsWith('o')) {
        const fromLight = Math.hypot((x - half + 0.5) / 4 + 0.36, (i - 3.5) / 4 + 0.4)
        tone = fromLight < 0.5 ? 0 : fromLight < 1.05 ? 1 : fromLight < 1.4 ? 2 : 3
      }
      dots[top + i][SIZE / 2 - half + x] = tone
    }
  }
}

function setDots(type: PieceType): Dot[][] {
  const dots = Array.from({ length: SIZE }, () => Array<Dot>(SIZE).fill(undefined))
  if (type !== 'n') turn(dots, ROWS[type])
  else {
    for (const [y, row] of HEAD.entries())
      for (const [x, dot] of [...row].entries())
        if (dot !== '.') dots[y + 5][x + 6] = dot === '#' ? 'line' : +dot
    turn(dots, foot(8))
  }
  if (type === 'b') for (const [x, y] of CUT) dots[y][x] = 'line'
  return dots
}

/** Rectangles that cover every dot of one color, as one path. */
function rectangles(colors: (string | undefined)[][], color: string): string {
  const left = colors.map((row) => row.map((dot) => dot === color))
  let d = ''
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      if (!left[y][x]) continue
      let [width, height] = [1, 1]
      while (left[y][x + width]) width++
      const fits = (row: boolean[] | undefined): boolean =>
        !!row && row.slice(x, x + width).every(Boolean) && !row[x - 1] && !row[x + width]
      while (fits(left[y + height])) height++
      for (let row = y; row < y + height; row++) left[row].fill(false, x, x + width)
      d += `M${x} ${y}h${width}v${height}h${-width}z`
    }
  return d
}

/** The dots in their colors and an outline, which is softer where the light comes from. */
export function picture(
  dots: (string | undefined)[][],
  { lit, line }: { lit: string; line: string },
  tones: string[]
): string {
  const colors = dots.map((row, y) =>
    row.map((dot, x) => {
      const filled = (dx: number, dy: number): boolean => !!dots[y + dy]?.[x + dx]
      if (dot) return dot
      if (filled(-1, 0) || filled(0, -1)) return line
      if (filled(1, 0) || filled(0, 1)) return x < SIZE / 2 ? lit : line
      return undefined
    })
  )
  const paths = [lit, line, ...tones].map(
    (color) => `<path fill="${color}" d="${rectangles(colors, color)}"/>`
  )
  return `<g shape-rendering="crispEdges">${paths.join('')}</g>`
}

export const pixel: PieceSet = {
  // Three units per dot in a square of 100, with the same foot line as the other sets.
  viewBox: '-.67 -.33 33.33 33.33',
  draw(type, color) {
    const { tones, line } = COLORS[color]
    const dots = setDots(type).map((row) =>
      row.map((dot) => (typeof dot === 'number' ? tones[dot] : dot && line))
    )
    return picture(dots, COLORS[color], tones)
  }
}
