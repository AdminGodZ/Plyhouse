/** Plyhouse's own checkers pieces, seen from above and lit from the top left like its chess sets. */
import type { CheckersStyleId } from '../../src/shared/appearance'
import { COLORS as BOXWOOD } from './boxwood'
import { COLORS as CLUB } from './club'
import { COLORS as FOLDED } from './folded'
import { ball, polygon, type Color, type Point } from './outline'
import { COLORS as PIXEL, picture, SIZE } from './pixel'
import { COLORS as STENCIL } from './stencil'

export interface CheckersSet {
  viewBox: string
  draw: (color: Color, king: boolean) => string
}

const n = (value: number): number => +value.toFixed(2)
const polar = (radius: number, degrees: number, y = 50): Point => {
  const angle = (degrees * Math.PI) / 180
  return [n(50 + radius * Math.cos(angle)), n(y + radius * Math.sin(angle))]
}
const circle = (y: number, radius: number, rest: string): string =>
  `<circle cx="50" cy="${y}" r="${radius}" ${rest}/>`
const gradient = (id: string, stops: [offset: number, color: string][], way = ''): string =>
  `<linearGradient id="${id}"${way}>${stops.map(([offset, color]) => `<stop offset="${offset}" stop-color="${color}"/>`).join('')}</linearGradient>`
const from = (x1: number, y1: number, x2: number, y2: number): string =>
  ` gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"`
/** Towards the light a hollow is dark, so its gradient runs the other way. */
const TO_SHADE = from(20, 14, 82, 81)
const TO_LIGHT = from(78, 76, 22, 18)

/** The crown is engraved: light below and shade above make it look cut into the piece. */
const plain: CheckersSet = {
  viewBox: '0 0 100 100',
  draw(color, king) {
    const black = color === 'b'
    const crown = (fill: string, down = 0): string =>
      `<path fill="${fill}" transform="translate(50 ${n(48 + down)})" d="M-18 9L-21 -8L-10 0L0 -15L10 0L21 -8L18 9ZM-16 11H16a2 2 0 0 1 0 4H-16a2 2 0 0 1 0 -4Z"/>`
    let out =
      circle(54, 42, `fill="${black ? '#0d0d0d' : '#b9ae98'}"`) +
      circle(48, 42, `fill="${black ? '#2b2b2b' : '#efe8da'}"`) +
      circle(48, 30, `fill="none" stroke="${black ? '#454545' : '#d9cfbb'}" stroke-width="3"`) +
      `<ellipse cx="38" cy="31" rx="17" ry="8" fill="#fff" fill-opacity="${black ? 0.14 : 0.7}"/>`
    if (king && black)
      // On black the cut is filled with a lighter gray: dark on dark would disappear.
      out +=
        `<linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a8a8a8"/><stop offset="1" stop-color="#6e6e6e"/></linearGradient>` +
        crown('rgb(255 255 255/.22)', 1.4) +
        crown('rgb(0 0 0/.7)', -0.9) +
        crown('url(#a)')
    else if (king)
      out +=
        crown('rgb(255 255 255/.9)', 1.4) +
        crown('rgb(95 75 40/.35)', -0.9) +
        crown('rgb(120 98 58/.6)')
    return out
  }
}

const club: CheckersSet = {
  viewBox: '0 0 100 100',
  draw(color, king) {
    const { fill, shade, edge, line } = CLUB[color]
    const side = color === 'w' ? '#c3baac' : '#1b1a1d'
    // Both stops in one place make an edge instead of a gradient.
    return (
      gradient(
        'a',
        [
          [0.6, fill],
          [0.6, shade]
        ],
        from(0, 0, 100, 0)
      ) +
      `<path d="M10 46V54A40 40 0 0 0 90 54V46Z" fill="${side}" stroke="${edge}" stroke-width="3" stroke-linejoin="round"/>` +
      circle(46, 40, `fill="url(#a)" stroke="${edge}" stroke-width="3"`) +
      circle(
        46,
        30.5,
        `fill="none" stroke="${line}" stroke-width="2.4"${color === 'b' ? ' stroke-opacity=".75"' : ''}`
      ) +
      (king
        ? `<path d="M33 60L29.5 39.5L41 47L50 31.5L59 47L70.5 39.5L67 60Z${ball(29.5, 37, 3.2)}${ball(50, 29, 3.6)}${ball(70.5, 37, 3.2)}" fill="${line}" stroke="${line}" stroke-width="1.6" stroke-linejoin="round"/>` +
          `<path d="M35 55.6H65" stroke="${fill}" stroke-width="2.2" stroke-linecap="round"/>`
        : '')
    )
  }
}

