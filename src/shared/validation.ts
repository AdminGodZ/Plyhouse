import { Chess, validateFen } from 'chess.js'
import type {
  Clock,
  EngineProfile,
  GameDocument,
  GameKind,
  MatchPlayer,
  MatchSetup,
  NewGame,
  Preferences,
  SearchRequest
} from './types'
import { LineBoard, setupPosition } from './game'
import { applyMove, parseFen, toFen } from './games/checkers'
import {
  DEFAULT_BOARD_STYLE,
  DEFAULT_APP_COLOR,
  currentAppColor,
  DEFAULT_PIECE_STYLE,
  currentBoardStyle,
  currentPieceStyle
} from './appearance'

/** Longest comment a saved study may hold on one position. */
export const MAX_COMMENT_LENGTH = 100_000

const isId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id)
export function safeId(id: unknown): string {
  if (!isId(id)) throw new Error('Invalid identifier.')
  return id
}
export function validateGame(value: unknown): GameDocument {
  return validateOwnedGame(structuredClone(value))
}

/** JSON.parse already gives us an isolated snapshot, unlike a document passed by a caller. */
export function parseGameJson(text: string): GameDocument {
  return validateOwnedGame(JSON.parse(text))
}

function validateChessFen(fen: string): void {
  // The same validator used by Chess.load, without building a board and hashing every piece.
  // Preserve Chess.load's shorthand handling and exact errors for nonstandard inputs.
  if (!validateFen(fen).ok) new Chess(fen)
}

function validateOwnedGame(value: unknown): GameDocument {
  if (!value || typeof value !== 'object') throw new Error('Invalid game document.')
  const game = value as GameDocument
  safeId(game.id)
  if (game.kind !== undefined && game.kind !== 'chess' && game.kind !== 'checkers')
    throw new Error('Unknown game type.')
  const checkPosition = game.kind === 'checkers' ? parseFen : validateChessFen
  if (
    !game.nodes ||
    typeof game.nodes !== 'object' ||
    !game.nodes[game.rootId] ||
    !game.nodes[game.currentId]
  )
    throw new Error('Game has an invalid move tree.')
  if (typeof game.title !== 'string' || game.title.length > 200)
    throw new Error('Study title must be at most 200 characters.')
  if (
    !game.headers ||
    Object.values(game.headers).some((value) => typeof value !== 'string' || value.length > 2000)
  )
    throw new Error('Invalid PGN headers.')
  if (Object.keys(game.headers).some((key) => !/^[A-Za-z0-9_]+$/.test(key)))
    throw new Error('Invalid PGN header name.')
  const nodeCount = Object.keys(game.nodes).length
  if (nodeCount > 10001) throw new Error('Study exceeds 10,000 moves.')
  const visited = new Set<string>()
  const pending = [game.rootId]
  while (pending.length) {
    const nodeId = pending.pop()!
    if (visited.has(nodeId)) throw new Error('Move tree contains a cycle.')
    visited.add(nodeId)
    const node = game.nodes[nodeId]
    if (
      !node ||
      node.id !== nodeId ||
      !Array.isArray(node.children) ||
      typeof node.fen !== 'string' ||
      typeof node.san !== 'string' ||
      typeof node.uci !== 'string' ||
      typeof node.comment !== 'string' ||
      node.comment.length > MAX_COMMENT_LENGTH ||
      !Array.isArray(node.nags) ||
      !Array.isArray(node.arrows)
    )
      throw new Error('Invalid move node.')
    checkPosition(node.fen)
    for (const child of node.children) {
      if (!game.nodes[child] || game.nodes[child].parentId !== nodeId)
        throw new Error('Move tree has a broken parent link.')
      pending.push(child)
    }
  }
  if (visited.size !== nodeCount || game.nodes[game.rootId].parentId !== null)
    throw new Error('Move tree contains disconnected positions.')
  if (JSON.stringify(game).length > 10_000_000) throw new Error('Study exceeds the 10 MB limit.')
  return game
}
/** The games an engine plays: engines stored before checkers existed play chess. */
export function engineGames(engine: Pick<EngineProfile, 'games'>): GameKind[] {
  return engine.games?.length ? engine.games : ['chess']
}
const GAME_NAMES: Record<GameKind, string> = { chess: 'chess', checkers: 'checkers' }
/** Throws unless the engine plays `game`. */
export function assertEnginePlays(
  engine: Pick<EngineProfile, 'name' | 'games'>,
  game: GameKind
): void {
  if (!engineGames(engine).includes(game))
    throw new Error(`${engine.name} does not play ${GAME_NAMES[game]}. Choose another engine.`)
}
/** A chess move in UCI: `e2e4`, `e7e8q`. */
const CHESS_MOVE = /^[a-h][1-8][a-h][1-8][qrbn]?$/
/** Checkers move text as Regicide writes and reads it: `11-15`, `9x18x27` (also `X` or `:`). */
const CHECKERS_MOVE = /^\d{1,2}(?:[-xX:]\d{1,2})+$/

