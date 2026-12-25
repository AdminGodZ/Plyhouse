// Boards number their squares 0 to 63 from a8 to h1. A position maps a square to its piece:
// chess pieces as FEN letters, checkers pieces as b and w, with W for a white king.
export type Position = Map<number, string>

/** A coordinate printed on the board, in the place it has when White (or Black) sits below. */
export interface Coordinate {
  text: string
  index: number
  dark: boolean
  /** Column and row on screen, and the corner of the square the text sits in. */
  x: number
  y: number
  corner: ['left' | 'right', 'top' | 'bottom']
}

/* Chess */

export const square = (name: string): number =>
  (8 - Number(name[1])) * 8 + 'abcdefgh'.indexOf(name[0])
export const nameOf = (index: number): string => 'abcdefgh'[index % 8] + (8 - (index >> 3))
/** The squares a move in UCI notation leaves and enters. */
export const ends = (uci: string): [number, number] => [
  square(uci.slice(0, 2)),
  square(uci.slice(2, 4))
]

export function positionOf(fen: string): Position {
  const position: Position = new Map()
  let index = 0
  for (const symbol of fen.split(' ')[0].replaceAll('/', ''))
    if (/\d/.test(symbol)) index += Number(symbol)
    else position.set(index++, symbol)
  return position
}

/** The position after a move that is neither a promotion nor en passant. The puzzle has neither. */
export function moved(position: Position, uci: string): Position {
  const next = new Map(position)
  const [from, to] = ends(uci)
  const piece = next.get(from)!
  next.delete(from)
  next.set(to, piece)
  if (piece.toLowerCase() === 'k' && Math.abs(from - to) === 2) {
    const [rookFrom, rookTo] = to > from ? [to + 1, to - 1] : [to - 2, to + 1]
    next.set(rookTo, next.get(rookFrom)!)
    next.delete(rookFrom)
  }
  return next
}

export const chessCoordinates = (flipped: boolean): Coordinate[] =>
  Array.from({ length: 8 }, (_, i): Coordinate[] => [
    {
      text: String(flipped ? i + 1 : 8 - i),
      index: flipped ? 63 - i * 8 : i * 8,
      dark: i % 2 === 1,
      x: 0,
      y: i,
      corner: ['left', 'top']
    },
    {
      text: 'abcdefgh'[flipped ? 7 - i : i],
      index: flipped ? 7 - i : 56 + i,
      dark: i % 2 === 0,
      x: i,
      y: 7,
      corner: ['right', 'bottom']
    }
  ]).flat()

/* Checkers */

/** The square with this number, 1 to 32. */
export function cell(number: number): number {
  const row = Math.floor((number - 1) / 4)
  return row * 8 + ((number - 1) % 4) * 2 + (row % 2 === 0 ? 1 : 0)
}

/** The number of each playable square. */
export const NUMBERS = new Map(Array.from({ length: 32 }, (_, i) => [cell(i + 1), i + 1]))

export const checkersCoordinates = (flipped: boolean): Coordinate[] =>
  [...NUMBERS].map(([index, number]) => {
    const at = flipped ? 63 - index : index
    return {
      text: String(number),
      index,
      dark: true,
      x: at % 8,
      y: at >> 3,
      corner: ['left', 'top']
    }
  })
