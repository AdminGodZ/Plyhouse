import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  bookNumber,
  checkersBookMoves,
  openCheckersBook,
  packNumbers
} from '../src/main/checkers-book'
import { START_FEN, applyMove, legalMoves, parseFen, toFen } from '../src/shared/games/checkers'

/** The positions of a game, from its moves. */
function positions(moves: string, from = START_FEN): string[] {
  const fens = [from]
  for (const move of moves.split(' ').filter(Boolean))
    fens.push(toFen(applyMove(parseFen(fens.at(-1)!), move)))
  return fens
}
const bookMoves = (moves: string, from?: string): Promise<number> =>
  checkersBookMoves(positions(moves, from))

test('a packed book tells its positions, and the bad moves to them, from everything else', () => {
  const texts = Array.from({ length: 500 }, (_, i) => `position ${i}`)
  const { has, isBook } = openCheckersBook({
    positions: packNumbers([
      ...[0, 1, 127, 128, 300, 2 ** 31, 2 ** 32 - 1],
      ...texts.map(bookNumber)
    ]),
    exceptions: packNumbers([bookNumber('bad position 3')])
  })
  for (const text of texts) assert.ok(has(text) && isBook('good', text))
  assert.ok(!has('position 500') && !isBook('good', 'position 500'))
  assert.ok(!isBook('bad', 'position 3') && isBook('bad', 'position 4'))
})

/** The three-move deck of the American Checker Federation, without the barred openings. */
const CARDS = `
  9-13 21-17 5-9, 9-13 21-17 6-9, 9-13 22-17 13x22, 9-13 22-18 6-9, 9-13 22-18 10-14,
  9-13 22-18 10-15, 9-13 22-18 11-15, 9-13 22-18 11-16, 9-13 22-18 12-16, 9-13 23-18 5-9,
  9-13 23-18 6-9, 9-13 23-18 10-15, 9-13 23-18 11-15, 9-13 23-18 11-16, 9-13 23-18 12-16,
  9-13 23-19 5-9, 9-13 23-19 6-9, 9-13 23-19 10-14, 9-13 23-19 10-15, 9-13 23-19 11-16,
  9-13 24-19 5-9, 9-13 24-19 6-9, 9-13 24-19 10-14, 9-13 24-19 11-15, 9-13 24-19 11-16,
  9-13 24-20 5-9, 9-13 24-20 6-9, 9-13 24-20 10-14, 9-13 24-20 10-15, 9-13 24-20 11-15,
  9-13 24-20 11-16, 9-14 22-17 5-9, 9-14 22-17 6-9, 9-14 22-17 11-15, 9-14 22-17 11-16,
  9-14 22-18 5-9, 9-14 22-18 10-15, 9-14 22-18 11-15, 9-14 22-18 11-16, 9-14 23-18 14x23,
  9-14 23-19 5-9, 9-14 23-19 11-16, 9-14 23-19 14-18, 9-14 24-19 5-9, 9-14 24-19 11-15,
  9-14 24-19 11-16, 9-14 24-20 5-9, 9-14 24-20 10-15, 9-14 24-20 11-15, 9-14 24-20 11-16,
  10-14 22-17 7-10, 10-14 22-17 9-13, 10-14 22-17 11-15, 10-14 22-17 11-16, 10-14 22-17 14-18,
  10-14 22-18 6-10, 10-14 22-18 7-10, 10-14 22-18 11-15, 10-14 22-18 11-16, 10-14 22-18 12-16,
  10-14 23-18 14x23, 10-14 23-19 6-10, 10-14 23-19 7-10, 10-14 23-19 11-15, 10-14 23-19 11-16,
  10-14 23-19 14-18, 10-14 24-19 6-10, 10-14 24-19 7-10, 10-14 24-19 11-16, 10-14 24-19 14-18,
  10-14 24-20 6-10, 10-14 24-20 7-10, 10-14 24-20 11-15, 10-14 24-20 11-16, 10-14 24-20 14-18,
  10-15 21-17 6-10, 10-15 21-17 7-10, 10-15 21-17 9-13, 10-15 21-17 11-16, 10-15 21-17 15-18,
  10-15 22-17 6-10, 10-15 22-17 7-10, 10-15 22-17 9-13, 10-15 22-17 11-16, 10-15 22-17 15-19,
  10-15 22-18 15x22, 10-15 23-18 6-10, 10-15 23-18 7-10, 10-15 23-18 9-14, 10-15 23-18 11-16,
  10-15 23-18 12-16, 10-15 23-19 6-10, 10-15 23-19 7-10, 10-15 23-19 11-16, 10-15 24-19 15x24,
  10-15 24-20 6-10, 10-15 24-20 7-10, 10-15 24-20 15-19, 11-15 21-17 8-11, 11-15 21-17 9-13,
  11-15 21-17 9-14, 11-15 21-17 15-19, 11-15 22-17 8-11, 11-15 22-17 9-13, 11-15 22-17 15-18,
  11-15 22-17 15-19, 11-15 22-18 15x22, 11-15 23-18 8-11, 11-15 23-18 9-14, 11-15 23-18 10-14,
  11-15 23-18 12-16, 11-15 23-18 15-19, 11-15 23-19 8-11, 11-15 23-19 9-13, 11-15 23-19 9-14,
  11-15 24-19 15x24, 11-15 24-20 8-11, 11-15 24-20 12-16, 11-15 24-20 15-18, 11-16 21-17 7-11,
  11-16 21-17 8-11, 11-16 21-17 9-13, 11-16 21-17 9-14, 11-16 21-17 16-20, 11-16 22-17 7-11,
  11-16 22-17 8-11, 11-16 22-17 9-13, 11-16 22-17 16-20, 11-16 22-18 7-11, 11-16 22-18 8-11,
  11-16 22-18 16-19, 11-16 22-18 16-20, 11-16 23-18 7-11, 11-16 23-18 8-11, 11-16 23-18 9-14,
  11-16 23-18 10-14, 11-16 23-18 16-20, 11-16 23-19 16x23, 11-16 24-19 7-11, 11-16 24-19 8-11,
  11-16 24-19 16-20, 11-16 24-20 7-11, 11-16 24-20 16-19, 12-16 21-17 9-13, 12-16 21-17 9-14,
  12-16 21-17 16-19, 12-16 21-17 16-20, 12-16 22-17 16-19, 12-16 22-17 16-20, 12-16 22-18 16-19,
  12-16 22-18 16-20, 12-16 23-18 16-19, 12-16 23-18 16-20, 12-16 24-19 16-20, 12-16 24-20 8-12,
  12-16 24-20 10-15`

