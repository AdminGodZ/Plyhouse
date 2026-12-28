/**
 * Checkers studies in the app's GameDocument shape: the same move tree as chess, with the
 * position in PDN FEN and the move in Regicide's text in both `san` and `uci`.
 */
import type { GameDocument, GameNode } from '../types'
import { mainline } from '../game'
import { WrongMove, quoted } from '../game-file'
import {
  START_FEN,
  exportPdn,
  findMove,
  gameOutcome,
  importPdn,
  parseFen,
  playMove,
  toFen,
  type CheckersGame,
  type CheckersPosition
} from './checkers'

const newId = (): string => crypto.randomUUID()

/** PDN GameType for American/English checkers. */
export const CHECKERS_GAME_TYPE = '21'

function rootNode(id: string, fen: string): GameNode {
  return {
    id,
    parentId: null,
    children: [],
    fen,
    san: '',
    uci: '',
    comment: '',
    nags: [],
    arrows: []
  }
}

export function createCheckersStudy(fen = START_FEN, title = 'Untitled study'): GameDocument {
  const rootId = newId()
  return {
    id: newId(),
    kind: 'checkers',
    title,
    rootId,
    currentId: rootId,
    updatedAt: new Date().toISOString(),
    headers: { White: 'White', Black: 'Black', Result: '*', GameType: CHECKERS_GAME_TYPE },
    nodes: { [rootId]: rootNode(rootId, toFen(parseFen(fen))) }
  }
}

/** Plays a move (Regicide's text or an unambiguous shorthand) from the current position. */
export function playCheckersMove(game: GameDocument, move: string): GameDocument {
  const parent = game.nodes[game.currentId]
  const position = parseFen(parent.fen)
  const legal = findMove(position, move)
  if (!legal) throw new Error(`Illegal or ambiguous move: ${quoted(move)}`)
  const existing = parent.children.find((child) => game.nodes[child].uci === legal.text)
  if (existing) return { ...game, currentId: existing }
  const nodeId = newId()
  const changesMainline =
    game.review &&
    parent.children.length === 0 &&
    (parent.id === game.rootId || mainline(game).some((node) => node.id === parent.id))
  return {
    ...game,
    currentId: nodeId,
    updatedAt: new Date().toISOString(),
    review: changesMainline ? undefined : game.review,
    nodes: {
      ...game.nodes,
      [parent.id]: { ...parent, children: [...parent.children, nodeId] },
      [nodeId]: {
        ...rootNode(nodeId, toFen(playMove(position, legal))),
        parentId: parent.id,
        san: legal.text,
        uci: legal.text
      }
    }
  }
}

/** A PDN game, or a bare PDN FEN, as a checkers study. */
export function importCheckers(text: string): GameDocument {
  const trimmed = text.trim()
  if (/^[BW]:/i.test(trimmed) && !trimmed.includes('\n'))
    return createCheckersStudy(trimmed, 'Custom position')
  try {
    return studyOf(importPdn(trimmed))
  } catch (error) {
    throw error instanceof WrongMove ? new WrongMove(error.move, studyOf(error.game)) : error
  }
}

function studyOf(imported: CheckersGame): GameDocument {
  const nodes: Record<string, GameNode> = {}
  for (const node of Object.values(imported.nodes))
    nodes[node.id] = {
      id: node.id,
      parentId: node.parentId,
      children: [...node.children],
      fen: node.fen,
      san: node.move,
      uci: node.move,
      comment: node.comment,
      nags: [...node.nags],
      arrows: node.arrows
    }
  const headers: Record<string, string> = {
    White: 'White',
    Black: 'Black',
    Result: '*',
    GameType: CHECKERS_GAME_TYPE,
    ...imported.headers
  }
  return {
    id: newId(),
    kind: 'checkers',
    title:
      imported.headers.White && imported.headers.Black
        ? `${imported.headers.White} vs ${imported.headers.Black}`
        : 'Imported game',
    headers,
    rootId: imported.rootId,
    currentId: imported.currentId,
    nodes,
    updatedAt: new Date().toISOString()
  }
}

export function exportCheckers(game: GameDocument): string {
  const nodes: CheckersGame['nodes'] = {}
  for (const node of Object.values(game.nodes))
    nodes[node.id] = {
      id: node.id,
      parentId: node.parentId,
      children: [...node.children],
      fen: node.fen,
      move: node.uci,
      comment: node.comment,
      nags: [...node.nags],
      arrows: node.arrows
    }
  return exportPdn({
    headers: { ...game.headers },
    rootId: game.rootId,
    currentId: game.currentId,
    nodes
  })
}

/** Positions from the root up to and including `nodeId`, oldest first. */
export function checkersPositions(game: GameDocument, nodeId = game.currentId): CheckersPosition[] {
  const positions: CheckersPosition[] = []
  for (let node: GameNode | undefined = game.nodes[nodeId]; node;) {
    positions.push(parseFen(node.fen))
    node = node.parentId ? game.nodes[node.parentId] : undefined
  }
  return positions.reverse()
}

export function checkersOutcome(
  game: GameDocument,
  nodeId = game.currentId
): { result: string; reason: string } | null {
  const positions = checkersPositions(game, nodeId)
  const last = positions.at(-1)!
  const outcome = gameOutcome(last, positions.slice(0, -1))
  if (!outcome) {
    // One king each can never be won: end the game instead of shuffling to the 40-move rule.
    const pieces = last.squares.filter((piece) => piece !== null)
    const loneKings =
      pieces.length === 2 &&
      pieces.every((piece) => piece.king) &&
      pieces[0].color !== pieces[1].color
    return loneKings ? { result: '1-1', reason: 'Draw: one king each' } : null
  }
  if (outcome.kind === 'draw')
    return {
      result: '1-1',
      reason:
        outcome.reason === 'repetition'
          ? 'Draw by threefold repetition'
          : 'Draw: 40 moves without a capture or a man moving'
    }
  const winner = outcome.winner === 'black' ? 'Black' : 'White'
  return {
    result: outcome.winner === 'black' ? '2-0' : '0-2',
    reason:
      outcome.reason === 'no-pieces'
        ? `${winner} wins: no pieces left to move`
        : `${winner} wins: the opponent cannot move`
  }
}