/** Turned on a lathe. A king's crown is inlaid in the wood of the other side. */
const boxwood: CheckersSet = {
  viewBox: '0 0 100 100',
  draw(color, king) {
    const { wood, edge, groove, shine } = BOXWOOD[color]
    const other = BOXWOOD[color === 'w' ? 'b' : 'w']
    const white = color === 'w'
    const face = ({ wood }: typeof other): [number, string][] => [
      [0, wood[2]],
      [0.5, wood[3]],
      [1, wood[4]]
    ]
    // Light catches the lower edge of a groove.
    const ring = (radius: number): string =>
      circle(47, radius, `fill="none" stroke="${groove}" stroke-width="1.7"`) +
      circle(47.9, radius, `fill="none" stroke="${shine}" stroke-opacity=".4" stroke-width=".9"`)
    const grain = [
      [-24, 7],
      [-15, 9],
      [-5, 10],
      [6, 10],
      [16, 9],
      [25, 6]
    ].map(([y, wave]) => {
      const half = Math.sqrt(37 ** 2 - y ** 2) - 1
      return `M${n(50 - half)} ${47 + y}Q${n(50 - half / 3)} ${n(47 + y - wave / 3)} 50 ${47 + y}T${n(50 + half)} ${47 + y}`
    })
    const crown = 'M33.5 60.5L30 39.5L41 48L50 31L59 48L70 39.5L66.5 60.5Q50 64 33.5 60.5Z'
    return (
      gradient(
        's',
        wood.map((tone, i) => [[0, 0.16, 0.34, 0.52, 0.8, 1][i], tone])
      ) +
      gradient('t', face(BOXWOOD[color]), TO_SHADE) +
      gradient('d', face(BOXWOOD[color]), TO_LIGHT) +
      `<path d="M8.5 47V54A41.5 41.5 0 0 0 91.5 54V47Z" fill="url(#s)" stroke="${edge}" stroke-width="1.6"/>` +
      circle(47, 41.5, `fill="url(#t)" stroke="${edge}" stroke-width="1.6"`) +
      circle(
        47,
        39.3,
        `fill="none" stroke="${shine}" stroke-opacity="${white ? 0.75 : 0.35}" stroke-width="1.3"`
      ) +
      circle(47, 29, 'fill="url(#d)"') +
      `<path d="${grain.join('')}" fill="none" stroke="${groove}" stroke-opacity="${white ? 0.2 : 0.35}"/>` +
      ring(33.5) +
      ring(29) +
      (king
        ? gradient('i', face(other), TO_SHADE) +
          `<g stroke-linejoin="round"><path d="${crown}" fill="none" stroke="${shine}" stroke-opacity=".5" stroke-width="1.6" transform="translate(0 1)"/>` +
          `<path d="${crown}" fill="url(#i)" stroke="${white ? '#2c1209' : '#4a2a0c'}" stroke-width="1.5"/></g>`
        : ring(9) + circle(47, 2.2, `fill="${groove}"`))
    )
  }
}

/** Four gaps around the middle, and the crown is cut out: the board shows through. */
const stencil: CheckersSet = {
  viewBox: '0 0 100 100',
  draw(color, king) {
    const { fill, edge, outline } = STENCIL[color]
    const [outer, inner] = [33.5, 28.5]
    const gap = (middle: number): string => {
      const [a, b] = [polar(outer, middle - 38), polar(outer, middle + 38)]
      const [c, d] = [polar(inner, middle + 38), polar(inner, middle - 38)]
      return `M${a.join(' ')}A${outer} ${outer} 0 0 1 ${b.join(' ')}L${c.join(' ')}A${inner} ${inner} 0 0 0 ${d.join(' ')}Z`
    }
    const d =
      ball(50, 50, 42) +
      [45, 135, 225, 315].map(gap).join('') +
      (king
        ? 'M34.5 57.5L30.5 38L41.5 46L50 31.5L58.5 46L69.5 38L65.5 57.5ZM34.5 61.5H65.5V66H34.5Z'
        : '')
    return (
      `<path d="${d}" fill="none" stroke="${edge}" ${outline} stroke-linejoin="round"/>` +
      `<path d="${d}" fill="${fill}" fill-rule="evenodd"/>`
    )
  }
}

