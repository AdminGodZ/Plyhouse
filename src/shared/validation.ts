import { Chess, validateFen } from 'chess.js'
import type {
  Arrow,
  Classification,
  Clock,
  EngineLine,
  EngineProfile,
  GameDocument,
  GameKind,
  MatchPlayer,
  MatchSetup,
  MoveReview,
  NewGame,
  Preferences,
  ReviewReport,
  SearchRequest
} from './types'
import { LineBoard, setupPosition } from './game'
import { checkComment, isAnnotation } from './game-file'
import { applyMove, parseFen, toFen } from './games/checkers'
import { COUNTRIES } from './countries'
import {
  MAX_KNOWN_COUNTRIES,
  MAX_REVIEW_RATING,
  MIN_REVIEW_RATING,
  knownName,
  type KnownCountries
} from './players'
import {
  DEFAULT_BOARD_STYLE,
  DEFAULT_APP_COLOR,
  currentAppColor,
  DEFAULT_PIECE_STYLE,
  currentBoardStyle,
  currentCheckersStyle,
  currentPieceStyle,
  DEFAULT_CHECKERS_STYLE
} from './appearance'

export const MAX_TITLE_LENGTH = 200
const MAX_STUDY_LENGTH = 10_000_000
/** The date of a study whose own date is unreadable: older than all others, so it comes last. */
const NO_DATE = new Date(0).toISOString()
/** A chess move in UCI: `e2e4`, `e7e8q`. */
const CHESS_MOVE = /^[a-h][1-8][a-h][1-8][qrbn]?$/
/** Checkers move text as Regicide writes and reads it: `11-15`, `9x18x27` (also `X` or `:`). */
const CHECKERS_MOVE = /^\d{1,2}(?:[-xX:]\d{1,2})+$/

export const isId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id)
export function safeId(id: unknown): string {
  if (!isId(id)) throw new Error('Invalid identifier.')
  return id
}
export const validateGame = (value: unknown): GameDocument => checkGame(structuredClone(value))

/** Checks a game that nobody else holds. What is damaged is repaired in place. */
export function checkGame(value: unknown): GameDocument {
  const game = validateOwnedGame(value)
  if (JSON.stringify(game).length > MAX_STUDY_LENGTH)
    throw new Error('Study exceeds the 10 MB limit.')
  return game
}

/** JSON.parse already gives us an isolated snapshot, unlike a document passed by a caller. */
export function parseGameJson(text: string): GameDocument {
  const game = validateOwnedGame(JSON.parse(text))
  // Written again, the study is only that long if the file is.
  if (text.length > MAX_STUDY_LENGTH && JSON.stringify(game).length > MAX_STUDY_LENGTH)
    throw new Error('Study exceeds the 10 MB limit.')
  return game
}

/** An ordinary position by its signs: no pawns on the edge rows, and en passant only after a move. */
const ORDINARY_FEN =
  /^[1-8KQRBNkqrbn]+\/(?:[1-8KQRBNPkqrbnp]+\/){6}[1-8KQRBNkqrbn]+ (?:w (?:-|[KQkq]+) (?:-|[a-h]6)|b (?:-|[KQkq]+) (?:-|[a-h]3)) \d+ [1-9]\d*$/

const [SPACE, SLASH, ZERO, NINE, WHITE_KING, BLACK_KING] = [...' /09Kk'].map((sign) =>
  sign.charCodeAt(0)
)

/**
 * A quick yes to the positions of ordinary games, which are most of what a library holds. It says
 * yes to nothing that chess.js refuses. A no only means that chess.js has to decide.
 */
export function isOrdinaryFen(fen: string): boolean {
  if (!ORDINARY_FEN.test(fen)) return false
  let squares = 0
  let whiteKings = 0
  let blackKings = 0
  let afterDigit = false
  // The signs are known to be right, and comparing their codes takes a third of the time.
  for (let i = 0; ; i++) {
    const code = fen.charCodeAt(i)
    if (code === SLASH || code === SPACE) {
      if (squares !== 8) return false
      if (code === SPACE) return whiteKings === 1 && blackKings === 1
      squares = 0
      afterDigit = false
    } else if (code < NINE) {
      if (afterDigit) return false
      squares += code - ZERO
      afterDigit = true
    } else {
      squares++
      if (code === WHITE_KING) whiteKings++
      else if (code === BLACK_KING) blackKings++
      afterDigit = false
    }
  }
}

function validateChessFen(fen: string): void {
  // The same validator used by Chess.load, without building a board and hashing every piece.
  // Preserve Chess.load's shorthand handling and exact errors for nonstandard inputs.
  if (!isOrdinaryFen(fen) && !validateFen(fen).ok) new Chess(fen)
}

