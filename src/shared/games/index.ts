/**
 * The game layer: everything that differs between the games Plyhouse plays. The move tree,
 * storage, navigation and panels are shared; rules, notation, files and game ends come from here.
 */
import { Chess, DEFAULT_POSITION } from 'chess.js'
import type { EngineProfile, GameDocument, GameKind, Side } from '../types'
import { addMove, createGame, exportPgn, importPgn, pathTo, pvToSan, setupPosition } from '../game'
import { START_FEN, legalMoves as checkersMoves, parseFen, toFen } from './checkers'
import {
  checkersOutcome,
  createCheckersStudy,
  exportCheckers,
  importCheckers,
  playCheckersMove
} from './checkers-document'

export type { GameKind }
export const GAME_KINDS: readonly GameKind[] = ['chess', 'checkers']

/** A legal move as the board needs it. Squares are algebraic in chess and 1–32 in checkers. */
export interface PlayableMove {
  /** What the engine and the move tree store: UCI in chess, Regicide's text in checkers. */
  id: string
  /** What people read: SAN in chess, the same text in checkers. */
  label: string
  from: string
  to: string
  /** Every square the piece lands on, ending with `to`. */
  path: string[]
  captures: string[]
  /** A pawn promotes or a man is crowned. */
  promotes: boolean
}

export interface GameOutcome {
  result: string
  reason: string
}

export interface GameRules {
  kind: GameKind
  name: string
  fileFormat: 'PGN' | 'PDN'
  fileExtensions: string[]
  startFen: string
  /** The side that makes the first move of a game. */
  firstSide: Side
  createGame(fen?: string, title?: string): GameDocument
  /** A legal setup position in canonical form; throws a readable error otherwise. */
  setupPosition(fen: string): string
  turn(fen: string): Side
  legalMoves(fen: string): PlayableMove[]
  /** Plays a move by its id or its label from the current position. */
  play(game: GameDocument, move: string): GameDocument
  importText(text: string): GameDocument
  exportText(game: GameDocument): string
  outcome(game: GameDocument, nodeId?: string): GameOutcome | null
  /** Engine moves (a principal variation) as people read them; stops at the first illegal move. */
  lineLabels(fen: string, moves: string[]): string[]
  /** The result string for a win by `winner`, or a draw. */
  result(winner: Side | null): string
  /** White's points for a result string (1, ½ or 0), or null while the game is unfinished. */
  whiteScore(result: string): number | null
}

// A variation can reach the same board with a different repetition count. Match the entire
// shared move prefix and keep this private replay cursor separate from callers of chessAt.
let replay: { initial: string; board: Chess; moves: string[] } | undefined
function outcomeBoard(game: GameDocument, nodeId: string): Chess {
  const initial = game.nodes[game.rootId].fen
  const line = pathTo(game, nodeId)
  if (!replay || replay.initial !== initial)
    replay = { initial, board: new Chess(initial), moves: [] }
  const { board, moves } = replay
  let common = 0
  while (common < line.length && moves[common] === line[common].san) common++
  // Reset for a jump near the root rather than undoing a whole game.
  if (moves.length - common > common) {
    board.load(initial)
    moves.length = 0
    common = 0
  }
  while (moves.length > common) {
    board.undo()
    moves.pop()
  }
  for (let i = common; i < line.length; i++) {
    board.move(line[i].san)
    moves.push(line[i].san)
  }
  return board
}

/** Board, clocks and engine panels ask for the same result during every live update. */
function cachedOutcome(evaluate: GameRules['outcome']): GameRules['outcome'] {
  const cache = new WeakMap<GameDocument['nodes'], Map<string, GameOutcome | null>>()
  return (game, nodeId = game.currentId) => {
    let results = cache.get(game.nodes)
    if (!results) {
      results = new Map()
      cache.set(game.nodes, results)
    }
    const known = results.get(nodeId)
    if (known !== undefined) return known
    const outcome = evaluate(game, nodeId)
    results.set(nodeId, outcome)
    return outcome
  }
}

