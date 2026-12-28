/** What the game files of chess (PGN) and checkers (PDN) have in common. */

/**
 * The parts of a game's moves: comments, brackets, annotations and words. A comment that is never
 * closed runs to the end, like the rest of these: searching on for its end from every `{` takes
 * minutes in a long text.
 */
export function gameTokens(moves: string): string[] {
  return moves.match(/\{[^}]*(?:\}|$)|;[^\n]*|\(|\)|\$\d+|[^\s(){}]+/g) ?? []
}

/** The text of a comment token. */
export function commentIn(token: string): string {
  return token.startsWith('{') ? token.slice(1).replace(/\}$/, '') : token.slice(1)
}

/** The longest comment that a study may hold on one position. */
export const MAX_COMMENT_LENGTH = 100_000

export function checkComment(comment: string): void {
  if (comment.length > MAX_COMMENT_LENGTH)
    throw new Error('A comment has at most 100,000 characters.')
}

/** A comment and one more on the same move. Checked at once: joining thousands of them takes long. */
export function joinComments(before: string, next: string): string {
  const comment = [before, next].filter(Boolean).join(' ')
  checkComment(comment)
  return comment
}

/** The start of a stranger's text, for a message about it. */
export function quoted(text: string): string {
  return text.length > 40 ? `${text.slice(0, 40)}…` : text
}

/** The longest text or text file that is read as a game. */
export const MAX_GAME_TEXT = 2_000_000

/** No move is longer than this. Rules take very long to refuse a word of a million letters. */
export const MAX_MOVE_TEXT = 100

/** The numbers that annotate a move ($1 is "good move") end at 255. */
export const isAnnotation = (nag: unknown): nag is number =>
  Number.isInteger(nag) && Number(nag) >= 0 && Number(nag) <= 255

/** The text holds no game at all, unlike a game with a mistake in it. */
export class NoGame extends Error {
  constructor(message = 'Paste moves, PGN, PDN, FEN or a picture of a board.') {
    super(message)
  }
}

/** A move that the rules forbid after the last one of `game`. */
export class WrongMove<Game = unknown> extends Error {
  constructor(
    readonly move: string,
    readonly game: Game
  ) {
    super(`Invalid move: ${quoted(move)}`)
  }
}

/** What to throw for a move that cannot be played. Text that is no game fails at its first word. */
export function refusedMove<Game>(move: string, game: Game, first: boolean, body: string): Error {
  if (first && /^https?:/.test(move))
    return new NoGame('Plyhouse doesn’t open links. Copy the game’s PGN instead.')
  const looksLikeMoves = /^\s*(?:\d+\s*\.|[NBRQK]?[a-h]?[1-8]?x?[a-h][1-8]|O-O|0-0|\d+[-x]\d)/.test(
    body
  )
  return first && !looksLikeMoves ? new NoGame() : new WrongMove(move, game)
}

export const UNBALANCED = 'A bracket around a variation is missing.'
export const SEVERAL_GAMES = 'There is more than one game in it. Paste one at a time.'
export const TOO_MANY_MOVES = 'A game has at most 10,000 moves.'
export const EARLY_VARIATION = 'A variation starts before the first move.'

interface TreeNode {
  parentId: string | null
  children: string[]
  nags: number[]
}

/**
 * Writes all moves after the root, each variation in brackets behind the move it replaces.
 * `write` gives a move's own text and its comment. `ply` counts the moves before it, and `numbered`
 * says that it needs its number even for the side that moves second.
 */
export function writeMoves<Node extends TreeNode>(
  { nodes, rootId }: { nodes: Record<string, Node>; rootId: string },
  write: (node: Node, parent: Node, ply: number, numbered: boolean) => [string, string]
): string {
  const [first] = nodes[rootId].children
  let text = ''
  // An own list of what comes next, last one first: thousands of moves are too deep for calls.
  type Move = { id: string; ply: number; numbered: boolean; siblings: boolean }
  const next: (Move | string)[] = first
    ? [{ id: first, ply: 0, numbered: true, siblings: true }]
    : []
  for (let part = next.pop(); part !== undefined; part = next.pop()) {
    if (typeof part === 'string') {
      text += part
      continue
    }
    const { id, ply, numbered, siblings } = part
    const node = nodes[id]
    const parent = nodes[node.parentId!]
    const [move, comment] = write(node, parent, ply, numbered)
    text += [move, ...node.nags.filter(isAnnotation).map((nag) => `$${nag}`)].join(' ')
    if (comment) text += ` {${comment}}`
    const variations = siblings ? parent.children.slice(1) : []
    if (node.children.length)
      next.push(
        {
          id: node.children[0],
          ply: ply + 1,
          numbered: !!comment || variations.length > 0,
          siblings: true
        },
        ' '
      )
    for (const variation of variations.reverse())
      next.push(')', { id: variation, ply, numbered: true, siblings: false }, ' (')
  }
  return text
}
