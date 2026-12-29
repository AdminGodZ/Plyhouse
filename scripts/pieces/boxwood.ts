/** Boxwood: turned on a lathe. Every part is round, so the light runs across it. */
import { turned, type PieceSet, type PieceType } from './outline'

export const COLORS = {
  w: {
    // From the left edge to the right one.
    wood: ['#b5823f', '#e3bb78', '#fae6b9', '#e9c587', '#c79550', '#96652c'],
    edge: '#6b431a',
    groove: '#7d5120',
    shine: '#fff6dc'
  },
  b: {
    wood: ['#2c1209', '#633020', '#a2624a', '#5f2d1d', '#3b180d', '#1f0b05'],
    edge: '#170703',
    groove: '#1c0904',
    shine: '#d99a80'
  }
}
const STOPS = [0, 0.16, 0.34, 0.52, 0.8, 1]

function ring(half: number, top: number, bottom: number): string {
  const height = bottom - top
  const bulge = half + height * 0.17
  const flat = half - height * 0.5
  return turned([0, top], [flat, top], [bulge, top, bulge, bottom, flat, bottom], [0, bottom])
}
const foot = (half: number): string[] => [
  turned([0, 71], [half - 11, 71], [half - 10, 76, half - 6, 77, half - 4, 79.5], [0, 79.5]),
  ring(half - 2.5, 78.5, 83.5),
  turned(
    [0, 83],
    [half - 2, 83],
    [half + 0.5, 84, half + 1, 86, half + 1, 90],
    [half + 1, 91, half, 91.5, half - 1, 91.5],
    [0, 91.5]
  )
]

interface Shape {
  /** From back to front. */
  parts: string[]
  ball?: [x: number, y: number, r: number]
  grooves?: string
  cut?: string
  eye?: [x: number, y: number]
}
const SHAPES: Record<PieceType, Shape> = {
  p: {
    parts: [
      turned([0, 46], [6, 46], [6.6, 58, 8.5, 66, 12, 72], [0, 72]),
      ...foot(23),
      ring(12.5, 45.5, 49),
      ring(9, 42, 46)
    ],
    ball: [50, 31.5, 11.5]
  },
  r: {
    parts: [
      turned([0, 42], [12, 42], [12, 55, 13.5, 66, 15, 72], [0, 72]),
      ...foot(26),
      ring(14, 41, 45),
      turned(
        [0, 26],
        [4.6, 26],
        [4.6, 20],
        [12, 20],
        [12, 26],
        [14, 26],
        [14, 20],
        [20, 20],
        [20.4, 30, 19, 38, 14, 41.5],
        [0, 41.5]
      )
    ],
    grooves: 'M31 31.5Q50 34.5 69 31.5'
  },
  n: {
    parts: [
      'M68 76C75 58 71.5 35 57 24.5C56.8 20 55.5 16 53 12C49 14.5 46.3 18.4 45.6 22.6C38.6 25 34 29.8 32 36C29.4 41.4 25 45.6 21 50.6C18.4 54.4 19.4 59.6 23 61.8C26 63.6 29.4 62.6 32 60C35.4 57.6 39.4 57 43.6 56C42 62.4 33.6 66 32.6 76Z',
      ...foot(26)
    ],
    grooves:
      'M57.5 26C65.5 37 67 54 63 74M43.6 56C48.5 54.5 51.6 51 52.6 46M24.6 58.5C27 58.5 29.6 57.5 31.5 56M62.4 35L66.4 34.2M65 42.5L69.2 42M66 50L70.4 49.8M65.8 57.5L70.2 57.7M64.6 65L68.8 65.4',
    eye: [41.4, 36]
  },
  b: {
    parts: [
      turned([0, 56], [6, 56], [6.6, 62, 9, 68, 14, 72], [0, 72]),
      ...foot(25),
      ring(13, 54.5, 58.5),
      ring(9.5, 51, 55),
      turned([0, 20], [6, 24, 13.5, 33, 13.5, 41.5], [13.5, 46, 11, 49.5, 8, 51.5], [0, 51.5])
    ],
    ball: [50, 17, 4.8],
    cut: 'M57.5 29.5L50.5 40.5'
  },
  q: {
    parts: [
      turned([0, 54], [8, 54], [8.5, 62, 12, 69, 17, 72], [0, 72]),
      ...foot(28),
      ring(15.5, 53, 57),
      ring(12, 49.5, 53.5),
      turned(
        [0, 25],
        [4.5, 28.5],
        [8.5, 23.5],
        [13.5, 27.5],
        [18, 21.5],
        [21, 22.5],
        [18, 34, 13, 41, 11.5, 50],
        [0, 50]
      )
    ],
    ball: [50, 18.5, 5.8],
    grooves: 'M36.5 41Q50 44.5 63.5 41'
  },
  k: {
    parts: [
      turned([0, 54], [8, 54], [8.5, 62, 12, 69, 17, 72], [0, 72]),
      ...foot(28),
      ring(15.5, 53, 57),
      ring(12, 49.5, 53.5),
      'M47.2 7.5H52.8L52.2 12.8L58.5 12.2V18.3L52.2 17.7L53 26H47L47.8 17.7L41.5 18.3V12.2L47.8 12.8Z',
      turned([0, 23], [7, 23, 16, 25.5, 20.5, 28.5], [18.5, 37, 13, 43, 11.5, 50], [0, 50])
    ],
    grooves: 'M30.5 29.5Q50 34.5 69.5 29.5'
  }
}

export const boxwood: PieceSet = {
  viewBox: '4 3.2 92 92',
  draw(type, color) {
    const { wood, edge, groove, shine } = COLORS[color]
    const { parts, ball, grooves, cut, eye } = SHAPES[type]
    const stop = (offset: number, color: string): string =>
      `<stop offset="${offset}" stop-color="${color}"/>`
    let out = `<linearGradient id="a">${wood.map((color, i) => stop(STOPS[i], color)).join('')}</linearGradient>`
    if (ball)
      out += `<radialGradient id="b" cx=".36" cy=".3" r=".78">${stop(0, shine)}${stop(0.3, wood[2])}${stop(0.62, wood[3])}${stop(1, wood[5])}</radialGradient>`
    out += `<g fill="url(#a)" stroke="${edge}" stroke-width="1.5" stroke-linejoin="round">${parts.map((d) => `<path d="${d}"/>`).join('')}`
    if (ball) out += `<circle cx="${ball[0]}" cy="${ball[1]}" r="${ball[2]}" fill="url(#b)"/>`
    out += '</g>'
    // Light catches the lower edge of a groove.
    if (grooves)
      out += `<g fill="none" stroke-linecap="round"><path d="${grooves}" stroke="${groove}" stroke-width="1.6"/><path d="${grooves}" stroke="${shine}" stroke-opacity=".35" stroke-width=".8" transform="translate(0 1.3)"/></g>`
    if (cut)
      out += `<path d="${cut}" fill="none" stroke="${groove}" stroke-width="3" stroke-linecap="round"/>`
    if (eye)
      out += `<circle cx="${eye[0]}" cy="${eye[1]}" r="2.3" fill="${groove}"/><circle cx="${eye[0] - 0.6}" cy="${eye[1] - 0.7}" r=".7" fill="${shine}"/>`
    return out
  }
}