const chess: GameRules = {
  kind: 'chess',
  name: 'Chess',
  fileFormat: 'PGN',
  fileExtensions: ['pgn'],
  startFen: DEFAULT_POSITION,
  firstSide: 'w',
  createGame: (fen, title) => createGame(fen, title),
  setupPosition,
  turn: (fen) => (fen.split(' ')[1] === 'b' ? 'b' : 'w'),
  legalMoves: (fen) =>
    new Chess(fen).moves({ verbose: true }).map((move) => ({
      id: move.from + move.to + (move.promotion ?? ''),
      label: move.san,
      from: move.from,
      to: move.to,
      path: [move.to],
      captures: move.captured ? [move.isEnPassant() ? move.to[0] + move.from[1] : move.to] : [],
      promotes: !!move.promotion
    })),
  play: (game, move) =>
    /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)
      ? addMove(game, move.slice(0, 2), move.slice(2, 4), move[4])
      : addMove(game, move),
  importText: importPgn,
  exportText: exportPgn,
  outcome: cachedOutcome((game, nodeId = game.currentId) => {
    const board = outcomeBoard(game, nodeId)
    if (board.isCheckmate())
      return board.turn() === 'w'
        ? { result: '0-1', reason: 'Black wins by checkmate' }
        : { result: '1-0', reason: 'White wins by checkmate' }
    if (board.isStalemate()) return { result: '1/2-1/2', reason: 'Draw by stalemate' }
    if (board.isInsufficientMaterial())
      return { result: '1/2-1/2', reason: 'Draw by insufficient material' }
    if (board.isThreefoldRepetition())
      return { result: '1/2-1/2', reason: 'Draw by threefold repetition' }
    if (board.isDrawByFiftyMoves()) return { result: '1/2-1/2', reason: 'Draw by fifty-move rule' }
    return null
  }),
  lineLabels: pvToSan,
  result: (winner) => (winner === 'w' ? '1-0' : winner === 'b' ? '0-1' : '1/2-1/2'),
  whiteScore: (result) =>
    result === '1-0' ? 1 : result === '0-1' ? 0 : result === '1/2-1/2' ? 0.5 : null
}

const checkers: GameRules = {
  kind: 'checkers',
  name: 'Checkers',
  fileFormat: 'PDN',
  fileExtensions: ['pdn', 'txt'],
  startFen: START_FEN,
  firstSide: 'b',
  createGame: createCheckersStudy,
  setupPosition: (fen) => toFen(parseFen(fen)),
  turn: (fen) => (fen.trim()[0]?.toUpperCase() === 'W' ? 'w' : 'b'),
  legalMoves: (fen) =>
    checkersMoves(parseFen(fen)).map((move) => ({
      id: move.text,
      label: move.text,
      from: String(move.from),
      to: String(move.to),
      path: move.path.slice(1).map(String),
      captures: move.captures.map(String),
      promotes: move.crowns
    })),
  play: playCheckersMove,
  importText: importCheckers,
  exportText: exportCheckers,
  outcome: cachedOutcome(checkersOutcome),
  lineLabels: (fen, moves) => {
    const legal = new Set(checkersMoves(parseFen(fen)).map((move) => move.text))
    // A principal variation is only checked at its first move; later moves come from the engine.
    return moves.length && legal.has(moves[0]) ? [...moves] : []
  },
  // PDN puts the first player first: in checkers that is Black, so 2-0 is a Black win.
  result: (winner) => (winner === 'b' ? '2-0' : winner === 'w' ? '0-2' : '1-1'),
  whiteScore: (result) =>
    result === '0-2' || result === '0-1'
      ? 1
      : result === '2-0' || result === '1-0'
        ? 0
        : result === '1-1' || result === '1/2-1/2'
          ? 0.5
          : null
}

/** The engine a game is analysed and played with, from the user's preferences. */
export function engineIdFor(
  kind: GameKind,
  preferences: { engineId: string; checkersEngineId?: string }
): string {
  return kind === 'checkers' ? preferences.checkersEngineId || 'regicide' : preferences.engineId
}

/** The preference that makes an engine the one for `kind`. */
export function chosenEngine(
  kind: GameKind,
  id: string
): { engineId: string } | { checkersEngineId: string } {
  return kind === 'checkers' ? { checkersEngineId: id } : { engineId: id }
}

/** Whether an engine plays `kind`. Engines stored before checkers existed play chess. */
export function enginePlays(engine: { games?: GameKind[] }, kind: GameKind): boolean {
  return (engine.games?.length ? engine.games : ['chess']).includes(kind)
}

/** Whether an engine can play weaker than it is. Some of people's own engines cannot. */
export function hasLevels(engine: Pick<EngineProfile, 'bundled' | 'availableOptions'>): boolean {
  return (
    engine.bundled ||
    !engine.availableOptions ||
    engine.availableOptions.some(({ name }) => LEVEL_OPTIONS.includes(name))
  )
}
const LEVEL_OPTIONS = ['UCI_LimitStrength', 'UCI_Elo', 'Skill Level']

export const GAMES: Readonly<Record<GameKind, GameRules>> = { chess, checkers }

export function gameKind(game: Pick<GameDocument, 'kind'>): GameKind {
  return game.kind ?? 'chess'
}

export function rulesFor(game: Pick<GameDocument, 'kind'> | GameKind): GameRules {
  return GAMES[typeof game === 'string' ? game : gameKind(game)]
}

