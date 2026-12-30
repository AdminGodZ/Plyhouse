import type { BoardStyleId, CheckersStyleId, OwnPiecesId, PieceStyleId } from './appearance'
import type { OwnPieces, PieceFolder } from './own-pieces'

export type Side = 'w' | 'b'
/** The games Plyhouse plays. Studies saved before checkers existed have no kind and are chess. */
export type GameKind = 'chess' | 'checkers'
export type Mode = 'analyze' | 'play' | 'match'
export type Classification =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'book'
  | 'inaccuracy'
  | 'mistake'
  | 'miss'
  | 'blunder'
  /** Checkers only: the sole legal move (captures are mandatory). Chess grades a sole move Best. */
  | 'forced'
/** An arrow someone drew. From a square to itself, it is a mark on that square. */
export interface Arrow {
  from: string
  to: string
  color?: string
}
export interface GameNode {
  id: string
  parentId: string | null
  children: string[]
  fen: string
  san: string
  uci: string
  comment: string
  nags: number[]
  arrows: Arrow[]
}
export interface GameDocument {
  id: string
  /** Absent in studies saved before Plyhouse played more than chess. */
  kind?: GameKind
  title: string
  headers: Record<string, string>
  rootId: string
  currentId: string
  nodes: Record<string, GameNode>
  updatedAt: string
  review?: ReviewReport
}
export interface EngineOption {
  name: string
  type: 'spin' | 'check' | 'combo' | 'string' | 'button'
  default?: string
  min?: number
  max?: number
  values?: string[]
}
export interface EngineProfile {
  id: string
  name: string
  path?: string
  bundled: boolean
  // Compatibility discovered by a UCI handshake, not a trust guarantee.
  reviewBackend?: 'native-stockfish'
  options: Record<string, string | number | boolean>
  availableOptions?: EngineOption[]
  /** The games this engine plays. Absent for engines stored before checkers existed: chess. */
  games?: GameKind[]
  /**
   * Your own checkers engines: for whom a high score is good, the side to move or always one color
   * (see checkerboard.ts).
   */
  scoreSide?: 'mover' | 'black' | 'white'
  /** Set when the engine cannot run here, saying why (a bundled engine that is not built or blocked). */
  unavailable?: string
}
export interface EngineLine {
  multipv: number
  depth: number
  cp: number
  mate: number | null
  pv: string[]
  nodes: number
  nps: number
  wdl?: [number, number, number]
  /**
   * Checkers only: `mate` is a win the endgame database proves. Its distance counts the moves to
   * the next capture or man move the tables require (or to reaching the tables), not to the end of
   * the game, so read it as "won", not "wins in N". Your own engine only says that it has won.
   */
  proof?: 'database'
}
export interface RunningClock {
  /** Milliseconds left. */
  left: number
  /** Extra milliseconds per move. */
  increment: number
}
export interface SearchRequest {
  id: string
  /** The game of `fen`, `history` and the moves. Absent: chess. */
  game?: GameKind
  engineId: string
  channel: 'live' | 'play' | 'review'
  fen: string
  depth: number
  multiPV: number
  moveTime?: number
  /** Both clocks of a game played on time, for an engine that plans its moves itself. */
  clock?: Record<Side, RunningClock>
  nodes?: number
  elo?: number
  searchMoves?: string[]
  history?: { initialFen: string; moves: string[] }
}
export interface SearchResult {
  id: string
  bestMove: string
  lines: EngineLine[]
  engineName: string
  recentRoots?: EngineLine[]
  recentIterations?: RootSearchIteration[]
  searchedNodes?: number
  elapsedMs?: number
  /** It was stopped before it was done, so the same search can find something else another time. */
  cutOff?: boolean
}
export interface RootSearchIteration {
  depth: number
  lines: EngineLine[]
}
export interface EngineUpdate {
  id: string
  channel: SearchRequest['channel']
  line: EngineLine
}
export type ReviewVerificationReason =
  | 'critical-label'
  | 'mate'
  | 'classification-boundary'
  | 'root-instability'
  | 'played-outside-candidates'
  | 'score-disagreement'
  | 'tactical-opportunity'
  | 'incomplete-search'
