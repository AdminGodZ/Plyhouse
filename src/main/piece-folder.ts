import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import {
  PIECE_CODES,
  pieceName,
  pieceOfFile,
  type PieceCode,
  type PieceFolder
} from '../shared/own-pieces'

/** The pictures the page can show. When a piece has several, the first of these types wins. */
const TYPES = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg'
}
const MAX_FILE_SIZE = 10_000_000

const isType = (extension: string): extension is keyof typeof TYPES =>
  Object.hasOwn(TYPES, extension)
const rank = (file: string): number => Object.keys(TYPES).indexOf(extname(file).toLowerCase())

/** Reads the twelve pictures of a chess set, or says what the folder lacks. */
export async function readPieceFolder(folder: string): Promise<PieceFolder> {
  const found = new Map<PieceCode, string>()
  for (const file of (await readdir(folder)).sort((a, b) => rank(a) - rank(b))) {
    const piece = isType(extname(file).toLowerCase()) ? pieceOfFile(file) : undefined
    if (piece && !found.has(piece)) found.set(piece, file)
  }
  const missing = PIECE_CODES.filter((code) => !found.has(code))
  if (missing.length === PIECE_CODES.length)
    throw new Error(
      'This folder has no pictures of chess pieces. Name them like wk.png for the white king and bn.png for the black knight, or like white-king.png.'
    )
  if (missing.length)
    throw new Error(
      `This folder has no picture of the ${new Intl.ListFormat('en').format(missing.map(pieceName))}. Name it like ${missing[0]}.png or ${pieceName(missing[0]).replace(' ', '-')}.png.`
    )
  const files = await Promise.all(
    [...found].map(async ([code, file]) => {
      const path = join(folder, file)
      const info = await stat(path)
      if (!info.isFile()) throw new Error(`${file} is not a file.`)
      if (info.size > MAX_FILE_SIZE)
        throw new Error(`${file} is too large. Choose pictures smaller than 10 MB.`)
      const type = TYPES[extname(file).toLowerCase() as keyof typeof TYPES]
      return [code, { file, type, bytes: new Uint8Array(await readFile(path)) }] as const
    })
  )
  // Many sets come as a folder called "pieces" in one that has the name.
  const named = /^pieces?$/i.test(basename(folder)) ? dirname(folder) : folder
  return {
    name: basename(named) || 'My pieces',
    files: Object.fromEntries(files) as PieceFolder['files']
  }
}