/**
 * Checks a search request with the rules of its game. With `engine`, also checks that the engine
 * plays that game.
 */
export function validateSearch(
  value: SearchRequest,
  engine?: Pick<EngineProfile, 'name' | 'games'>
): SearchRequest {
  const request = structuredClone(value)
  safeId(request.id)
  safeId(request.engineId)
  if (!['live', 'play', 'review'].includes(request.channel))
    throw new Error('Invalid search channel.')
  if (request.game !== undefined && request.game !== 'chess' && request.game !== 'checkers')
    throw new Error('Unknown game type.')
  const game = request.game ?? 'chess'
  if (engine) assertEnginePlays(engine, game)
  if (game === 'checkers') validateCheckersPosition(request)
  else validateChessPosition(request)
  validateLimits(request)
  if (game === 'checkers') {
    if (request.searchMoves !== undefined)
      throw new Error('Checkers analysis cannot be limited to chosen moves.')
  } else if (
    request.searchMoves &&
    (request.searchMoves.length > 256 || request.searchMoves.some((move) => !CHESS_MOVE.test(move)))
  )
    throw new Error('Invalid candidate moves.')
  return request
}
function validateCheckersPosition(request: SearchRequest): void {
  if (typeof request.fen !== 'string') throw new Error('Invalid checkers position.')
  const position = parseFen(request.fen)
  if (request.history === undefined) return
  if (
    !request.history ||
    typeof request.history.initialFen !== 'string' ||
    !Array.isArray(request.history.moves) ||
    request.history.moves.length > 10000
  )
    throw new Error('Invalid position history.')
  let current = parseFen(request.history.initialFen)
  try {
    for (const move of request.history.moves) {
      if (typeof move !== 'string' || !CHECKERS_MOVE.test(move))
        throw new Error('Invalid history move.')
      current = applyMove(current, move)
    }
  } catch {
    throw new Error('Position history contains an illegal move.')
  }
  if (toFen(current) !== toFen(position))
    throw new Error('Position history does not match the requested position.')
}
// Searches follow a game move by move, so only the new moves have to be played.
const histories = new LineBoard()
function validateChessPosition(request: SearchRequest): void {
  // Stockfish crashes on a position whose side not to move is in check.
  setupPosition(request.fen)
  if (request.history !== undefined) {
    if (
      !request.history ||
      !Array.isArray(request.history.moves) ||
      request.history.moves.length > 10000
    )
      throw new Error('Invalid position history.')
    const { initialFen, moves } = request.history
    setupPosition(initialFen)
    let reached: string
    try {
      if (moves.some((move) => typeof move !== 'string' || !CHESS_MOVE.test(move)))
        throw new Error('Invalid history move.')
      reached = histories.after(initialFen, moves).fen()
    } catch {
      throw new Error('Position history contains an illegal move.')
    }
    if (reached !== new Chess(request.fen).fen())
      throw new Error('Position history does not match the requested position.')
  }
}
/**
 * The depth an engine opponent searches to. It follows the analysis depth, but an unlimited
 * analysis depth (0) is only for live analysis, so the move time alone limits the search.
 */