export interface MoveReview {
  nodeId: string
  classification: Classification
  before: EngineLine
  after: EngineLine
  alternatives?: EngineLine[]
  // White-relative evaluation after the played move, restricted to accepting
  // the offered material. Its PV starts with the opponent's capture.
  sacrificeLine?: EngineLine
  verification?: {
    initialDepth: number
    finalDepth: number
    reasons: ReviewVerificationReason[]
    unresolved: boolean
    remainingReasons?: ReviewVerificationReason[]
  }
  bestMove: string
  expectedPointsLoss: number
  accuracy: number
}
export interface ReviewReport {
  /** Optional neutral secondary evidence. Never an input to grading or game scores. */
  mateEvidence?: import('./mate-evidence').ReviewMateEvidence
  whiteRating?: number
  blackRating?: number
  engineId: string
  engineName: string
  depth: number
  rating: number
  completedAt: string
  moves: MoveReview[]
  whiteAccuracy: number | null
  blackAccuracy: number | null
  /** The game reviewed; absent: chess. A checkers report's `version` is its own model's. */
  game?: GameKind
  // 8 is the final Book annotation identity over unchanged primary model 7.
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8
}
export interface ReviewProgress {
  id: string
  completed: number
  total: number
  move?: MoveReview
  /** With the first progress: all moves that are still known from earlier reviews. */
  known?: MoveReview[]
}
export interface ReviewRequest {
  id: string
  game: GameDocument
  engineId: string
  depth: number
  rating: number
}
export interface LibraryEntry {
  id: string
  kind?: GameKind
  title: string
  updatedAt: string
  white: string
  black: string
  result: string
  moves: number
  /** How the game ended: the position after its last move, for thumbnails. */
  fen?: string
}
export interface Preferences {
  /** The chess engine for analysis and play. */
  engineId: string
  /** The checkers engine; absent in preferences saved before checkers existed. */
  checkersEngineId?: string
  depth: number
  reviewDepth: number
  multiPV: number
  rating: number
  theme: 'light' | 'dark' | 'system'
  appColor: string
  orientation: Side
  showArrows: boolean
  gameSounds: boolean
  soundStyle: 'auto' | 'wood' | 'disc'
  soundVolume: number
  /** The chess pieces. */
  pieceStyle: PieceStyleId | OwnPiecesId
  checkersStyle: CheckersStyleId
  boardStyle: BoardStyleId
  /** How many seconds the computer thinks about each move against you at full strength. */
  thinkSeconds: number
  /** The countries picked for players, for their next games (see players.ts). */
  countries?: import('./players').KnownCountries
  /** What the last game was started with, for the next one. Absent before the first game. */
  newGame?: NewGame
  /** How engine matches of each game were last set up. */
  matches?: Partial<Record<GameKind, MatchSetup>>
}
export interface MatchPlayer {
  engineId: string
  /** Target Elo, or null for full strength. */
  elo: number | null
  /** Milliseconds per move, without a clock. */
  moveTime: number
  /** Plays with this clock instead. */
  clock?: Clock
}
export interface MatchSetup {
  /** Player A starts as White; with swapColors the sides alternate each game. */
  a: MatchPlayer
  b: MatchPlayer
  games: number
  swapColors: boolean
}
export interface Clock {
  /** Minutes for the whole game. 0 is no clock. */
  minutes: number
  /** Extra seconds per move. */
  increment: number
}
/** Your clock is also the computer's, and White's is also Black's, unless `opponent` differs. */
export interface NewGame extends Clock {
  /** The computer's level, or null for full strength. */
  elo: number | null
  opponent?: Clock
}
export interface BootstrapData {
  games: LibraryEntry[]
  current: GameDocument | null
  engines: EngineProfile[]
  preferences: Preferences
  ownPieces?: OwnPieces[]
}
/**
 * A newer version, and what to do about it. `wait`: it downloads. `restart`: that installs it.
 * `retry`: its download stopped. `download`: this system needs the file itself. `refuse`: its file
 * was not what Plyhouse's owner signed.
 */
