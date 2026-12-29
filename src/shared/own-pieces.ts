import { isOwnPiecesId, type OwnPiecesId } from './appearance'

/** Chess pieces of the user's own: twelve pictures from a folder, kept in the library. */
export const PIECE_CODES = [
  'wk',
  'wq',
  'wr',
  'wb',
  'wn',
  'wp',
  'bk',
  'bq',
  'br',
  'bb',
  'bn',
  'bp'
] as const
export type PieceCode = (typeof PIECE_CODES)[number]

/** `pictures` are WebP pictures as data URLs. */
export interface OwnPieces {
  id: OwnPiecesId
  name: string
  pictures: Record<PieceCode, string>
}

/** The picture files of a chosen folder, as they are. */
export interface PieceFolder {
  name: string
  files: Record<PieceCode, { file: string; type: string; bytes: Uint8Array<ArrayBuffer> }>
}

/** As characters of a data URL. Pictures of 384 pixels stay far below it. */
const MAX_PICTURE = 1_000_000
const MAX_NAME = 40

const COLOR = '(w|white|b|black)'
const TYPE = '(k|king|q|queen|r|rook|b|bishop|n|knight|p|pawn)'
const COLOR_FIRST = new RegExp(`^${COLOR}[^a-z]*${TYPE}$`)
const TYPE_FIRST = new RegExp(`^${TYPE}[^a-z]*${COLOR}$`)

/** Which piece a file shows by its name, such as `wK.svg`, `white-king.png` or `king_white.webp`. */
export function pieceOfFile(name: string): PieceCode | undefined {
  const base = name.toLowerCase().replace(/\.[^.]*$/, '')
  const first = COLOR_FIRST.exec(base)
  const last = first ? null : TYPE_FIRST.exec(base)
  const [color, type] = first ? [first[1], first[2]] : last ? [last[2], last[1]] : []
  if (!color || !type) return undefined
  return `${color[0]}${type === 'knight' ? 'n' : type[0]}` as PieceCode
}

const NAMES = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' }
export const pieceName = (code: PieceCode): string =>
  `${code[0] === 'w' ? 'white' : 'black'} ${NAMES[code[1] as keyof typeof NAMES]}`

const isPicture = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length <= MAX_PICTURE &&
  /^data:image\/webp;base64,UklGR[A-Za-z0-9+/]+=*$/.test(value)

/** The set as it may be stored and shown, or an error. */
export function validateOwnPieces(value: OwnPieces): OwnPieces {
  const { id, name, pictures } = value ?? {}
  if (!isOwnPiecesId(id) || typeof name !== 'string' || !name.trim() || !pictures)
    throw new Error('Invalid chess pieces.')
  return {
    id,
    name: name.trim().slice(0, MAX_NAME),
    pictures: Object.fromEntries(
      PIECE_CODES.map((code) => {
        if (!isPicture(pictures[code])) throw new Error('Invalid chess pieces.')
        return [code, pictures[code]]
      })
    ) as OwnPieces['pictures']
  }
}