/** Ten folds go up to the rim and ten down to a flat middle. */
const folded: CheckersSet = {
  viewBox: '0 0 100 100',
  draw(color, king) {
    const { tones, edge } = FOLDED[color]
    const FOLDS = 10
    const corner = (radius: number, i: number): Point =>
      polar(radius, (i - 0.5) * (360 / FOLDS) - 90)
    const outline = (radius: number): Point[] =>
      Array.from({ length: FOLDS }, (_, i) => corner(radius, i))
    const faces: [string, Point[]][] = []
    for (const [outer, inner, up] of [
      [43, 32, 1],
      [32, 25, -1]
    ])
      for (let i = 0; i < FOLDS; i++) {
        const light = up * Math.cos((((i * 360) / FOLDS + 35) * Math.PI) / 180)
        faces.push([
          tones[Math.min(4, Math.max(0, Math.round(2 - 2.2 * light)))],
          [corner(outer, i), corner(outer, i + 1), corner(inner, i + 1), corner(inner, i)]
        ])
      }
    faces.push([tones[1], outline(25)])
    if (king) {
      const [lit, side, dim, dark] =
        color === 'w'
          ? ['#8d8478', '#6d655b', '#574f47', '#443d36']
          : ['#f6f3ee', '#d8d2c8', '#b9b1a5', '#9a9287']
      const [left, top, right]: Point[] = [
        [29, 38],
        [50, 28],
        [71, 38]
      ]
      const [a, b]: Point[] = [
        [40, 47],
        [60, 47]
      ]
      const base = [34, 40, 50, 60, 66].map((x): Point => [x, 61])
      faces.push(
        [lit, [left, a, base[0]]],
        [side, [a, base[0], base[2]]],
        [lit, [top, a, base[2]]],
        [dim, [top, b, base[2]]],
        [side, [b, base[2], base[3]]],
        [dim, [b, base[3], base[4]]],
        [dark, [right, b, base[4]]]
      )
      for (const [tone, x, inner] of [
        [lit, 34, 35],
        [dim, 66, 65]
      ] as const)
        faces.push([
          tone,
          [
            [x, 63.5],
            [50, 63.5],
            [50, 68],
            [inner, 68]
          ]
        ])
    }
    // The thin line in a face's own color closes the seams.
    return (
      `<path d="${polygon(outline(43))}" fill="${tones[2]}" stroke="${edge}" stroke-width="3" stroke-linejoin="round"/>` +
      `<g stroke-width=".5" stroke-linejoin="round">${faces.map(([tone, points]) => `<path d="${polygon(points)}" fill="${tone}" stroke="${tone}"/>`).join('')}</g>`
    )
  }
}

/** The king's crown in dots. It throws one dot of shadow. */
const DOTS = [
  '.....00.....',
  '.....00.....',
  '0...0000...0',
  '00..0000..00',
  '000.0000.000',
  '000000000000',
  '.0000000000.',
  '.0000000000.',
  '............',
  '.0000000000.'
]
/** Where a man catches the light. */
const SPARK: Point[] = [
  [12, 9],
  [13, 9],
  [11, 10],
  [12, 10],
  [10, 11],
  [11, 11],
  [10, 12]
]
const pixel: CheckersSet = {
  viewBox: '-1.2 -1 34.4 34.4',
  draw(color, king) {
    const { tones } = PIXEL[color]
    const [gold, bronze] = color === 'w' ? ['#d99a2b', '#8a5314'] : ['#ffd45e', '#b9791c']
    const [middle, top, radius, deep] = [15.5, 14.5, 12.7, 3]
    const dots = Array.from({ length: SIZE }, (_, y) =>
      Array.from({ length: SIZE }, (_, x): string | undefined => {
        const [dx, dy] = [x - middle, y - top]
        const away = Math.hypot(dx, dy)
        if (away <= radius + 0.15) {
          const light = -(dx * 0.7 + dy * 0.75) / away
          if (away > radius - 1.1) return tones[light > 0.35 ? 0 : light > -0.5 ? 1 : 2]
          if (away > 8.5 && away <= 9.6) return tones[light > 0.2 ? 3 : light > -0.35 ? 2 : 0]
          return tones[1]
        }
        // The side below the face.
        const below = Math.hypot(dx, dy - Math.min(deep, Math.max(0, dy)))
        return below <= radius + 0.15 ? tones[x < 10 ? 2 : 3] : undefined
      })
    )
    if (king) {
      const shadow = tones[color === 'w' ? 2 : 3]
      const crown = (x: number, y: number): boolean => DOTS[y - 9]?.[x - 10] === '0'
      for (let y = 9; y < 20; y++)
        for (let x = 10; x < 22; x++)
          if (crown(x, y)) dots[y][x] = crown(x + 1, y) && x < 19 ? gold : bronze
          else if (crown(x, y - 1)) dots[y][x] = shadow
    } else for (const [x, y] of SPARK) dots[y][x] = tones[0]
    return picture(dots, PIXEL[color], king ? [...tones, gold, bronze] : tones)
  }
}

