/**
 * Draws Plyhouse's own boards and writes them to src/renderer/src/assets/boards/, a picture per
 * board of `BOARD_STYLES`. The one that matches the app is missing: piece-theme.ts draws it in the
 * chosen color. The boards of `STONE` are pictures: their stone and metal were made with an image
 * generator and put together to an exact grid.
 *
 *   node --import tsx scripts/draw-boards.ts
 *
 * A square is 100 units wide. What looks random comes from fixed seeds, so the same code always
 * draws the same boards. Plain shapes only: the noise filters of earlier boards were slow to paint.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BOARD_STYLES, type BoardStyleId } from '../src/shared/appearance'

export const BOARD_FOLDER = resolve(import.meta.dirname, '../src/renderer/src/assets/boards')

type Random = () => number

/** Mulberry32: small, and the same on every computer. */
function random(seed: number): Random {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const round = (value: number): number => Math.round(value * 10) / 10
const pick = <T>(random: Random, items: readonly T[]): T =>
  items[Math.floor(random() * items.length)]

/** The top left corners of the squares of one color, a1 being dark. */
const corners = (dark: boolean): [x: number, y: number][] =>
  Array.from({ length: 64 }, (_, i): [number, number] => [i % 8, i >> 3])
    .filter(([column, row]) => ((column + row) % 2 === 1) === dark)
    .map(([column, row]) => [column * 100, row * 100])
const LIGHT = corners(false)
const DARK = corners(true)

const fillBoard = (color: string): string => `<path fill="${color}" d="M0 0h800v800H0z"/>`
/** Sharp edges, so no seam shows between two squares. */
const fillSquares = (squares: [number, number][], color: string): string =>
  `<path fill="${color}" shape-rendering="crispEdges" d="${squares.map(([x, y]) => `M${x} ${y}h100v100h-100z`).join('')}"/>`

/**
 * The grain of one piece of wood, 100 units wide. Its lines share a bend, so they read as growth
 * rings. `lines` is about how many there are, `bend` how far they swing.
 */
function grain(random: Random, lines: number, bend: number): string {
  const phase = random() * 6.28
  const wave = 2.2 + random() * 2.6
  const swing = (t: number): number =>
    Math.sin(phase + t * wave) * bend + Math.sin(phase * 2 + t * 5.3) * bend * 0.35
  let path = ''
  for (let at = random() * 8; at < 100; at += (100 / lines) * (0.45 + random() * 1.1)) {
    const share = 0.5 + random() * 0.6
    const y = [0, 0.25, 0.5, 0.75, 1].map((t) =>
      round(Math.min(100, Math.max(0, at + swing(t) * share)))
    )
    // A smooth curve through all five points.
    const slope = (i: number): number =>
      (y[Math.min(4, i + 1)] - y[Math.max(0, i - 1)]) / (i % 4 ? 6 : 3)
    path += `M0 ${y[0]}C8 ${round(y[0] + slope(0))} 17 ${round(y[1] - slope(1))} 25 ${y[1]}`
    for (let i = 2; i < 5; i++) path += `S${i * 25 - 8} ${round(y[i] - slope(i))} ${i * 25} ${y[i]}`
  }
  return path
}

/** Squares cut from a few pieces of wood, some of them turned around, as `<defs>` and `<use>`. */
function veneer(
  random: Random,
  name: string,
  squares: [number, number][],
  {
    lines,
    bend,
    upright,
    stroke
  }: { lines: number; bend: number; upright?: boolean; stroke: string }
): string {
  const cuts = Array.from(
    { length: 6 },
    (_, i) => `<path id="${name}${i}" d="${grain(random, lines, bend)}"/>`
  )
  const laid = squares.map(([x, y]) => {
    const [flipX, flipY] = [random() < 0.5, random() < 0.5]
    const [right, down] = [flipX ? -1 : 1, flipY ? -1 : 1]
    const from = `${x + (flipX ? 100 : 0)} ${y + (flipY ? 100 : 0)}`
    const matrix = upright ? `0 ${down} ${right} 0 ${from}` : `${right} 0 0 ${down} ${from}`
    return `<use href="#${name}${Math.floor(random() * 6)}" transform="matrix(${matrix})"/>`
  })
  return `<defs>${cuts.join('')}</defs><g fill="none" ${stroke}>${laid.join('')}</g>`
}

/** Threads over and under each other, ten units apart. */
const weave = (name: string, across: string, down: string): string =>
  `<pattern id="${name}" width="10" height="10" patternUnits="userSpaceOnUse">` +
  `<path stroke="${across}" d="M.5 1.6h4M5.5 6.6h4M.5 3.4h4M5.5 8.4h4"/>` +
  `<path stroke="${down}" d="M6.6 .5v4M8.4 .5v4M1.6 5.5v4M3.4 5.5v4"/></pattern>`

export const STONE = ['doomsday', 'god-emperor'] as const
type Drawn = Exclude<BoardStyleId, 'translucent' | (typeof STONE)[number]>

const DRAWINGS: Record<Drawn, (light: string, dark: string) => string> = {
  /** Plywood: its layers on the dark squares, its face on the light ones. */
  ply: (light) => {
    const layer = 100 / 7
    let layers = ''
    let glue = ''
    for (let row = 0; row < 8; row++)
      for (let i = 1; i < 7; i++) {
        const y = round(row * 100 + i * layer)
        glue += `M0 ${y}h800`
        if (i % 2) layers += `M0 ${y}h800v${round(layer)}H0z`
      }
    return (
      fillBoard('#b1814f') +
      `<path fill="#a07043" d="${layers}"/>` +
      `<path stroke="#6f4726" stroke-opacity=".4" stroke-width="1.4" d="${glue}"/>` +
      fillSquares(LIGHT, light) +
      veneer(random(11), 'a', LIGHT, {
        lines: 8,
        bend: 7,
        stroke: 'stroke="#c9a873" stroke-opacity=".42" stroke-width="1.3"'
      })
    )
  },
  /** The grain runs up on the light squares and across on the dark ones. */
  'smoked-oak': (light, dark) => {
    const seeded = random(5)
    return (
      fillBoard(light) +
      fillSquares(DARK, dark) +
      veneer(seeded, 'a', LIGHT, {
        lines: 14,
        bend: 4,
        upright: true,
        stroke: 'stroke="#a8957d" stroke-opacity=".34" stroke-width="1.2"'
      }) +
      veneer(seeded, 'b', DARK, {
        lines: 14,
        bend: 4,
        stroke: 'stroke="#4b3e36" stroke-opacity=".34" stroke-width="1.5"'
      })
    )
  },
  /** Fired tiles, no two next to each other quite the same. */
  terracotta: (light, dark) => {
    const seeded = random(23)
    const shades = [dark, '#c27d5f', '#b87255', '#c48264', '#bb7a5e']
    return (
      fillBoard(light) +
      DARK.map(
        ([x, y]) =>
          `<rect x="${x + 2.5}" y="${y + 2.5}" width="95" height="95" rx="9" fill="${pick(seeded, shades)}"/>`
      ).join('')
    )
  },
  linen: (light, dark) =>
    `<defs>${weave('a', 'rgb(255 255 255/.34)', 'rgb(120 128 104/.14)')}` +
    `${weave('b', 'rgb(255 255 255/.15)', 'rgb(16 38 32/.17)')}</defs>` +
    fillBoard(light) +
    fillBoard('url(#a)') +
    fillSquares(DARK, dark) +
    fillSquares(DARK, 'url(#b)'),
  /** A diagram in an old chess book, its dark squares hatched. */
  book: (light) => {
    let lines = ''
    for (let i = 10; i < 1600; i += 10)
      lines += i < 800 ? `M0 ${i}L${i} 0` : `M${i - 800} 800L800 ${i - 800}`
    return (
      fillBoard('#cbd3d6') +
      `<path stroke="#7d909b" stroke-width="2.6" d="${lines}"/>` +
      fillSquares(LIGHT, light) +
      '<path fill="none" stroke="#4c5b66" stroke-width="3" d="M1.5 1.5h797v797h-797z"/>'
    )
  },
  /** Every dark square is a low pyramid, lit from above. */
  facet: (light, dark) => {
    const side = (color: string, path: string): string =>
      `<path fill="${color}" d="${DARK.map(([x, y]) => `M${x} ${y}${path}`).join('')}"/>`
    return (
      fillBoard(light) +
      fillSquares(DARK, dark) +
      side('#76999c', 'h100l-50 50z') +
      side('#6c9296', 'v100l50-50z') +
      side('#557a80', 'm0 100h100l-50-50z')
    )
  },
  /** Moonlight falls in from the top left corner. */
  midnight: (light, dark) =>
    '<radialGradient id="a" cx=".12" cy=".05" r="1.25">' +
    '<stop stop-color="#dfe8ff" stop-opacity=".2"/>' +
    '<stop offset=".55" stop-color="#8fa0c4" stop-opacity="0"/>' +
    '<stop offset="1" stop-color="#050a18" stop-opacity=".26"/></radialGradient>' +
    fillBoard(light) +
    fillSquares(DARK, dark) +
    fillBoard('url(#a)')
}

const isDrawn = (id: BoardStyleId): id is Drawn => Object.hasOwn(DRAWINGS, id)

/** The picture of every drawn board, by the name of its file. */
export function drawBoards(): Map<string, string> {
  return new Map(
    BOARD_STYLES.flatMap(({ id, light, dark }) =>
      isDrawn(id)
        ? [
            [
              `${id}.svg`,
              `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 800 800">${DRAWINGS[id](light, dark)}</svg>`
            ] as const
          ]
        : []
    )
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(BOARD_FOLDER, { recursive: true })
  for (const [file, picture] of drawBoards()) {
    writeFileSync(join(BOARD_FOLDER, file), picture)
    console.log(`${file}: ${(picture.length / 1024).toFixed(1)} kB`)
  }
}
