// What Plyhouse's own review says about the two chess positions on the page.
// data/review.json is written by scripts/build-site-data.ts in the repository's root.
import data from '../data/review.json'

export type Grade =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'book'
  | 'inaccuracy'
  | 'mistake'
  | 'miss'
  | 'blunder'
  | 'forced'

/** Centipawns from White's side, or a mate as `#3` / `#-3`. */
export type Score = number | string

export interface PuzzleMove {
  san: string
  uci: string
  grade: Grade
  before: Score
  after: Score
  reply: string | null
  replyUci: string | null
}

export interface GameMove {
  san: string
  uci: string
  fen: string
  grade: Grade
  score: Score
  best: string | null
}

interface Player {
  name: string
  accuracy: number
}

interface ReviewData {
  engine: string
  puzzle: { fen: string; moves: PuzzleMove[] }
  game: { start: string; white: Player; black: Player; moves: GameMove[] }
}

export const { puzzle, game } = data as ReviewData

/** The mark the app puts on a move. Ordinary moves have none. */
export const GLYPHS: Partial<Record<Grade, string>> = {
  brilliant: '!!',
  great: '!',
  inaccuracy: '?!',
  mistake: '?',
  miss: '×',
  blunder: '??'
}

/** White's winning chances in percent. */
export function winning(score: Score): number {
  if (typeof score === 'string') return score.startsWith('#-') ? 0 : 100
  return 100 / (1 + Math.exp(-score / 350))
}

export function scoreText(score: Score): string {
  if (score === '#0') return 'checkmate'
  if (typeof score === 'string') return `mate in ${score.replace(/\D/g, '')}`
  return `${score < 0 ? '−' : '+'}${(Math.abs(score) / 100).toFixed(1)}`
}

export const titled = (word: string): string => word[0].toUpperCase() + word.slice(1)

/** The review opens on Morphy's knight sacrifice. */
export const FIRST_PLY = 19

/** What the page says about the game after this many half-moves. */
export function describe(ply: number): {
  name: string
  grade: Grade | null
  text: string
  spoken: string
} {
  if (!ply)
    return {
      name: 'Start',
      grade: null,
      text: 'Both sides are ready to play.',
      spoken: 'Starting position'
    }
  const { san, grade, score, best } = game.moves[ply - 1]
  const number = Math.ceil(ply / 2)
  const white = ply % 2 === 1
  const stands =
    score === '#0'
      ? 'Checkmate.'
      : typeof score === 'string'
        ? `White has ${scoreText(score)}.`
        : `White stands at ${scoreText(score)}.`
  const better = best && best !== san && grade !== 'book' ? ` Best was ${best}.` : ''
  return {
    name: white ? `${number}. ${san}` : `${number}…${san}`,
    grade,
    text: stands + better,
    spoken: `${number}${white ? '.' : '…'} ${san}`
  }
}