test('every opening that is drawn from cards is Book, in any order of moves, and no other', async () => {
  const cards = new Set(
    CARDS.trim()
      .split(/,\s*/)
      .map((moves) => positions(moves).at(-1)!)
  )
  assert.equal(cards.size, 156)
  const next = (moves: string): string[] =>
    legalMoves(parseFen(positions(moves).at(-1)!)).map(({ text }) => `${moves} ${text}`.trim())
  const openings = next('').flatMap(next).flatMap(next)
  assert.equal(openings.length, 302)
  for (const moves of openings)
    assert.equal((await bookMoves(moves)) === 3, cards.has(positions(moves).at(-1)!), moves)
})

test('a move from the book must hold up, whichever way its position is reached', async () => {
  // 19-16 gives a man away. Regicide's book has the position, to know the answer.
  assert.equal(await bookMoves('10-14 23-19 7-10 19-16'), 3)
  // Two ways to one position. In the second, 23-18 is played a move too early.
  assert.equal(await bookMoves('11-16 21-17 9-13 23-18 7-11'), 5)
  assert.equal(await bookMoves('11-16 23-18 9-13 21-17 7-11'), 3)
  // 12-16 costs little by its score, but loses when the game is played on.
  assert.equal(await bookMoves('10-14 23-19 9-13 24-20 7-10 28-24 12-16'), 6)
  // The way to a barred opening.
  assert.equal(await bookMoves('9-13 21-17 10-14'), 2)
})

test('the book goes on after a forced move and from its own positions', async () => {
  // 18x11 is the only legal move.
  const opening = '9-13 22-18 11-15 18x11'
  assert.equal(await bookMoves(`${opening} 8x15`), 5)
  assert.equal(await bookMoves('8x15', positions(opening).at(-1)), 1)
  assert.equal(await bookMoves('18x9x2x11x18', 'B:W6,7,14,15:BK18'), 0)
  // The move leads into the book, from a position that isn't there.
  assert.equal(await bookMoves('17-14', 'W:W17,20,25,26,27,28,30:B1,2,5,7,8,12,18'), 0)
  assert.equal(await bookMoves(''), 0)
})
