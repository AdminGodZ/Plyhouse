import { createContext, use } from 'react'
import {
  BOARD_STYLES,
  DEFAULT_BOARD_STYLE,
  DEFAULT_PIECE_STYLE,
  type BoardStyleId,
  type PieceStyleId
} from '../../../../shared/appearance'

export const BoardAppearanceContext = createContext<{
  pieceStyle: PieceStyleId
  boardStyle: BoardStyleId
}>({
  pieceStyle: DEFAULT_PIECE_STYLE,
  boardStyle: DEFAULT_BOARD_STYLE
})

const pieces = import.meta.glob<string>('../../assets/pieces/*/*.svg', {
  eager: true,
  query: '?url',
  import: 'default'
})

/** Blindfold draws nothing, but keeps the piece in place so it can still be dragged. */
const BLANK_PIECE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>')}`

export function pieceImage(
  style: PieceStyleId,
  color: 'w' | 'b',
  type: 'p' | 'n' | 'b' | 'r' | 'q' | 'k'
): string {
  if (style === 'blindfold') return BLANK_PIECE
  return pieces[`../../assets/pieces/${style}/${color}${type}.svg`]
}

/**
 * Wood grain and marble veins, drawn with SVG noise over the squares. The board's SVG is 8 units
 * wide, so the noise runs on an 800-unit canvas scaled down to keep its frequencies readable.
 */
const TEXTURES = {
  wood:
    '<filter id="t" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency="0.012 0.38" numOctaves="3" seed="7"/>' +
    '<feColorMatrix values="0 0 0 0 0.25  0 0 0 0 0.13  0 0 0 0 0.04  0 0 0 0.9 -0.28"/></filter>',
  marble:
    '<filter id="t" x="0" y="0" width="1" height="1"><feTurbulence type="turbulence" baseFrequency="0.006 0.012" numOctaves="4" seed="3"/>' +
    '<feColorMatrix values="0 0 0 0 0.3  0 0 0 0 0.3  0 0 0 0 0.3  -1.2 0 0 0 0.62"/></filter>'
} as const

/** An 8×8 board as an SVG data URL, a1 dark, for use as a CSS background. */
export function boardSvg(style: (typeof BOARD_STYLES)[number]): string {
  let squares = ''
  for (let row = 0; row < 8; row++)
    for (let col = 0; col < 8; col++)
      squares += `<rect x="${col}" y="${row}" width="1" height="1" fill="${(row + col) % 2 ? style.dark : style.light}"/>`
  const texture =
    'texture' in style
      ? `${TEXTURES[style.texture]}<rect width="800" height="800" filter="url(#t)" transform="scale(0.01)"/>`
      : ''
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" shape-rendering="crispEdges">${squares}${texture}</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

const boards = new Map(BOARD_STYLES.map((style) => [style.id, boardSvg(style)]))

export function boardImage(style: BoardStyleId): string {
  return boards.get(style)!
}

export function useBoardAppearance(): {
  pieceStyle: PieceStyleId
  boardStyle: (typeof BOARD_STYLES)[number]
} {
  const appearance = use(BoardAppearanceContext)
  return {
    pieceStyle: appearance.pieceStyle,
    boardStyle: BOARD_STYLES.find((style) => style.id === appearance.boardStyle)!
  }
}
