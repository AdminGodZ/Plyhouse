/**
 * Piece sets ship as SVG under `src/renderer/src/assets/pieces/<id>/`. Every set allows
 * commercial use; THIRD_PARTY_NOTICES.md credits each one. Blindfold hides the pieces.
 */
export const PIECE_STYLES = [
  { id: 'cburnett', name: 'Cburnett', credit: 'Colin M. L. Burnett, BSD 3-Clause' },
  { id: 'chessnut', name: 'Chessnut', credit: 'Alexis Luengas, Apache 2.0' },
  { id: 'fantasy', name: 'Fantasy', credit: 'Maurizio Monge, MIT' },
  { id: 'spatial', name: 'Spatial', credit: 'Maurizio Monge, MIT' },
  { id: 'celtic', name: 'Celtic', credit: 'Maurizio Monge, MIT' },
  { id: 'firi', name: 'Firi', credit: 'James Faure, CC BY 4.0' },
  { id: 'papercut', name: 'Papercut', credit: 'Nikolay Anzarov, CC BY 4.0' },
  { id: 'totoy', name: 'Totoy', credit: 'Kosal Sen, CC BY 4.0' },
  { id: 'kiwen-suwi', name: 'Kiwen-suwi', credit: 'neverRare, CC BY 4.0' },
  { id: 'rhosgfx', name: 'RhosGFX', credit: 'RhosGFX, CC0 1.0' },
  { id: 'shapes', name: 'Shapes', credit: 'flugsio, CC BY-SA 4.0' },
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
 * Boards are drawn in code as SVG: two square colours, optionally with a noise texture.
 * `coordinateOnLight` labels the light squares and `coordinateOnDark` the dark ones.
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
    id: 'green',
    name: 'Green',
    light: '#eeeed5',
    dark: '#7a9a5a',
    coordinateOnLight: '#7a9a5a',
    coordinateOnDark: '#eeeed5'
  },
  {
    id: 'brown',
    name: 'Brown',
    light: '#f0d9b5',
    dark: '#b58863',
    coordinateOnLight: '#b58863',
    coordinateOnDark: '#f0d9b5'
  },
  {
    id: 'blue',
    name: 'Blue',
    light: '#dee3e6',
    dark: '#8ca2ad',
    coordinateOnLight: '#6f8794',
    coordinateOnDark: '#eef1f3'
  },
  {
    id: 'slate',
    name: 'Slate',
    light: '#d5dae1',
    dark: '#66758a',
    coordinateOnLight: '#66758a',
    coordinateOnDark: '#e6e9ee'
  },
  {
    id: 'purple',
    name: 'Purple',
    light: '#ece6f5',
    dark: '#8a79b5',
    coordinateOnLight: '#8a79b5',
    coordinateOnDark: '#f3eff9'
  },
  {
    id: 'coral',
    name: 'Coral',
    light: '#f3e1d6',
    dark: '#c4705d',
    coordinateOnLight: '#b35f4c',
    coordinateOnDark: '#f6e8df'
  },
  {
    id: 'sage',
    name: 'Sage',
    light: '#e6e9d8',
    dark: '#95a37a',
    coordinateOnLight: '#7e8c63',
    coordinateOnDark: '#eef0e3'
  },
  {
    id: 'sand',
    name: 'Sand',
    light: '#f1e7d6',
    dark: '#c6a780',
    coordinateOnLight: '#a88964',
    coordinateOnDark: '#f6efe3'
  },
  {
    id: 'ink',
    name: 'Ink',
    light: '#e4e4e4',
    dark: '#505050',
    coordinateOnLight: '#505050',
    coordinateOnDark: '#e4e4e4'
  },
  {
    id: 'wood',
    name: 'Wood',
    light: '#e2c49a',
    dark: '#a0693f',
    texture: 'wood',
    coordinateOnLight: '#8e5a33',
    coordinateOnDark: '#ecd5b1'
  },
  {
    id: 'marble',
    name: 'Marble',
    light: '#e9e6e1',
    dark: '#9a948c',
    texture: 'marble',
    coordinateOnLight: '#7d776f',
    coordinateOnDark: '#f0eee9'
  }
] as const satisfies readonly {
  id: string
  name: string
  light: string
  dark: string
  texture?: 'wood' | 'marble'
  coordinateOnLight: string
  coordinateOnDark: string
}[]

export type PieceStyleId = (typeof PIECE_STYLES)[number]['id']
export type BoardStyleId = (typeof BOARD_STYLES)[number]['id']

export const DEFAULT_PIECE_STYLE: PieceStyleId = 'cburnett'
export const DEFAULT_BOARD_STYLE: BoardStyleId = 'translucent'

/** Boards from earlier builds that have a close match here. Any other old board gets the default. */
const RETIRED_BOARDS: Record<string, BoardStyleId> = {
  'dark-blue': 'blue',
  sky: 'blue',
  'icy-sea': 'blue',
  glass: 'translucent',
  overlay: 'translucent',
  walnut: 'wood',
  'burled-wood': 'wood',
  dash: 'wood',
  parchment: 'brown',
  tournament: 'green',
  '8-bit': 'green',
  stone: 'marble',
  metal: 'slate',
  red: 'coral',
  orange: 'sand',
  bases: 'sand'
}

/**
 * The style a saved preference names, or the closest current one. Earlier builds shipped other
 * boards and piece sets, so an unknown name is not an error: it falls back to the default rather
 * than resetting the user's other settings.
 */
export function currentPieceStyle(value: unknown): PieceStyleId {
  return PIECE_STYLES.find((style) => style.id === value)?.id ?? DEFAULT_PIECE_STYLE
}

export function currentBoardStyle(value: unknown): BoardStyleId {
  if (typeof value !== 'string') return DEFAULT_BOARD_STYLE
  return (
    BOARD_STYLES.find((style) => style.id === value)?.id ??
    (Object.hasOwn(RETIRED_BOARDS, value) ? RETIRED_BOARDS[value] : DEFAULT_BOARD_STYLE)
  )
}
