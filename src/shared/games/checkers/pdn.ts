/**
 * Checkers games as a tree of positions, with PDN import and export. The tree has the shape of
 * the chess GameDocument in src/shared/game.ts (nodes keyed by id, first child = main line,
 * later children = variations), with the move in Regicide's text instead of SAN/UCI.
 *
 * PDN results are written the English-checkers way, from Black's side first: `2-0` Black won,
 * `0-2` White won, `1-1` drawn, `*` unknown. Import also reads `1-0`, `0-1` and `1/2-1/2` (which
 * Regicide's match runner writes) and stores them in the first form.
 */
import { CHECKERS_SQUARES, readDrawings, writeDrawings } from '../../drawings'
import type { Arrow } from '../../types'
import { START_FEN, parseFen, toFen, type CheckersPosition } from './board'
import { applyMove, findMove, type CheckersMove } from './moves'

export interface CheckersGameNode {
  id: string
  parentId: string | null
  children: string[]
  /** PDN FEN of the position after the move (the setup position at the root). */
  fen: string
  /** The move that led here, in Regicide's text (`11-15`, `11x18x25`); empty at the root. */
  move: string
  comment: string
  nags: number[]
  arrows: Arrow[]
}

export interface CheckersGame {
  headers: Record<string, string>
  rootId: string
  currentId: string
  nodes: Record<string, CheckersGameNode>
}

const newId = (): string => crypto.randomUUID()

const RESULTS: Record<string, string> = {
  '2-0': '2-0',
  '0-2': '0-2',
  '1-1': '1-1',
  '*': '*',
  '1-0': '2-0',
  '0-1': '0-2',
  '1/2-1/2': '1-1'
}

/** A PDN result in the `2-0`/`0-2`/`1-1`/`*` form (unknown values become `*`). */
export function normalizeResult(result: string | undefined): string {
  const key = (result ?? '').trim()
  return Object.hasOwn(RESULTS, key) ? RESULTS[key] : '*'
}

/** A new game from the start position or a PDN FEN (which must be valid). */
export function createCheckersGame(fen = START_FEN): CheckersGame {
  const rootId = newId()
  return {
    headers: { Black: 'Black', White: 'White', Result: '*', GameType: '21' },
    rootId,
    currentId: rootId,
    nodes: {
      [rootId]: {
        id: rootId,
        parentId: null,
        children: [],
        fen: toFen(parseFen(fen)),
        move: '',
        comment: '',
        nags: [],
        arrows: []
      }
    }
  }
}

/**
 * Plays a move (a legal move or its text) after the current node and makes the resulting node
 * current, reusing an existing child with the same move. Throws if the move is illegal or its
 * text ambiguous. Returns a new game; `game` itself is not changed.
 */
export function addCheckersMove(game: CheckersGame, move: CheckersMove | string): CheckersGame {
  const node = checkersChild(game, move)
  if (game.nodes[node.id]) return { ...game, currentId: node.id }
  const parent = game.nodes[game.currentId]
  return {
    ...game,
    currentId: node.id,
    nodes: {
      ...game.nodes,
      [parent.id]: { ...parent, children: [...parent.children, node.id] },
      [node.id]: node
    }
  }
}

function checkersChild(game: CheckersGame, move: CheckersMove | string): CheckersGameNode {
  const parent = game.nodes[game.currentId]
  const position = parseFen(parent.fen)
  const legal = findMove(position, move)
  if (!legal)
    throw new Error(`Illegal or ambiguous move: ${typeof move === 'string' ? move : move.text}`)
  const existing = parent.children.find((child) => game.nodes[child].move === legal.text)
  if (existing) return game.nodes[existing]
  return {
    id: newId(),
    parentId: parent.id,
    children: [],
    fen: toFen(applyMove(position, legal)),
    move: legal.text,
    comment: '',
    nags: [],
    arrows: []
  }
}

/**
 * The positions from the root to a node, root first: with the last one split off, the
 * `previous` history that gameOutcome needs.
 */
export function gamePositions(game: CheckersGame, nodeId = game.currentId): CheckersPosition[] {
  const result: CheckersPosition[] = []
  for (let node: CheckersGameNode | undefined = game.nodes[nodeId]; node;) {
    result.push(parseFen(node.fen))
    node = node.parentId ? game.nodes[node.parentId] : undefined
  }
  return result.reverse()
}

/**
 * Reads one PDN game: tag pairs, then movetext with move numbers, `{comments}`, `;` comments,
 * `(variations)`, NAGs (`$1` or a `!`/`?` suffix) and a result. A `[FEN "..."]` tag sets up the
 * start. A bare FEN is read as a game from that position. Captures may be written in full
 * (`11x18x25`) or by their two ends (`11x25`) when that is unambiguous. Throws on errors.
 */
