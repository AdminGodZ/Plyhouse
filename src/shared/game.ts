import { Chess, DEFAULT_POSITION, type Color, type Square } from 'chess.js'
import { CHESS_SQUARES, readDrawings, writeDrawings } from './drawings'
import {
  EARLY_VARIATION,
  MAX_GAME_TEXT,
  MAX_MOVE_TEXT,
  NoGame,
  SEVERAL_GAMES,
  TOO_MANY_MOVES,
  UNBALANCED,
  commentIn,
  gameTokens,
  isAnnotation,
  joinComments,
  refusedMove,
  writeMoves
} from './game-file'
import type { GameDocument, GameNode, LibraryEntry } from './types'

const id = (): string => crypto.randomUUID()
/**
 * Checks a starting position beyond chess.js: it accepts a FEN whose side not to
 * move is in check (Stockfish crashes on it), castling rights without the
 * king and rook at home (it then generates a castle that moves the king alone)
 * and an en passant square that no pawn passed (it then fails to list the moves).
 * Returns the FEN with impossible castling rights and en passant squares dropped.
 */
export function setupPosition(fen: string): string {
  let board = new Chess(fen)
  const has = (square: Square, type: string, color: Color): boolean => {
    const piece = board.get(square)
    return piece?.type === type && piece.color === color
  }
  const given = fen.trim().split(/\s+/)
  if (given[3] && given[3] !== '-') {
    // The square is empty, like the one the pawn came from, and the pawn is just past it.
    const [file] = given[3]
    const [from, to, color]: [string, string, Color] =
      board.turn() === 'w' ? ['7', '5', 'b'] : ['2', '4', 'w']
    const passed =
      !board.get(given[3] as Square) &&
      !board.get((file + from) as Square) &&
      has((file + to) as Square, 'p', color)
    // Loaded again, because fen() already tries the capture and leaves an impossible one behind.
    if (!passed) board = new Chess(given.with(3, '-').join(' '))
  }
  const fields = board.fen().split(' ')
  fields[2] =
    [...fields[2]]
      .filter((right) => {
        const color: Color = right === right.toUpperCase() ? 'w' : 'b'
        const rank = color === 'w' ? '1' : '8'
        const rook = right.toLowerCase() === 'k' ? 'h' : 'a'
        return has(`e${rank}` as Square, 'k', color) && has(`${rook}${rank}` as Square, 'r', color)
      })
      .join('') || '-'
  const position = new Chess(fields.join(' '))
  const mover = position.turn()
  const pieces = position
    .board()
    .flat()
    .filter((piece) => piece !== null)
  // Stockfish refuses them too, and dozens of queens keep the window busy for seconds.
  for (const color of ['w', 'b'])
    if (pieces.filter((piece) => piece.color === color).length > 16)
      throw new Error(
        `Illegal position: ${color === 'w' ? 'White' : 'Black'} has more than 16 pieces.`
      )
  const waiting = pieces.find((piece) => piece.type === 'k' && piece.color !== mover)
  if (waiting && position.isAttacked(waiting.square, mover))
    throw new Error(
      `Illegal position: ${mover === 'w' ? 'Black' : 'White'} is in check but it is not their move.`
    )
  return position.fen()
}
export function createGame(fen = DEFAULT_POSITION, title = 'Untitled study'): GameDocument {
  const chess = new Chess(setupPosition(fen))
  const rootId = id()
  return {
    id: id(),
    title,
    rootId,
    currentId: rootId,
    updatedAt: new Date().toISOString(),
    headers: { White: 'White', Black: 'Black', Result: '*' },
    nodes: {
      [rootId]: {
        id: rootId,
        parentId: null,
        children: [],
        fen: chess.fen(),
        san: '',
        uci: '',
        comment: '',
        nags: [],
        arrows: []
      }
    }
  }
}
export function addMove(
  game: GameDocument,
  from: string,
  to?: string,
  promotion = 'q'
): GameDocument {
  const parent = game.nodes[game.currentId]
  const node = chessChild(game, from, to, promotion)
  if (game.nodes[node.id]) return { ...game, currentId: node.id }
  const changesMainline =
    game.review &&
    parent.children.length === 0 &&
    (parent.id === game.rootId || mainline(game).some((node) => node.id === parent.id))
  return {
    ...game,
    currentId: node.id,
    updatedAt: new Date().toISOString(),
    review: changesMainline ? undefined : game.review,
    nodes: {
      ...game.nodes,
      [parent.id]: { ...parent, children: [...parent.children, node.id] },
      [node.id]: node
    }
  }
}

