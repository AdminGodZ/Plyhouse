// The two positions on the first screen.
import { cell, ends, positionOf, type Position } from './position'
import { game, puzzle } from './review'
import type { VerdictText } from './verdict'

/* Chess: the Opera Game after 9...b5. Every legal move carries Plyhouse's grade. */

export const CHESS_START = positionOf(puzzle.fen)
export const BEST = puzzle.moves.find((move) => move.grade === 'brilliant')!
/** Black's ninth move, which the page plays as it opens, and the score before it. */
export const LAST_MOVE = ends('b7b5')
export const SCORE_BEFORE_LAST = game.moves[16].score
export const CHESS_TASK: VerdictText = {
  title: 'White to move. What would you play?',
  text: `Plyhouse grades your\u00a0move. One of ${puzzle.moves.length} is brilliant.`,
  action: 'Show me'
}

/* Checkers: a triple jump that ends in a crown. */

export const CHECKERS_START: Position = new Map([
  ...[1, 3, 4, 5, 6, 7, 10, 12, 15, 23].map((n): [number, string] => [cell(n), 'b']),
  ...[13, 17, 22, 24, 27, 28, 30, 31, 32].map((n): [number, string] => [cell(n), 'w'])
])
export const CHECKERS_LAST = [cell(16), cell(23)]
export const JUMP = [27, 18, 11, 2].map(cell)
export const TAKEN = [23, 15, 7].map(cell)
export const CHECKERS_TASK: VerdictText = {
  title: 'White to move, and it has to be a jump.',
  text: 'Captures are compulsory. Choose the piece on 27, then the square where it lands.',
  action: 'Show me'
}