export function playSearchDepth(analysisDepth: number): number {
  return analysisDepth === 0 ? 30 : analysisDepth
}
/**
 * How long the computer thinks about a move against you, in milliseconds. With a clock (`clockMs` is
 * what it has left, null without one) it keeps enough for the moves to come.
 */
export function playMoveTime(wantedMs: number, clockMs: number | null, increment: number): number {
  const allowed = clockMs === null ? wantedMs : clockMs / 20 + increment * 800
  return Math.round(Math.max(50, Math.min(wantedMs, allowed)))
}
/**
 * The milliseconds a checkers engine gets for a move: the fixed ones, or a share of what its clock
 * has left, because these engines know no clocks. Undefined without a time limit.
 */
export function checkersMoveTime({ clock, fen, moveTime }: SearchRequest): number | undefined {
  if (!clock) return moveTime
  const { left, increment } = clock[parseFen(fen).turn === 'white' ? 'w' : 'b']
  return playMoveTime(Infinity, left, increment / 1000)
}
function validateLimits(request: SearchRequest): void {
  // Depth 0 is unlimited: live analysis that runs until it is cancelled.
  const lowest = request.channel === 'live' ? 0 : 1
  if (!Number.isInteger(request.depth) || request.depth < lowest || request.depth > 30)
    throw new Error('Depth must be between 1 and 30.')
  if (!Number.isInteger(request.multiPV) || request.multiPV < 1 || request.multiPV > 5)
    throw new Error('Candidate lines must be between 1 and 5.')
  if (
    request.moveTime !== undefined &&
    (!Number.isFinite(request.moveTime) ||
      request.moveTime < 50 ||
      request.moveTime > MAX_MATCH_MOVE_MS)
  )
    throw new Error('Move time must be between 50 ms and 10 minutes.')
  if (
    request.nodes !== undefined &&
    (!Number.isSafeInteger(request.nodes) || request.nodes < 1 || request.nodes > 1000000000)
  )
    throw new Error('Search nodes must be an integer between 1 and 1000000000.')
  if (
    request.clock &&
    ![request.clock.w, request.clock.b].every(
      (clock) =>
        clock &&
        Number.isFinite(clock.left) &&
        clock.left > 0 &&
        clock.left <= MAX_CLOCK_MS &&
        Number.isFinite(clock.increment) &&
        clock.increment >= 0 &&
        clock.increment <= MAX_INCREMENT * 1000
    )
  )
    throw new Error('Invalid clock.')
  if ([request.nodes, request.moveTime, request.clock].filter(Boolean).length > 1)
    throw new Error('Choose either a node limit, a move time or a clock.')
  if (
    request.elo !== undefined &&
    (!Number.isFinite(request.elo) || request.elo < 400 || request.elo > 3500)
  )
    throw new Error('Invalid playing strength.')
}
export const defaultPreferences: Preferences = {
  engineId: 'stockfish',
  checkersEngineId: 'regicide',
  depth: 14,
  // Deeper review searches were slower without improving agreement with Chess.com's
  // reviews in a comparison of 17 games.
  reviewDepth: 14,
  multiPV: 3,
  rating: 1500,
  theme: 'dark',
  appColor: DEFAULT_APP_COLOR,
  orientation: 'w',
  showArrows: true,
  gameSounds: true,
  soundStyle: 'auto',
  soundVolume: 75,
  pieceStyle: DEFAULT_PIECE_STYLE,
  boardStyle: DEFAULT_BOARD_STYLE,
  thinkSeconds: 1
}
/** The longest clock of a game. */
export const MAX_MINUTES = 180
export const MAX_INCREMENT = 60
/** The most a clock can grow to with its extra seconds. */
const MAX_CLOCK_MS = 86_400_000

/** What an engine match can be set to. */
export const MIN_MATCH_MOVE_MS = 100
export const MAX_MATCH_MOVE_MS = 600_000
export const MAX_MATCH_GAMES = 1000

