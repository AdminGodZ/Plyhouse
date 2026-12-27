import { Chess, DEFAULT_POSITION, type Color, type Square } from 'chess.js'
import type { GameDocument, GameNode, LibraryEntry } from './types'

const id = (): string => crypto.randomUUID()
/** Colours the board draws arrows in: plain right-drag, Shift and Alt. */
export const BOARD_ARROW_COLORS = { yellow: '#e3a83c', red: '#d4563a', green: '#4f9a6a' }
/**
 * Checks a starting position beyond chess.js: it accepts a FEN whose side not to
 * move is in check (Stockfish crashes on it) and castling rights without the
 * king and rook at home (it then generates a castle that moves the king alone).
 * Returns the FEN with impossible castling rights dropped.
 */
export function setupPosition(fen: string): string {
  const board = new Chess(fen)
  const fields = board.fen().split(' ')
  const has = (square: Square, type: string, color: Color): boolean => {
    const piece = board.get(square)
    return piece?.type === type && piece.color === color
  }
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
  const waiting = position
    .board()
    .flat()
    .find((piece) => piece?.type === 'k' && piece.color !== mover)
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
function chessChild(game: GameDocument, from: string, to?: string, promotion = 'q'): GameNode {
  const parent = game.nodes[game.currentId]
  const chess = new Chess(parent.fen)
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
/** Deletes a node and everything after it, leaving its parent as the current position. */
export function removeNode(game: GameDocument, nodeId: string): GameDocument {
  const node = game.nodes[nodeId]
  if (!node?.parentId) return game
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
    review: undefined,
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
  if (input.length > 2_000_000) throw new Error('PGN exceeds the 2 MB limit.')
  const text = input.trim()
  if (!text) throw new Error('Paste a PGN game or FEN position.')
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
  const tokens = body.match(/\{[^}]*\}|;[^\n]*|\(|\)|\$\d+|[^\s(){}]+/g) || []
  const stack: string[] = []
  let moves = 0
  let finished = false
  /** Comments read after "(" but before the variation's first move. */
  let leading: string[] | null = null
  const annotate = (node: GameNode, token: string): void => {
    const rawComment = (token.startsWith('{') ? token.slice(1, -1) : token.slice(1)).trim()
    const arrowColors: Record<string, string> = {
      G: '#15803d',
      R: '#dc2626',
      B: '#2563eb',
      Y: '#ca8a04'
    }
    const comment = rawComment
      .replace(/\[%cal\s+([^\]]+)\]/g, (_, arrows: string) => {
        for (const entry of arrows.split(',')) {
          const match = entry.trim().match(/^([GRBY])([a-h][1-8])([a-h][1-8])$/)
          if (match)
            node.arrows.push({ from: match[2], to: match[3], color: arrowColors[match[1]] })
        }
        return ''
      })
      .trim()
    node.comment = [node.comment, comment].filter(Boolean).join(' ')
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
      if (!parentId) throw new Error('Variation has no preceding move.')
      stack.push(game.currentId)
      game.currentId = parentId
      leading = []
    } else if (token === ')') {
      const currentId = stack.pop()
      if (!currentId) throw new Error('Unbalanced PGN variations.')
      for (const comment of leading ?? []) annotate(game.nodes[game.currentId], comment)
      leading = null
      game.currentId = currentId
    } else if (token.startsWith('$')) game.nodes[game.currentId].nags.push(Number(token.slice(1)))
    else if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(token)) {
      if (!stack.length) {
        game.headers.Result = token
        finished = true
      }
    } else if (token !== '...' && token !== 'e.p.') {
      if (finished && !stack.length) throw new Error('Import one game at a time.')
      if (++moves > 10000) throw new Error('Game exceeds the 10,000 move limit.')
      try {
        const node = chessChild(game, token)
        if (!game.nodes[node.id]) {
          game.nodes[game.currentId].children.push(node.id)
          game.nodes[node.id] = node
        }
        game.currentId = node.id
        const suffix = token.match(/([!?]+)$/)?.[1]
        const annotation = suffix
          ? ({ '!': 1, '?': 2, '!!': 3, '??': 4, '!?': 5, '?!': 6 } as Record<string, number>)[
              suffix
            ]
          : undefined
        if (annotation) game.nodes[game.currentId].nags.push(annotation)
      } catch {
        throw new Error(`Invalid PGN move: ${token}`)
      }
      // A comment that opens a variation describes it, not the move it branches from.
      for (const comment of leading ?? []) annotate(game.nodes[game.currentId], comment)
      leading = null
    }
  }
  if (stack.length) throw new Error('Unbalanced PGN variations.')
  if (!moves && !Object.keys(headers).length)
    throw new Error('No chess moves found. Paste a PGN game or a valid FEN.')
  return { ...game, currentId: game.rootId }
}
export function exportPgn(game: GameDocument): string {
  const initial = game.nodes[game.rootId].fen
  const headers = { ...game.headers }
  if (initial !== DEFAULT_POSITION) {
    headers.SetUp = '1'
    headers.FEN = initial
  }
  const tags = Object.entries(headers)
    .map(([key, value]) => `[${key} "${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`)
    .join('\n')
  const annotationText = (node: GameNode): string => {
    const colors: Record<string, string> = {
      '#15803d': 'G',
      '#dc2626': 'R',
      '#2563eb': 'B',
      '#ca8a04': 'Y',
      [BOARD_ARROW_COLORS.yellow]: 'Y',
      [BOARD_ARROW_COLORS.red]: 'R',
      [BOARD_ARROW_COLORS.green]: 'G',
      green: 'G',
      red: 'R',
      blue: 'B',
      yellow: 'Y'
    }
    const arrows = node.arrows
      .filter((arrow) => /^[a-h][1-8]$/.test(arrow.from) && /^[a-h][1-8]$/.test(arrow.to))
      .map(
        (arrow) =>
          `${colors[arrow.color || BOARD_ARROW_COLORS.yellow] || 'G'}${arrow.from}${arrow.to}`
      )
    return [node.comment.replace(/[{}]/g, ''), arrows.length ? `[%cal ${arrows.join(',')}]` : '']
      .filter(Boolean)
      .join(' ')
  }
  const render = (nodeId: string, first: boolean, siblings: boolean): string => {
    const node = game.nodes[nodeId]
    const parent = game.nodes[node.parentId!]
    const fields = parent.fen.split(' ')
    const prefix = fields[1] === 'w' ? `${fields[5]}. ` : first ? `${fields[5]}... ` : ''
    let text = prefix + node.san
    if (node.nags.length) text += ' ' + node.nags.map((n) => `$${n}`).join(' ')
    const annotation = annotationText(node)
    if (annotation) text += ` {${annotation}}`
    const variations = siblings ? parent.children.slice(1) : []
    for (const sibling of variations) text += ` (${render(sibling, true, false)})`
    // A Black move after a comment or variation needs its own move number ("2... Nc6").
    if (node.children.length)
      text += ' ' + render(node.children[0], !!annotation || variations.length > 0, true)
    return text
  }
  const first = game.nodes[game.rootId].children[0]
  const initialComment = annotationText(game.nodes[game.rootId])
  return (
    tags +
    '\n\n' +
    (initialComment ? `{${initialComment}} ` : '') +
    (first ? render(first, true, true) + ' ' : '') +
    (headers.Result || '*')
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
