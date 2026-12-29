/**
 * Piece sets ship as SVG under `src/renderer/src/assets/pieces/<id>/`. scripts/draw-pieces.ts draws
 * Plyhouse's own; THIRD_PARTY_NOTICES.md credits the one that isn't. Blindfold hides the pieces.
 */
export const PIECE_STYLES = [
  { id: 'cburnett', name: 'Cburnett', credit: 'Colin M. L. Burnett, BSD 3-Clause' },
  { id: 'club', name: 'Club', credit: null },
  { id: 'boxwood', name: 'Boxwood', credit: null },
  { id: 'stencil', name: 'Stencil', credit: null },
  { id: 'folded', name: 'Folded', credit: null },
  { id: 'pixel', name: 'Pixel', credit: null },
  { id: 'blindfold', name: 'Blindfold', credit: null }
] as const

/** Color seeds for both light and dark mode. The UI derives readable shades from each seed. */
export const APP_COLORS = [
  { name: 'Graphite', value: '#858585' },
  { name: 'Ocean', value: '#3887db' },
  { name: 'Indigo', value: '#7164db' },
  { name: 'Plum', value: '#ab5bb8' },
  { name: 'Rose', value: '#cb5075' },
  { name: 'Copper', value: '#cc7238' },
  { name: 'Forest', value: '#318861' },
  { name: 'Teal', value: '#249795' }
] as const
export const DEFAULT_APP_COLOR = APP_COLORS[0].value

export function currentAppColor(value: unknown): string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
    ? value.toLowerCase()
    : DEFAULT_APP_COLOR
}

/**
 * Plyhouse's own boards, in `src/renderer/src/assets/boards/`. scripts/draw-boards.ts draws all but
 * the first one and the last two, whose stone is a picture. `light` and `dark` are how the squares
 * look from a distance. `coordinateOnLight` labels the light squares and `coordinateOnDark` the dark
 * ones.
 */
export const BOARD_STYLES = [
  {
    id: 'translucent',
    name: 'Translucent',
    // The desktop app tints these neutral squares to match its selected color.
    light: '#e3e3e3',
    dark: '#898989',
    coordinateOnLight: '#343434',
    coordinateOnDark: '#ffffff'
  },
  {
    id: 'ply',
    name: 'Ply',
    light: '#ecdab8',
    dark: '#aa7a4a',
    coordinateOnLight: '#8a5c35',
    coordinateOnDark: '#f3e3c6'
  },
  {
    id: 'smoked-oak',
    name: 'Smoked oak',
    light: '#ddd4c6',
    dark: '#85756a',
    coordinateOnLight: '#6f6053',
    coordinateOnDark: '#ece5da'
  },
  {
    id: 'terracotta',
    name: 'Terracotta',
    light: '#ede2d6',
    dark: '#bd7759',
    coordinateOnLight: '#a05f46',
    coordinateOnDark: '#fbeee4'
  },
  {
    id: 'linen',
    name: 'Linen',
    light: '#dfe2d5',
    dark: '#6d8a80',
    coordinateOnLight: '#56736a',
    coordinateOnDark: '#eef1e8'
  },
  {
    id: 'book',
    name: 'Book',
    light: '#f4f5f3',
    dark: '#aebac0',
    coordinateOnLight: '#4c5b66',
    coordinateOnDark: '#26333d'
  },
  {
    id: 'facet',
    name: 'Facet',
    light: '#dfe6e4',
    dark: '#648a8f',
    coordinateOnLight: '#4d7278',
    coordinateOnDark: '#eaf2f1'
  },
  {
    id: 'midnight',
    name: 'Midnight',
    light: '#8a95a9',
    dark: '#434f67',
    coordinateOnLight: '#27324a',
    coordinateOnDark: '#aebbd2'
  },
  {
    id: 'doomsday',
    name: 'Doomsday',
    light: '#aebda3',
    dark: '#306343',
    coordinateOnLight: '#1b3526',
    coordinateOnDark: '#fff3d3'
  },
  {
    id: 'god-emperor',
    name: 'God Emperor',
    light: '#ede4d4',
    dark: '#83929a',
    coordinateOnLight: '#384554',
    coordinateOnDark: '#0f1a24'
  }
] as const satisfies readonly {
  id: string
  name: string
  light: string
  dark: string
  coordinateOnLight: string
  coordinateOnDark: string
}[]

