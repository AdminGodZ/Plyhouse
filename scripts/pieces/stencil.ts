/** Stencil: circles, straight lines and gaps that let the board through. */
import { ball, turned, type PieceSet, type PieceType } from './outline'

/** Half of an outline lies under the shape. Black only needs a hint of one, for dark squares. */
export const COLORS = {
  w: { fill: '#fff', edge: '#1f1f23', outline: 'stroke-width="3.2"' },
  b: { fill: '#1f1f23', edge: '#fff', outline: 'stroke-width="1.6" stroke-opacity=".55"' }
}

const foot = (half: number): string => turned([0, 78], [half - 3, 78], [half, 90], [0, 90])
const SHAPES: Record<PieceType, string[]> = {
  p: [ball(50, 34, 12.5), turned([0, 50], [8, 50], [17, 74], [0, 74]), foot(22)],
  r: [
    turned([0, 22], [5.5, 22], [5.5, 30], [11.5, 30], [11.5, 22], [21, 22], [21, 41], [0, 41]),
    turned([0, 45], [13.5, 45], [17, 74], [0, 74]),
    foot(24)
  ],
  n: [
    'M50 14L58.5 24A33 33 0 0 1 70 49V74H33C33 65 40 61 45.5 54H37.5L31 60.5H21.5L17.5 51.5L34 32C37 27.5 42 24.5 47 24Z',
    foot(24)
  ],
  b: [
    ball(50, 15.5, 4.6),
    'M50 23.5C41 30 35.5 37.5 35.5 45C35.5 48.5 36.5 51.5 38.5 54H61.5C63.5 51.5 64.5 48.5 64.5 45C64.5 42.5 63.9 40 62.8 37.5L53 47.5L50 44.5L60.7 33.7C58 30 54.3 26.6 50 23.5Z',
    turned([0, 58], [9, 58], [16.5, 74], [0, 74]),
    foot(24)
  ],
  q: [
    ball(50, 14.5, 4.6),
    turned([0, 24], [8.5, 39], [24.5, 22], [16, 54], [0, 54]),
    turned([0, 58], [12, 58], [18, 74], [0, 74]),
    foot(26)
  ],
  k: [
    'M46.5 9H53.5V14.5H59V21.5H53.5V27H46.5V21.5H41V14.5H46.5Z',
    turned([0, 31], [22.5, 31], [16, 54], [0, 54]),
    turned([0, 58], [12, 58], [18, 74], [0, 74]),
    foot(26)
  ]
}

export const stencil: PieceSet = {
  viewBox: '4 3.2 92 92',
  draw(type, color) {
    const { fill, edge, outline } = COLORS[color]
    const d = SHAPES[type].join('')
    return (
      `<path d="${d}" fill="none" stroke="${edge}" ${outline} stroke-linejoin="round"/><path d="${d}" fill="${fill}"/>` +
      (type === 'n' ? `<circle cx="45" cy="36" r="3" fill="${edge}"/>` : '')
    )
  }
}