/** Red and ivory with a ridged edge, as in tournaments, where red moves first. */
const tournament: CheckersSet = {
  viewBox: '0 0 100 100',
  draw(color, king) {
    const { light, base, shade, deep, edge, ink, inkShade } =
      color === 'w'
        ? {
            light: '#fffaf0',
            base: '#f0e5cf',
            shade: '#d6c6a7',
            deep: '#a8946f',
            edge: '#7b6847',
            ink: '#c22d28',
            inkShade: '#7b1417'
          }
        : {
            light: '#f0675a',
            base: '#cb2f2a',
            shade: '#a31d1e',
            deep: '#711013',
            edge: '#4a080b',
            ink: '#f6ecd8',
            inkShade: '#5d0b0f'
          }
    const ridges = Array.from({ length: 36 }, (_, i) => i * 10)
    const cog = (y: number): string =>
      polygon(
        ridges.flatMap((angle) => [
          polar(42, angle - 3.2, y),
          polar(42, angle + 1.4, y),
          polar(40, angle + 3, y),
          polar(40, angle + 5.4, y)
        ])
      )
    const lines = ridges.map(
      (angle) =>
        `M${polar(39, angle + 4.2, 47).join(' ')}L${polar(33.4, angle + 4.2, 47).join(' ')}`
    )
    const groove = (radius: number): string =>
      circle(47, radius, `fill="none" stroke="${deep}" stroke-width="1.5" stroke-opacity=".75"`) +
      circle(48, radius, `fill="none" stroke="${light}" stroke-opacity=".85"`)
    // Stamped in the color of the other side.
    const crown = 'M34 59.5L30.5 39L41.3 47L50 31.5L58.7 47L69.5 39L66 59.5Z'
    return (
      gradient(
        'a',
        [
          [0, light],
          [0.4, base],
          [1, shade]
        ],
        TO_SHADE
      ) +
      gradient(
        'd',
        [
          [0, light],
          [0.45, base],
          [1, shade]
        ],
        TO_LIGHT
      ) +
      `<g stroke="${edge}" stroke-linejoin="round" stroke-width="1.3"><path d="${cog(54)}" fill="${deep}"/><path d="${cog(47)}" fill="url(#a)"/></g>` +
      `<path d="${lines.join('')}" stroke="${deep}" stroke-width="1.5" stroke-linecap="round" stroke-opacity=".75"/>` +
      circle(47, 31, `fill="url(#d)" stroke="${deep}" stroke-width="1.4"`) +
      circle(47, 26.5, `fill="${base}"`) +
      (king
        ? `<g stroke-linejoin="round" stroke-width="2.4"><path d="${crown}" transform="translate(.5 1.5)" fill="${inkShade}" stroke="${inkShade}" opacity=".55"/><path d="${crown}" fill="${ink}" stroke="${ink}"/></g>` +
          `<path d="M35.6 55.2H64.4" stroke="${base}" stroke-width="1.8" stroke-linecap="round"/>`
        : groove(20) +
          groove(13) +
          circle(47, 5.5, `fill="url(#a)" stroke="${deep}" stroke-width="1"`))
    )
  }
}

/** Regent's marble and steel are pictures. */
export const CHECKERS_SETS: Record<Exclude<CheckersStyleId, 'regent'>, CheckersSet> = {
  plain,
  club,
  boxwood,
  stencil,
  folded,
  pixel,
  tournament
}