export interface UpdateNotice {
  version: string
  action: 'wait' | 'restart' | 'retry' | 'download' | 'refuse'
}
export type UpdateCheck =
  /** `unsigned`: the newest release does not come from Plyhouse's owner. */
  | { state: 'current' | 'unsigned' }
  | { state: 'downloading' | 'stopped' | 'ready' | 'available'; version: string }
/** What About Plyhouse says about this copy and this computer. */
export interface AboutInfo {
  version: string
  system: string
  chessEngine: string
  checkersEngine: string
  /** The AppImage starts like that where the system forbids programs to lock themselves in. */
  sandboxOff?: boolean
}
export interface PlyhouseAPI {
  platform?: string
  checkpointGame?(game: GameDocument): void
  onCloseRequested?(callback: () => Promise<void>): () => void
  bootstrap(): Promise<BootstrapData>
  /**
   * After an update or a copy of the library, studies are listed as they were known last. This reads
   * them, and gives the whole library if any of them is different.
   */
  checkLibrary?(): Promise<LibraryEntry[] | null>
  saveGame(game: GameDocument): Promise<LibraryEntry>
  loadGame(id: string): Promise<GameDocument>
  deleteGame(id: string): Promise<void>
  /** The text of a chosen game file, the bytes of a chosen picture, or null when cancelled. */
  importFile(): Promise<string | Uint8Array<ArrayBuffer> | null>
  /** A native folder picker; null when cancelled. */
  chooseFolder(title: string): Promise<string | null>
  /** Saves a game file; `format` picks the extension (PGN unless given). */
  exportFile(text: string, title: string, format?: 'PGN' | 'PDN'): Promise<boolean>
  savePreferences(preferences: Preferences): Promise<void>
  /** Asks for a folder and reads the chess pieces in it; null when cancelled. */
  choosePieces?(): Promise<PieceFolder | null>
  savePieces?(pieces: Omit<OwnPieces, 'id'>): Promise<OwnPieces>
  removePieces?(id: OwnPiecesId): Promise<void>
  addEngine(game: GameKind): Promise<EngineProfile | null>
  updateEngine(engine: EngineProfile): Promise<EngineProfile>
  removeEngine(id: string): Promise<void>
  inspectEngine(id: string): Promise<EngineProfile>
  search(request: SearchRequest): Promise<SearchResult>
  cancelSearch(channel: SearchRequest['channel']): Promise<void>
  review(request: ReviewRequest): Promise<ReviewReport>
  cancelReview(id: string): Promise<void>
  onEngineUpdate(callback: (update: EngineUpdate) => void): () => void
  onReviewProgress(callback: (progress: ReviewProgress) => void): () => void
  /** Stockfish does not start here, so Lite stands in for it. Gives the engines as they are now. */
  onStockfishFails?(callback: (engines: EngineProfile[]) => void): () => void
  /** The window has been minimized or hidden for a while, or is back. */
  onAway?(callback: (away: boolean) => void): () => void
  about?(): Promise<AboutInfo>
  /** The menu asked for About Plyhouse. */
  onShowAbout?(callback: () => void): () => void
  /** Shows the folder with the saved games. */
  openLibraryFolder?(): Promise<void>
  /** Rejects when GitHub can't be reached. */
  checkForUpdates?(): Promise<UpdateCheck>
  updateNotice?(): Promise<UpdateNotice | null>
  /** Restarts into the downloaded update, or opens the download in the browser. */
  getUpdate?(): Promise<void>
  onUpdateNotice?(callback: (notice: UpdateNotice) => void): () => void
  /** How far the update's download is, in percent. */
  onUpdateProgress?(callback: (percent: number) => void): () => void
}