/** Resolve a legal child without changing the tree. Interactive edits copy it, import owns it. */
function chessChild(
  game: GameDocument,
  from: string,
  to?: string,
  promotion = 'q',
  chess = new Chess(game.nodes[game.currentId].fen)
): GameNode {
  const parent = game.nodes[game.currentId]
  const move = to ? chess.move({ from, to, promotion }) : chess.move(from)
  const uci = move.from + move.to + (move.promotion || '')
  const existing = parent.children.find((child) => game.nodes[child].uci === uci)
  if (existing) return game.nodes[existing]
  return {
    id: id(),
    parentId: parent.id,
    children: [],
    fen: move.after,
    san: move.san,
    uci,
    comment: '',
    nags: [],
    arrows: []
  }
}
export function mainline(game: Pick<GameDocument, 'nodes' | 'rootId'>): GameNode[] {
  const result: GameNode[] = []
  let current = game.nodes[game.rootId]
  while (current.children.length) {
    current = game.nodes[current.children[0]]
    result.push(current)
  }
  return result
}
export function pathTo(game: GameDocument, nodeId = game.currentId): GameNode[] {
  const result: GameNode[] = []
  let node = game.nodes[nodeId]
  while (node.parentId) {
    result.push(node)
    node = game.nodes[node.parentId]
  }
  return result.reverse()
}
export function chessAt(game: GameDocument, nodeId = game.currentId): Chess {
  const chess = new Chess(game.nodes[game.rootId].fen)
  for (const node of pathTo(game, nodeId)) chess.move(node.san)
  return chess
}
/** Whether a side only passes, written `--` in a PGN. Annotated games show threats so. */
export const isNullMove = (uci: string): boolean => /^([a-h][1-8])\1$/.test(uci)
/** The line to the current position as engines get it. They can't pass, so it starts after that. */
export function historyOf(game: GameDocument): { initialFen: string; moves: string[] } {
  const line = pathTo(game)
  const pass = line.findLastIndex(({ uci }) => isNullMove(uci))
  return {
    initialFen: (line[pass] ?? game.nodes[game.rootId]).fen,
    moves: line.slice(pass + 1).map(({ uci }) => uci)
  }
}
/**
 * One board for line after line. The next one is mostly the last one and a move, so only the moves
 * that differ are taken back and played.
 */
export class LineBoard {
  private board = new Chess()
  private initial: string | undefined
  private moves: string[] = []
  /** The board after `line` (in UCI) from `initial`. Throws at the first illegal move. */
  after(initial: string, line: readonly string[]): Chess {
    const { board, moves } = this
    let common = 0
    if (this.initial === initial)
      while (common < line.length && moves[common] === line[common]) common++
    // Start again for a jump near the start rather than taking back a whole game.
    if (this.initial !== initial || moves.length - common > common) {
      this.initial = undefined
      board.load(initial)
      this.initial = initial
      moves.length = common = 0
    }
    while (moves.length > common) {
      board.undo()
      moves.pop()
    }
    for (const move of line.slice(common)) {
      board.move(
        isNullMove(move)
          ? null
          : { from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] }
      )
      moves.push(move)
    }
    return board
  }
}
/**
 * Deletes a node and everything after it, leaving its parent as the current position. The review
 * grades the main line, so it stays when only a side line goes.
 */