const within = (number: number, min: number, max: number): boolean =>
  Number.isInteger(number) && number >= min && number <= max

function validClock(clock: Clock, minMinutes = 0): boolean {
  return within(clock.minutes, minMinutes, MAX_MINUTES) && within(clock.increment, 0, MAX_INCREMENT)
}

function validNewGame(value?: NewGame): NewGame | undefined {
  if (!value) return undefined
  const { elo, minutes, increment, opponent } = value
  return (elo === null || within(elo, 1, 4000)) &&
    validClock(value) &&
    (!opponent || validClock(opponent))
    ? {
        elo,
        minutes,
        increment,
        ...(opponent && {
          opponent: { minutes: opponent.minutes, increment: opponent.increment }
        })
      }
    : undefined
}

function validMatch(value?: MatchSetup): MatchSetup | undefined {
  if (!value) return undefined
  const { a, b, games, swapColors } = value
  const player = (p?: MatchPlayer): boolean =>
    !!p &&
    isId(p.engineId) &&
    (p.elo === null || within(p.elo, 400, 3500)) &&
    Number.isFinite(p.moveTime) &&
    p.moveTime >= MIN_MATCH_MOVE_MS &&
    p.moveTime <= MAX_MATCH_MOVE_MS &&
    (!p.clock || validClock(p.clock, 1))
  const copy = ({ engineId, elo, moveTime, clock }: MatchPlayer): MatchPlayer => ({
    engineId,
    elo,
    moveTime,
    ...(clock && { clock: { minutes: clock.minutes, increment: clock.increment } })
  })
  return player(a) &&
    player(b) &&
    within(games, 1, MAX_MATCH_GAMES) &&
    typeof swapColors === 'boolean'
    ? {
        a: copy(a),
        b: copy(b),
        games,
        swapColors
      }
    : undefined
}

export function validatePreferences(value: Preferences): Preferences {
  if (
    !value ||
    !['light', 'dark', 'system'].includes(value.theme) ||
    !['w', 'b'].includes(value.orientation)
  )
    throw new Error('Invalid preferences.')
  if (
    !Number.isInteger(value.depth) ||
    value.depth < 0 ||
    value.depth > 30 ||
    (value.reviewDepth !== undefined &&
      (!Number.isInteger(value.reviewDepth) || value.reviewDepth < 1 || value.reviewDepth > 30)) ||
    !Number.isInteger(value.multiPV) ||
    value.multiPV < 1 ||
    value.multiPV > 5 ||
    !Number.isFinite(value.rating) ||
    value.rating < 400 ||
    value.rating > 2800
  )
    throw new Error('Invalid analysis settings.')
  safeId(value.engineId)
  if (value.checkersEngineId !== undefined) safeId(value.checkersEngineId)
  return {
    ...defaultPreferences,
    ...value,
    appColor: currentAppColor(value.appColor),
    soundStyle:
      value.soundStyle === 'wood' || value.soundStyle === 'disc' ? value.soundStyle : 'auto',
    soundVolume:
      Number.isInteger(value.soundVolume) && value.soundVolume >= 1 && value.soundVolume <= 100
        ? value.soundVolume
        : defaultPreferences.soundVolume,
    // The unused "sound" placeholder in old libraries was always false.
    gameSounds:
      typeof value.gameSounds === 'boolean' ? value.gameSounds : defaultPreferences.gameSounds,
    reviewDepth: value.reviewDepth ?? defaultPreferences.reviewDepth,
    // Only known names come back, so a stored path or URL can never reach an image source.
    pieceStyle: currentPieceStyle(value.pieceStyle),
    boardStyle: currentBoardStyle(value.boardStyle),
    thinkSeconds:
      Number.isInteger(value.thinkSeconds) && value.thinkSeconds >= 1 && value.thinkSeconds <= 60
        ? value.thinkSeconds
        : defaultPreferences.thinkSeconds,
    newGame: validNewGame(value.newGame),
    matches: {
      chess: validMatch(value.matches?.chess),
      checkers: validMatch(value.matches?.checkers)
    }
  }
}
