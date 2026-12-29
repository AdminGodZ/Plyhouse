/**
 * Draws Plyhouse's own chess and checkers sets and writes them to src/renderer/src/assets/: chess as
 * pieces/<set>/wk.svg, bk.svg and so on, checkers as checkers/<set>/ with a man and a king per color,
 * wm.svg, wk.svg, bm.svg and bk.svg. The sets are listed in src/shared/appearance.ts.
 *
 *   node --import tsx scripts/draw-pieces.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PieceStyleId } from '../src/shared/appearance'
import { boxwood } from './pieces/boxwood'
import { CHECKERS_SETS } from './pieces/checkers'
import { club } from './pieces/club'
import { folded } from './pieces/folded'
import type { Color, PieceSet, PieceType } from './pieces/outline'
import { pixel } from './pieces/pixel'
import { stencil } from './pieces/stencil'

export const ASSETS = resolve(import.meta.dirname, '../src/renderer/src/assets')

const SETS: Partial<Record<PieceStyleId, PieceSet>> = { club, boxwood, stencil, folded, pixel }

const svg = (viewBox: string, drawing: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="${viewBox}">${drawing}</svg>`

/** The picture of every piece, by its path in the assets. */
export function drawPieces(): Map<string, string> {
  const pictures = new Map<string, string>()
  for (const [id, { viewBox, draw }] of Object.entries(SETS))
    for (const color of 'wb')
      for (const type of 'kqrbnp')
        pictures.set(
          `pieces/${id}/${color}${type}.svg`,
          svg(viewBox, draw(type as PieceType, color as Color))
        )
  for (const [id, { viewBox, draw }] of Object.entries(CHECKERS_SETS))
    for (const color of 'wb')
      for (const type of 'mk')
        pictures.set(
          `checkers/${id}/${color}${type}.svg`,
          svg(viewBox, draw(color as Color, type === 'k'))
        )
  return pictures
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const sizes = new Map<string, number>()
  for (const [file, picture] of drawPieces()) {
    const folder = dirname(file)
    mkdirSync(join(ASSETS, folder), { recursive: true })
    writeFileSync(join(ASSETS, file), picture)
    sizes.set(folder, (sizes.get(folder) ?? 0) + picture.length)
  }
  for (const [folder, size] of sizes) console.log(`${folder}: ${(size / 1024).toFixed(1)} kB`)
}