export function removeNode(game: GameDocument, nodeId: string): GameDocument {
  const node = game.nodes[nodeId]
  if (!node?.parentId) return game
  const changesMainline = game.review && mainline(game).some((node) => node.id === nodeId)
  const nodes = { ...game.nodes }
  const drop = [nodeId]
  while (drop.length) {
    const id = drop.pop()!
    drop.push(...nodes[id].children)
    delete nodes[id]
  }
  const parent = nodes[node.parentId]
  nodes[parent.id] = { ...parent, children: parent.children.filter((child) => child !== nodeId) }
  return {
    ...game,
    nodes,
    currentId: parent.id,
    review: changesMainline ? undefined : game.review,
    updatedAt: new Date().toISOString()
  }
}
export function promoteVariation(game: GameDocument, nodeId: string): GameDocument {
  const nodes = { ...game.nodes }
  let changed = false
  let node = nodes[nodeId]
  while (node.parentId) {
    const parent = nodes[node.parentId]
    if (parent.children[0] !== node.id) changed = true
    nodes[parent.id] = {
      ...parent,
      children: [node.id, ...parent.children.filter((child) => child !== node.id)]
    }
    node = parent
  }
  return changed ? { ...game, nodes, review: undefined, updatedAt: new Date().toISOString() } : game
}
export function importPgn(input: string): GameDocument {
  if (input.length > MAX_GAME_TEXT) throw new Error('PGN exceeds the 2 MB limit.')
  const text = input.trim()
  if (!text) throw new NoGame()
  if (/^[rnbqkpRNBQKP1-8/]+\s+[wb](?:\s|$)/.test(text)) {
    // A bare FEN may omit its trailing fields; fill in the usual defaults.
    const fields = text.split(/\s+/)
    const defaults = ['', '', '-', '-', '0', '1']
    return createGame(defaults.map((value, i) => fields[i] ?? value).join(' '), 'Custom position')
  }
  // Tag pairs only form the header section before the movetext. The same
  // pattern inside a comment is comment text, not a header.
  const headers: Record<string, string> = {}
  const tag = /^\s*\[([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\]/
  let body = text
  for (let match = tag.exec(body); match; match = tag.exec(body)) {
    headers[match[1]] = match[2].replace(/\\(["\\])/g, '$1')
    body = body.slice(match[0].length)
  }
  const game = createGame(
    headers.FEN || DEFAULT_POSITION,
    headers.White && headers.Black ? `${headers.White} vs ${headers.Black}` : 'Imported game'
  )
  game.headers = { ...game.headers, ...headers }
  const tokens = gameTokens(body)
  const stack: string[] = []
  // One board follows the moves. Setting up a new one for each took most of the time.
  let board = new Chess(game.nodes[game.rootId].fen)
  let boardAt = game.rootId
  let moves = 0
  let finished = false
  const refused = (move: string): Error =>
    refusedMove(move, game, moves === 1 && !Object.keys(headers).length, body)
  /** Comments read after "(" but before the variation's first move. */
  let leading: string[] | null = null
  const annotate = (node: GameNode, token: string): void => {
    const { text, drawings } = readDrawings(commentIn(token), CHESS_SQUARES)
    node.arrows.push(...drawings)
    node.comment = joinComments(node.comment, text)
  }
  for (const raw of tokens) {
    const token =
      raw.startsWith('{') || raw.startsWith(';') ? raw : raw.replace(/^\d+\.(?:\.\.)?/, '')
    if (!token) continue
    if (token.startsWith('{') || token.startsWith(';')) {
      if (leading) {
        leading.push(token)
        continue
      }
      annotate(game.nodes[game.currentId], token)
    } else if (token === '(') {
      const parentId = game.nodes[game.currentId].parentId
      if (!parentId) throw new Error(EARLY_VARIATION)
      stack.push(game.currentId)
      game.currentId = parentId
      leading = []
    } else if (token === ')') {
      const currentId = stack.pop()
      if (!currentId) throw new Error(UNBALANCED)
      for (const comment of leading ?? []) annotate(game.nodes[game.currentId], comment)
      leading = null
      game.currentId = currentId
    } else if (token.startsWith('$')) {
      const nag = Number(token.slice(1))
      if (isAnnotation(nag)) game.nodes[game.currentId].nags.push(nag)
    } else if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(token)) {
      if (!stack.length) {
        game.headers.Result = token
        finished = true
      }
    } else if (token !== '...' && token !== 'e.p.') {
      if (finished && !stack.length) throw new Error(SEVERAL_GAMES)
      if (++moves > 10000) throw new Error(TOO_MANY_MOVES)
      if (token.length > MAX_MOVE_TEXT) throw refused(token)
      try {
        if (boardAt !== game.currentId) board = new Chess(game.nodes[game.currentId].fen)
        const node = chessChild(game, token, undefined, undefined, board)
        if (!game.nodes[node.id]) {
          game.nodes[game.currentId].children.push(node.id)
          game.nodes[node.id] = node
        }
        game.currentId = boardAt = node.id
        const suffix = token.match(/([!?]+)$/)?.[1]
        const annotation = suffix
          ? ({ '!': 1, '?': 2, '!!': 3, '??': 4, '!?': 5, '?!': 6 } as Record<string, number>)[
              suffix
            ]
          : undefined
        if (annotation) game.nodes[game.currentId].nags.push(annotation)
      } catch {
        throw refused(token)
      }
      // A comment that opens a variation describes it, not the move it branches from.
      for (const comment of leading ?? []) annotate(game.nodes[game.currentId], comment)
      leading = null
    }
  }
  if (stack.length) throw new Error(UNBALANCED)
  if (!moves && !Object.keys(headers).length) throw new NoGame()
  return { ...game, currentId: game.rootId }
}
export function exportPgn(game: GameDocument): string {
  const initial = game.nodes[game.rootId].fen
  const headers = { ...game.headers }
  // It is also written behind the moves, where any other text would read as more of them.
  if (!/^(?:1-0|0-1|1\/2-1\/2)$/.test(headers.Result)) headers.Result = '*'
  if (initial !== DEFAULT_POSITION) {
    headers.SetUp = '1'
    headers.FEN = initial
  }
  const tags = Object.entries(headers)
    .map(([key, value]) => `[${key} "${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`)
    .join('\n')
  const annotationText = (node: GameNode): string =>
    [node.comment.replace(/[{}]/g, ''), writeDrawings(node.arrows, CHESS_SQUARES)]
      .filter(Boolean)
      .join(' ')
  const moves = writeMoves(game, (node, parent, _, numbered) => {
    const fields = parent.fen.split(' ')
    // A Black move after a comment or variation needs its own move number ("2... Nc6").
    const number = fields[1] === 'w' ? `${fields[5]}. ` : numbered ? `${fields[5]}... ` : ''
    return [number + node.san, annotationText(node)]
  })
  const initialComment = annotationText(game.nodes[game.rootId])
  return (
    tags +
    '\n\n' +
    (initialComment ? `{${initialComment}} ` : '') +
    (moves && moves + ' ') +
    headers.Result
  )
}
export function toLibraryEntry(game: GameDocument): LibraryEntry {
  const moves = mainline(game)
  return {
    id: game.id,
    kind: game.kind ?? 'chess',
    title: game.title,
    updatedAt: game.updatedAt,
    white: game.headers.White || 'White',
    black: game.headers.Black || 'Black',
    result: game.headers.Result || '*',
    moves: moves.length,
    fen: (moves.at(-1) ?? game.nodes[game.rootId]).fen
  }
}
export function pvToSan(fen: string, pv: string[]): string[] {
  const chess = new Chess(fen)
  const result: string[] = []
  for (const uci of pv) {
    try {
      result.push(chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san)
    } catch {
      break
    }
  }
  return result
}
