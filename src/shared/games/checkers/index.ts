/**
 * American (English) checkers: rules, PDN FEN, move text and PDN games, matching the Regicide
 * engine's notation. Pure code, usable in both the main process and the renderer.
 */
export {
  START_FEN,
  isCrowningSquare,
  opponent,
  parseFen,
  pieceAt,
  startPosition,
  toFen,
  type CheckersColor,
  type CheckersPiece,
  type CheckersPosition
} from './board'
export {
  applyMove,
  findMove,
  legalMoves,
  parseMove,
  perft,
  playMove,
  type CheckersMove
} from './moves'
export { NO_PROGRESS_PLIES, gameOutcome, reversiblePlies, type CheckersOutcome } from './outcome'
export {
  addCheckersMove,
  createCheckersGame,
  exportPdn,
  gamePositions,
  importPdn,
  normalizeResult,
  type CheckersGame,
  type CheckersGameNode
} from './pdn'