/** An 8×8 board of two colors as an SVG data URL, a1 dark. */
export function plainBoard(light: string, dark: string): string {
  let squares = ''
  for (let i = 0; i < 64; i++)
    squares += `<rect x="${i % 8}" y="${i >> 3}" width="1" height="1" fill="${((i % 8) + (i >> 3)) % 2 ? dark : light}"/>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 8 8" shape-rendering="crispEdges">${squares}</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

export type PieceStyleId = (typeof PIECE_STYLES)[number]['id']
export type BoardStyleId = (typeof BOARD_STYLES)[number]['id']
/** A set of the user's own, see own-pieces.ts. */
export type OwnPiecesId = `own-${string}`
export const isOwnPiecesId = (value: unknown): value is OwnPiecesId =>
  typeof value === 'string' && /^own-[a-z0-9-]{1,60}$/.test(value)

export const DEFAULT_PIECE_STYLE: PieceStyleId = 'cburnett'
export const DEFAULT_BOARD_STYLE: BoardStyleId = 'translucent'

/** Boards from earlier builds, and the current one that comes closest. */
const RETIRED_BOARDS: Record<string, BoardStyleId> = {
  green: 'linen',
  brown: 'ply',
  blue: 'facet',
  slate: 'facet',
  purple: 'midnight',
  coral: 'terracotta',
  sage: 'linen',
  sand: 'ply',
  ink: 'translucent',
  wood: 'ply',
  marble: 'translucent',
  'dark-blue': 'midnight',
  sky: 'facet',
  'icy-sea': 'facet',
  glass: 'translucent',
  overlay: 'translucent',
  walnut: 'ply',
  'burled-wood': 'ply',
  dash: 'ply',
  parchment: 'ply',
  tournament: 'linen',
  '8-bit': 'linen',
  stone: 'translucent',
  metal: 'facet',
  red: 'terracotta',
  orange: 'terracotta',
  bases: 'ply'
}

/** Piece sets from earlier builds, and the current one that comes closest. */
const RETIRED_PIECES: Record<string, PieceStyleId> = {
  chessnut: 'cburnett',
  fantasy: 'club',
  spatial: 'club',
  celtic: 'club',
  firi: 'boxwood',
  rhosgfx: 'boxwood',
  papercut: 'folded',
  totoy: 'stencil',
  'kiwen-suwi': 'stencil',
  shapes: 'stencil'
}

/**
 * The style a saved preference names, or the closest current one. Earlier builds shipped other
 * boards and piece sets, so an unknown name is not an error: it falls back to the default rather
 * than resetting the user's other settings.
 */
export function currentPieceStyle(value: unknown): PieceStyleId | OwnPiecesId {
  if (typeof value !== 'string') return DEFAULT_PIECE_STYLE
  if (isOwnPiecesId(value)) return value
  return (
    PIECE_STYLES.find((style) => style.id === value)?.id ??
    (Object.hasOwn(RETIRED_PIECES, value) ? RETIRED_PIECES[value] : DEFAULT_PIECE_STYLE)
  )
}

export function currentBoardStyle(value: unknown): BoardStyleId {
  if (typeof value !== 'string') return DEFAULT_BOARD_STYLE
  return (
    BOARD_STYLES.find((style) => style.id === value)?.id ??
    (Object.hasOwn(RETIRED_BOARDS, value) ? RETIRED_BOARDS[value] : DEFAULT_BOARD_STYLE)
  )
}
