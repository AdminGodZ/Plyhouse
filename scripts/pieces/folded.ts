/** Folded: straight folds and five tones of one paper. */
import { polygon, type PieceSet, type PieceType, type Point } from './outline'

type Face = [tone: number, points: Point[]]

export const COLORS = {
  w: {
    tones: ['#fff', '#f3efe9', '#e0dad1', '#cbc3b8', '#b3aa9e'],
    edge: '#4b453e',
    eye: '#4b453e'
  },
  b: {
    tones: ['#625f68', '#4a474f', '#38363c', '#29272c', '#1b1a1d'],
    edge: '#0c0b0d',
    eye: '#e8e6e2'
  }
}

/** A face on the left and its mirror image, which lies in the shade. */
const pair = (left: number, right: number, ...points: Point[]): Face[] => [
  [left, points],
  [right, points.map(([x, y]) => [100 - x, y])]
]
const foot = (half: number): Face[] => [
  ...pair(2, 4, [50, 78], [56 - half, 78], [50 - half, 90], [50, 90]),
  ...pair(0, 2, [50, 72], [59 - half, 72], [56 - half, 78], [50, 78])
]
const FACES: Record<PieceType, Face[]> = {
  p: [
    ...pair(1, 3, [50, 47], [44, 47], [36, 72], [50, 72]),
    ...foot(23),
    ...pair(2, 4, [50, 40], [39.5, 40], [44, 47], [50, 47]),
    ...pair(0, 1, [50, 19], [41, 22.5], [37, 31.5], [50, 31.5]),
    ...pair(1, 3, [50, 31.5], [37, 31.5], [41, 40], [50, 40]),
    ...pair(0, 2, [50, 43], [36, 45.5], [50, 50])
  ],
  r: [
    ...pair(1, 3, [50, 40], [37, 40], [33.5, 72], [50, 72]),
    ...foot(26),
    ...pair(0, 2, [50, 28], [44, 28], [44, 20], [50, 20]),
    ...pair(0, 2, [38, 28], [30, 28], [30, 20], [38, 20]),
    ...pair(0, 2, [50, 28], [30, 28], [30, 34], [50, 34]),
    ...pair(2, 4, [50, 34], [30, 34], [37, 42], [50, 42])
  ],
  n: [
    [
      0,
      [
        [50, 12],
        [44, 24],
        [54, 27]
      ]
    ],
    [
      2,
      [
        [50, 12],
        [54, 27],
        [60, 25]
      ]
    ],
    [
      0,
      [
        [44, 24],
        [33, 33],
        [44, 44],
        [54, 27]
      ]
    ],
    [
      1,
      [
        [33, 33],
        [19, 52],
        [33, 52],
        [44, 44]
      ]
    ],
    [
      2,
      [
        [19, 52],
        [23, 61],
        [33, 59],
        [33, 52]
      ]
    ],
    [
      3,
      [
        [33, 52],
        [33, 59],
        [46, 53],
        [44, 44]
      ]
    ],
    [
      1,
      [
        [54, 27],
        [44, 44],
        [46, 53],
        [58, 50]
      ]
    ],
    [
      2,
      [
        [60, 25],
        [54, 27],
        [58, 50],
        [71, 44]
      ]
    ],
    [
      0,
      [
        [46, 53],
        [32, 72],
        [50, 72],
        [58, 50]
      ]
    ],
    [
      3,
      [
        [71, 44],
        [58, 50],
        [50, 72],
        [67, 72]
      ]
    ],
    ...foot(26)
  ],
  b: [
    ...pair(1, 3, [50, 54], [43, 54], [35, 72], [50, 72]),
    ...foot(25),
    ...pair(0, 2, [50, 16], [37, 38], [50, 44]),
    ...pair(1, 4, [37, 38], [39, 50], [50, 44]),
    ...pair(2, 3, [50, 44], [39, 50], [50, 54]),
    ...pair(0, 2, [50, 50], [38, 54], [50, 58]),
    ...pair(0, 2, [50, 8], [45.5, 13], [50, 18])
  ],
  q: [
    ...pair(1, 3, [50, 54], [41, 54], [33, 72], [50, 72]),
    ...foot(28),
    ...pair(0, 2, [50, 13], [42, 30], [50, 52]),
    ...pair(1, 3, [33.5, 16.5], [42, 30], [50, 52], [38, 52]),
    ...pair(0, 4, [33.5, 16.5], [29, 32.5], [38, 52]),
    ...pair(2, 3, [18.5, 24], [29, 32.5], [38, 52]),
    ...pair(1, 3, [50, 52], [35, 52], [38, 58], [50, 58])
  ],
  k: [
    ...pair(1, 3, [50, 54], [41, 54], [33, 72], [50, 72]),
    ...foot(28),
    ...pair(0, 2, [50, 6], [46, 9], [46, 13], [41, 13], [41, 20], [46, 20], [46, 28], [50, 28]),
    ...pair(0, 2, [50, 26], [38, 28], [50, 52]),
    ...pair(1, 3, [38, 28], [25, 34], [38, 52], [50, 52]),
    ...pair(1, 3, [50, 52], [35, 52], [38, 58], [50, 58])
  ]
}

export const folded: PieceSet = {
  viewBox: '4 3.2 92 92',
  draw(type, color) {
    const { tones, edge, eye } = COLORS[color]
    const faces = FACES[type].map(([tone, points]) => [tones[tone], polygon(points)])
    const whole = faces.map(([, d]) => d).join('')
    return (
      `<g stroke-linejoin="round">` +
      // Black needs a light edge on dark squares.
      (color === 'b'
        ? `<path d="${whole}" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="4.8"/>`
        : '') +
      `<path d="${whole}" fill="${edge}" stroke="${edge}" stroke-width="3.2"/>` +
      // A thin line in its own color closes the hairline gap between two faces.
      `<g stroke-width=".5">${faces.map(([tone, d]) => `<path d="${d}" fill="${tone}" stroke="${tone}"/>`).join('')}</g></g>` +
      (type === 'n' ? `<path d="M38 35L43.5 34L41.5 38.5Z" fill="${eye}"/>` : '')
    )
  }
}