function validateOwnedGame(value: unknown): GameDocument {
  if (!value || typeof value !== 'object') throw new Error('Invalid game document.')
  const game = value as GameDocument
  safeId(game.id)
  if (game.kind !== undefined && game.kind !== 'chess' && game.kind !== 'checkers')
    throw new Error('Unknown game type.')
  const checkPosition = game.kind === 'checkers' ? parseFen : validateChessFen
  const movePattern = game.kind === 'checkers' ? CHECKERS_MOVE : CHESS_MOVE
  if (
    !game.nodes ||
    typeof game.nodes !== 'object' ||
    !Object.hasOwn(game.nodes, game.rootId) ||
    !Object.hasOwn(game.nodes, game.currentId)
  )
    throw new Error('Game has an invalid move tree.')
  if (typeof game.title !== 'string' || game.title.length > MAX_TITLE_LENGTH)
    throw new Error('Study title must be at most 200 characters.')
  if (!game.headers || Object.values(game.headers).some((value) => typeof value !== 'string'))
    throw new Error('Invalid PGN headers.')
  if (Object.values(game.headers).some((value) => value.length > 2000))
    throw new Error('A tag of a game has at most 2,000 characters.')
  if (Object.keys(game.headers).some((key) => !/^[A-Za-z0-9_]+$/.test(key)))
    throw new Error('Invalid PGN header name.')
  if (typeof game.updatedAt !== 'string' || Number.isNaN(Date.parse(game.updatedAt)))
    game.updatedAt = NO_DATE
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
      // Reviews hand the moves to the engine. The start position has none.
      (nodeId === game.rootId ? node.uci !== '' : !movePattern.test(node.uci)) ||
      typeof node.comment !== 'string' ||
      !Array.isArray(node.nags) ||
      !Array.isArray(node.arrows)
    )
      throw new Error('Invalid move node.')
    checkComment(node.comment)
    checkPosition(node.fen)
    // What only decorates a move is dropped when it is damaged. The moves are worth more.
    const { nags, arrows }: { nags: unknown[]; arrows: unknown[] } = node
    if (!nags.every(isAnnotation)) node.nags = nags.filter(isAnnotation)
    if (!arrows.every(isArrow)) node.arrows = arrows.filter(isArrow)
    for (const child of node.children) {
      if (!game.nodes[child] || game.nodes[child].parentId !== nodeId)
        throw new Error('Move tree has a broken parent link.')
      pending.push(child)
    }
  }
  if (visited.size !== nodeCount || game.nodes[game.rootId].parentId !== null)
    throw new Error('Move tree contains disconnected positions.')
  if (game.review !== undefined && !isReview(game.review, game)) delete game.review
  return game
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object'

const isArrow = (value: unknown): value is Arrow =>
  isObject(value) && typeof value.from === 'string' && typeof value.to === 'string'

const CLASSIFICATIONS: Record<Classification, true> = {
  brilliant: true,
  great: true,
  best: true,
  excellent: true,
  good: true,
  book: true,
  inaccuracy: true,
  mistake: true,
  miss: true,
  blunder: true,
  forced: true
}

function isLine(value: unknown): value is EngineLine {
  return (
    isObject(value) &&
    typeof value.cp === 'number' &&
    (value.mate == null || typeof value.mate === 'number') &&
    Array.isArray(value.pv) &&
    value.pv.every((move) => typeof move === 'string')
  )
}

/** Whether a review holds everything that the window reads from it. */
function isReview(value: unknown, game: GameDocument): value is ReviewReport {
  const accuracy = (value: unknown): boolean => value == null || typeof value === 'number'
  const isMove = (move: unknown): move is MoveReview =>
    isObject(move) &&
    typeof move.nodeId === 'string' &&
    Object.hasOwn(game.nodes, move.nodeId) &&
    typeof move.classification === 'string' &&
    Object.hasOwn(CLASSIFICATIONS, move.classification) &&
    typeof move.bestMove === 'string' &&
    isLine(move.before) &&
    isLine(move.after) &&
    (move.verification == null ||
      (isObject(move.verification) &&
        (move.verification.remainingReasons == null ||
          Array.isArray(move.verification.remainingReasons))))
  return (
    isObject(value) &&
    Array.isArray(value.moves) &&
    value.moves.every(isMove) &&
    typeof value.engineName === 'string' &&
    typeof value.depth === 'number' &&
    accuracy(value.whiteAccuracy) &&
    accuracy(value.blackAccuracy)
  )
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
  checkersStyle: DEFAULT_CHECKERS_STYLE,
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

/** Names with a real country, the newest ones. */
function validCountries(value?: KnownCountries): KnownCountries | undefined {
  if (!value || typeof value !== 'object') return undefined
  return Object.fromEntries(
    Object.entries(value)
      .filter(([name, country]) => knownName(name) === name && COUNTRIES.includes(country))
      .slice(-MAX_KNOWN_COUNTRIES)
  )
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
    value.rating < MIN_REVIEW_RATING ||
    value.rating > MAX_REVIEW_RATING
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
    checkersStyle: currentCheckersStyle(value.checkersStyle),
    boardStyle: currentBoardStyle(value.boardStyle),
    thinkSeconds:
      Number.isInteger(value.thinkSeconds) && value.thinkSeconds >= 1 && value.thinkSeconds <= 60
        ? value.thinkSeconds
        : defaultPreferences.thinkSeconds,
    newGame: validNewGame(value.newGame),
    countries: validCountries(value.countries),
    matches: {
      chess: validMatch(value.matches?.chess),
      checkers: validMatch(value.matches?.checkers)
    }
  }
}