export function importPdn(input: string): CheckersGame {
  if (input.length > 2_000_000) throw new Error('PDN exceeds the 2 MB limit.')
  const text = input.trim()
  if (!text) throw new Error('Paste a PDN game or FEN position.')
  if (/^[BW]\s*:/i.test(text) && !text.includes('[')) return createCheckersGame(text)
  // Tag pairs only form the header section before the movetext. The same pattern inside a
  // comment is comment text, not a header.
  const headers: Record<string, string> = {}
  const tag = /^\s*\[([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\]/
  let body = text
  for (let match = tag.exec(body); match; match = tag.exec(body)) {
    headers[match[1]] = match[2].replace(/\\(["\\])/g, '$1')
    body = body.slice(match[0].length)
  }
  if (headers.GameType && !/^21(?:\D|$)/.test(headers.GameType.trim()))
    throw new Error(`Unsupported PDN game type ${headers.GameType}: only American checkers (21).`)
  const game = createCheckersGame(headers.FEN || START_FEN)
  // The file's tags in their order, then the defaults it lacks.
  game.headers = { ...headers, ...game.headers, ...headers }
  game.headers.Result = normalizeResult(game.headers.Result)
  const tokens = body.match(/\{[^}]*\}|;[^\n]*|\(|\)|\$\d+|[^\s(){}]+/g) || []
  const stack: string[] = []
  let moves = 0
  let finished = false
  /** Comments read after "(" but before the variation's first move. */
  let leading: string[] | null = null
  const annotate = (nodeId: string, token: string): void => {
    const comment = token.startsWith('{') ? token.slice(1, -1) : token.slice(1)
    const { text, drawings } = readDrawings(comment, CHECKERS_SQUARES)
    const node = game.nodes[nodeId]
    node.arrows.push(...drawings)
    node.comment = [node.comment, text].filter(Boolean).join(' ')
  }
  for (const raw of tokens) {
    const token =
      raw.startsWith('{') || raw.startsWith(';') ? raw : raw.replace(/^\d+\.(?:\.\.)?/, '')
    if (!token) continue
    if (token.startsWith('{') || token.startsWith(';')) {
      if (leading) leading.push(token)
      else annotate(game.currentId, token)
    } else if (token === '(') {
      const parentId = game.nodes[game.currentId].parentId
      if (!parentId) throw new Error('Variation has no preceding move.')
      stack.push(game.currentId)
      game.currentId = parentId
      leading = []
    } else if (token === ')') {
      const currentId = stack.pop()
      if (!currentId) throw new Error('Unbalanced PDN variations.')
      for (const comment of leading ?? []) annotate(game.currentId, comment)
      leading = null
      game.currentId = currentId
    } else if (token.startsWith('$')) game.nodes[game.currentId].nags.push(Number(token.slice(1)))
    else if (Object.hasOwn(RESULTS, token)) {
      if (!stack.length) {
        game.headers.Result = normalizeResult(token)
        finished = true
      }
    } else if (token !== '...') {
      if (finished && !stack.length) throw new Error('Import one game at a time.')
      if (++moves > 10000) throw new Error('Game exceeds the 10,000 move limit.')
      const suffix = token.match(/[!?]+$/)?.[0] ?? ''
      try {
        // This tree is private until parsing succeeds. Avoid copying every node for each move.
        const node = checkersChild(game, token.slice(0, token.length - suffix.length))
        if (!game.nodes[node.id]) {
          game.nodes[game.currentId].children.push(node.id)
          game.nodes[node.id] = node
        }
        game.currentId = node.id
      } catch {
        throw new Error(`Invalid PDN move: ${token}`)
      }
      const nag = (
        { '!': 1, '?': 2, '!!': 3, '??': 4, '!?': 5, '?!': 6 } as Record<string, number>
      )[suffix]
      if (nag) game.nodes[game.currentId].nags.push(nag)
      // A comment that opens a variation describes it, not the move it branches from.
      for (const comment of leading ?? []) annotate(game.currentId, comment)
      leading = null
    }
  }
  if (stack.length) throw new Error('Unbalanced PDN variations.')
  if (!moves && !Object.keys(headers).length)
    throw new Error('No checkers moves found. Paste a PDN game or a valid FEN.')
  return { ...game, currentId: game.rootId }
}

/** Writes a game as PDN: tag pairs, a blank line, then movetext ending in the result. */
export function exportPdn(game: CheckersGame): string {
  const root = game.nodes[game.rootId]
  const headers: Record<string, string> = {
    ...game.headers,
    Result: normalizeResult(game.headers.Result)
  }
  if (root.fen !== START_FEN) {
    headers.SetUp = '1'
    headers.FEN = root.fen
  } else {
    delete headers.SetUp
    delete headers.FEN
  }
  const tags = Object.entries(headers)
    .map(([key, value]) => `[${key} "${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`)
    .join('\n')
  const commentText = (node: CheckersGameNode): string =>
    [node.comment.replace(/[{}]/g, '').trim(), writeDrawings(node.arrows, CHECKERS_SQUARES)]
      .filter(Boolean)
      .join(' ')
  // `number` is the move number of the parent position, `black` whether Black is to move there.
  const render = (
    nodeId: string,
    number: number,
    black: boolean,
    first: boolean,
    siblings: boolean
  ): string => {
    const node = game.nodes[nodeId]
    const parent = game.nodes[node.parentId!]
    let text = (black ? `${number}. ` : first ? `${number}... ` : '') + node.move
    if (node.nags.length) text += ' ' + node.nags.map((n) => `$${n}`).join(' ')
    const comment = commentText(node)
    if (comment) text += ` {${comment}}`
    const variations = siblings ? parent.children.slice(1) : []
    for (const sibling of variations) text += ` (${render(sibling, number, black, true, false)})`
    // A White move after a comment or variation needs its own move number ("2... 22-18").
    if (node.children.length)
      text +=
        ' ' +
        render(
          node.children[0],
          black ? number : number + 1,
          !black,
          !!comment || variations.length > 0,
          true
        )
    return text
  }
  const first = root.children[0]
  const rootComment = commentText(root)
  return (
    tags +
    '\n\n' +
    (rootComment ? `{${rootComment}} ` : '') +
    (first ? render(first, 1, root.fen.startsWith('B'), true, true) + ' ' : '') +
    headers.Result
  )
}
