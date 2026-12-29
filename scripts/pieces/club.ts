/** Club: a firm outline, flat color and one shade on the right. */
import { ball, bar, turned, type PieceSet, type PieceType } from './outline'

export const COLORS = {
  w: { fill: '#fbf9f5', shade: '#ddd6cb', edge: '#2a282b', line: '#2a282b' },
  b: { fill: '#3b393f', shade: '#28262b', edge: '#0e0d10', line: '#e9e5de' }
}

const foot = (half: number): string[] => [
  turned([0, 74], [half - 7.5, 74], [half - 7, 78, half - 5, 80, half - 3, 82], [0, 82]),
  bar(half, 81.5, 90.5, 3.4)
]

interface Shape {
  /** From back to front. */
  parts: string[]
  lines?: string
  dots?: [x: number, y: number, r: number][]
}
const SHAPES: Record<PieceType, Shape> = {
  p: {
    parts: [
      turned([0, 46], [6.5, 46], [7, 60, 11, 69, 15, 75], [0, 75]),
      ...foot(23),
      bar(13.5, 42, 48.5, 3.2),
      ball(50, 31.5, 11.5)
    ]
  },
  r: {
    parts: [
      turned([0, 40], [13.5, 40], [13.5, 56, 15.5, 67, 18.5, 75], [0, 75]),
      ...foot(26),
      turned(
        [0, 20.5],
        [4.8, 20.5],
        [4.8, 27.5],
        [11.8, 27.5],
        [11.8, 20.5],
        [21, 20.5],
        [20.5, 35],
        [20.5, 38, 17, 41, 13.5, 43],
        [0, 43]
      )
    ]
  },
  n: {
    parts: [
      'M69 76C73.5 55 70 36 55.5 26.5L52.5 14.5C48.5 16.5 45.6 19.6 44.6 23.4C38 26 34.4 30.4 32.4 36.2C30.2 41.6 25.6 45.4 22 50.2C19.4 53.8 20 58.6 23.4 60.8C26.4 62.8 29.4 62.2 32 60C34.8 57.8 38.4 57 43 56.4C41.6 62.4 34.4 66.4 32.4 76Z',
      ...foot(26)
    ],
    lines: 'M56.5 27.5C64 38 65.4 54 62 73M43 56.4C47.4 55 50.2 52 51.4 47.6',
    dots: [
      [41.6, 36.2, 2.3],
      [25.4, 53.4, 1.5]
    ]
  },
  b: {
    parts: [
      turned([0, 55], [6.5, 55], [7, 64, 12, 70, 17, 75], [0, 75]),
      ...foot(25),
      bar(14, 52, 58.5, 3.2),
      turned([0, 20.5], [6.5, 25.5, 14, 34, 14, 42.5], [14, 47, 11, 50.5, 8, 52.5], [0, 52.5]),
      ball(50, 16.5, 4.8)
    ],
    lines: 'M56.8 30.5L50.5 41'
  },
  q: {
    parts: [
      turned([0, 52], [9, 52], [9.5, 62, 14, 70, 19, 75], [0, 75]),
      ...foot(28),
      turned(
        [0, 20],
        [7, 36.5],
        [15.4, 22],
        [17.6, 38],
        [27.5, 27.5],
        [23, 40, 17, 46, 14.5, 52.5],
        [0, 52.5]
      ),
      bar(16.5, 50.5, 57, 3.2),
      ball(50, 16.4, 4.3),
      ball(34.4, 19, 3.8),
      ball(65.6, 19, 3.8),
      ball(22.2, 25.4, 3.6),
      ball(77.8, 25.4, 3.6)
    ]
  },
  k: {
    parts: [
      turned([0, 52], [9.5, 52], [10, 62, 14, 70, 19, 75], [0, 75]),
      ...foot(28),
      'M47 8.5h6v5.6h5.8v6H53V28h-6v-7.9h-5.8v-6H47Z',
      turned(
        [0, 26.5],
        [6, 26.5, 9, 28.5, 10.5, 30],
        [17, 26, 25, 29.5, 25, 37],
        [25, 44, 18, 47, 15, 52.5],
        [0, 52.5]
      ),
      bar(16.5, 50.5, 57, 3.2)
    ],
    lines: 'M50 48C50 40 46 33.5 40 30.5M50 48C50 40 54 33.5 60 30.5'
  }
}

export const club: PieceSet = {
  viewBox: '4 3.2 92 92',
  draw(type, color) {
    const { fill, shade, edge, line } = COLORS[color]
    const { parts, lines, dots = [] } = SHAPES[type]
    return (
      // Both stops in one place make an edge instead of a gradient.
      `<linearGradient id="a" gradientUnits="userSpaceOnUse" x1="0" x2="100" y1="0" y2="0"><stop offset=".57" stop-color="${fill}"/><stop offset=".57" stop-color="${shade}"/></linearGradient>` +
      `<g fill="url(#a)" stroke="${edge}" stroke-width="3" stroke-linejoin="round">${parts.map((d) => `<path d="${d}"/>`).join('')}</g>` +
      (lines
        ? `<path d="${lines}" fill="none" stroke="${line}" stroke-width="2.6" stroke-linecap="round"/>`
        : '') +
      (dots.length ? `<path d="${dots.map((dot) => ball(...dot)).join('')}" fill="${line}"/>` : '')
    )
  }
}
