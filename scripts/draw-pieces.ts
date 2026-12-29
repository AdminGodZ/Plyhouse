/**
 * Draws Plyhouse's own chess sets and writes them to src/renderer/src/assets/pieces/, a folder per
 * set of `PIECE_STYLES` with wk.svg, bk.svg and so on.
 *
 *   node --import tsx scripts/draw-pieces.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PieceStyleId } from '../src/shared/appearance'
import { boxwood } from './pieces/boxwood'
import { club } from './pieces/club'
import { folded } from './pieces/folded'
import type { Color, PieceSet, PieceType } from './pieces/outline'
import { pixel } from './pieces/pixel'
import { stencil } from './pieces/stencil'

export const PIECE_FOLDER = resolve(import.meta.dirname, '../src/renderer/src/assets/pieces')

const SETS: Partial<Record<PieceStyleId, PieceSet>> = { club, boxwood, stencil, folded, pixel }

/** The picture of every piece, by its path in the folder. */
export function drawPieces(): Map<string, string> {
  return new Map(
    Object.entries(SETS).flatMap(([id, { viewBox, draw }]) =>
      [...'wb'].flatMap((color) =>
        [...'kqrbnp'].map((type) => [
          `${id}/${color}${type}.svg`,
          `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="${viewBox}">${draw(type as PieceType, color as Color)}</svg>`
        ])
      )
    ) as [string, string][]
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const sizes = new Map<string, number>()
  for (const [file, picture] of drawPieces()) {
    const [set] = file.split('/')
    mkdirSync(join(PIECE_FOLDER, set), { recursive: true })
    writeFileSync(join(PIECE_FOLDER, file), picture)
    sizes.set(set, (sizes.get(set) ?? 0) + picture.length)
  }
  for (const [set, size] of sizes) console.log(`${set}: ${(size / 1024).toFixed(1)} kB`)
}