/** Which game pasted text or an opened file belongs to. Chess unless it clearly is checkers. */
export function detectKind(text: string): GameKind {
  const trimmed = text.trim()
  if (/^[BW]:[WB]/i.test(trimmed)) return 'checkers'
  if (/\[GameType\s+"2\d/.test(trimmed)) return 'checkers'
  const fen = trimmed.match(/\[FEN\s+"([^"]*)"\]/)
  if (fen) return /^[BW]:/i.test(fen[1].trim()) ? 'checkers' : 'chess'
  // Judge the moves alone: square-number moves ("11-15", "22x15") without chess notation.
  const moves = trimmed
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\{[^}]*\}|;[^\n]*/g, ' ')
    .replace(/\b(?:1-0|0-1|1\/2-1\/2|2-0|0-2|1-1)\b/g, ' ')
  const chessNotation = /[a-h][1-8]|[NBRQK][a-h1-8x]|O-O/.test(moves)
  return !chessNotation && /\b\d{1,2}[-x]\d{1,2}\b/.test(moves) ? 'checkers' : 'chess'
}

/**
 * The move number and side of the move that led to `nodeId`. Chess reads them from the FEN;
 * checkers FEN has no move number, so it counts plies from the start of the study.
 */
export function moveNumberOf(game: GameDocument, nodeId: string): { number: number; side: Side } {
  const node = game.nodes[nodeId]
  const parent = node.parentId ? game.nodes[node.parentId] : node
  return positionNumber(game, parent.id)
}

// Checkers FEN has no move number. Remember depths within this immutable tree so that
// numbering a list or a variation visits each parent at most once.
const depths = new WeakMap<GameDocument['nodes'], Map<string, number>>()
function plyOf(game: GameDocument, nodeId: string): number {
  let index = depths.get(game.nodes)
  if (!index) {
    index = new Map([[game.rootId, 0]])
    depths.set(game.nodes, index)
  }
  const known = index.get(nodeId)
  if (known !== undefined) return known
  const pending: string[] = []
  let id = nodeId
  while (!index.has(id)) {
    pending.push(id)
    id = game.nodes[id].parentId!
  }
  let ply = index.get(id)!
  while (pending.length) index.set(pending.pop()!, ++ply)
  return ply
}

/** The move number and side to move in the position at `nodeId`. */
export function positionNumber(game: GameDocument, nodeId: string): { number: number; side: Side } {
  const rules = rulesFor(game)
  const fen = game.nodes[nodeId].fen
  if (rules.kind === 'chess') {
    const fields = fen.split(' ')
    return { number: Number(fields[5]) || 1, side: rules.turn(fen) }
  }
  const root = game.nodes[game.rootId].fen
  // Index of this ply counted from the first player's first move of move 1.
  const index = plyOf(game, nodeId) + (rules.turn(root) === rules.firstSide ? 0 : 1)
  return {
    number: Math.floor(index / 2) + 1,
    side: index % 2 === 0 ? rules.firstSide : rules.firstSide === 'w' ? 'b' : 'w'
  }
}

/** "9… b5", "10. Nxb5" or "18. 1x10x17": a move with its number. */
export function numberedMove(game: GameDocument, nodeId: string): string {
  const { number, side } = moveNumberOf(game, nodeId)
  const rules = rulesFor(game)
  return `${number}${side === rules.firstSide ? '.' : '…'} ${game.nodes[nodeId].san}`
}

/**
 * The move a take-back removes, with everything after it: in a game against an engine
 * (`humanSide` is the person's side) back to the person's last move and the reply after it, so
 * it is their turn again; between two people (`humanSide` null) the last move. Null when there
 * is nothing to take back.
 */
export function takeBackTarget(game: GameDocument, humanSide: Side | null): string | null {
  const rules = rulesFor(game)
  let node = game.nodes[game.currentId]
  if (humanSide === null) return node.parentId ? node.id : null
  while (node.parentId) {
    const parent = game.nodes[node.parentId]
    if (rules.turn(parent.fen) === humanSide) return node.id
    node = parent
  }
  return null
}

/**
 * Labels for a variation's moves, as a move list writes them: the first move and every move of
 * the side that starts a move number carry their number, and so does a reply that follows a nested
 * variation ("2… Nc6 3. Bb5 Nf6", "3… a6 (3… Nf6) 4. Ba4"). `nested` holds the moves that are
 * followed by a nested variation.
 */
export function variationLabels(
  game: GameDocument,
  ids: string[],
  nested: ReadonlySet<string> = new Set()
): string[] {
  const rules = rulesFor(game)
  return ids.map((id, i) =>
    i === 0 || moveNumberOf(game, id).side === rules.firstSide || nested.has(ids[i - 1])
      ? numberedMove(game, id)
      : game.nodes[id].san
  )
}

/** A line of move labels numbered from the position at `nodeId`. */
export function numberedLine(game: GameDocument, nodeId: string, labels: string[]): string[] {
  const rules = rulesFor(game)
  let { number, side } = positionNumber(game, nodeId)
  return labels.map((label, i) => {
    const text =
      side === rules.firstSide ? `${number}. ${label}` : i === 0 ? `${number}… ${label}` : label
    if (side !== rules.firstSide) number++
    side = side === 'w' ? 'b' : 'w'
    return text
  })
}
