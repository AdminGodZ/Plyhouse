import type {
  Arrow,
  EngineLine,
  EngineProfile,
  GameDocument,
  GameKind,
  LibraryEntry,
  Mode,
  MoveReview,
  Preferences,
  Side
} from '../../../shared/types'

/** The live search's top line once it is deep enough to show, with the position it scores. */
export interface LiveEval {
  fen: string
  line: EngineLine
}

export interface PlaySettings {
  opponent: 'engine' | 'human'
  humanSide: Side
  minutes: number
  increment: number
  elo: number | null
  fromCurrent: boolean
}
export interface MatchPlayer {
  engineId: string
  /** Target Elo, or null for full strength. */
  elo: number | null
}
export interface MatchSettings {
  /** Player A starts as White; with swapColors the sides alternate each game. */
  a: MatchPlayer
  b: MatchPlayer
  moveTime: number
  games: number
  swapColors: boolean
  fromCurrent: boolean
}
export interface MatchState {
  status: 'idle' | 'running' | 'paused' | 'between' | 'ended'
  /** The game being played; chess when absent. */
  kind?: GameKind
  settings: MatchSettings
  startFen: string
  /** Zero-based index of the game being played. */
  game: number
  scoreA: number
  scoreB: number
  results: string[]
}
export interface PlayState {
  status: 'idle' | 'running' | 'paused' | 'ended'
  /** The game being played; chess when absent. */
  kind?: GameKind
  settings: PlaySettings
  whiteMs: number
  blackMs: number
  result: string
  reason: string
  startFen: string
}
export interface PlyhouseController {
  ready: boolean
  transitioning: boolean
  desktop: boolean
  game: GameDocument
  library: LibraryEntry[]
  engines: EngineProfile[]
  preferences: Preferences
  setPreferences(patch: Partial<Preferences>): void
  mode: Mode
  page: 'home' | 'workspace'
  goHome(): Promise<void>
  setMode(mode: Mode): void
  error: string | null
  clearError(): void
  saveStatus: 'saving' | 'saved' | 'error'
  /**
   * Starts a study of `kind` (default: the open study's game) from `fen` or the start position.
   * Returns its id, or null when something else was opened in the meantime.
   */
  newStudy(fen?: string, kind?: GameKind, title?: string): Promise<string | null>
  /** Corrects the position the open study starts from, as long as it has no moves. */
  setStartPosition(fen: string): void
  loadStudy(id: string): Promise<void>
  deleteStudy(id: string): Promise<void>
  renameStudy(title: string): void
  importText(text: string, ply?: number, onError?: (message: string) => void): Promise<boolean>
  /** Whether a chosen game was opened. A chosen picture comes back, for `useScreenshot` to read. */
  importFile(onError: (message: string) => void): Promise<boolean | Blob>
  exportFile(): Promise<void>
  updateComment(comment: string): void
  updateArrows(arrows: Arrow[]): void
  makeMove(from: string, to: string, promotion?: string): void
  /** Plays a move by the id its game stores, e.g. Regicide's `11x18x25` in checkers. */
  playMoveById(id: string): void
  navigate(target: 'first' | 'previous' | 'next' | 'last' | string): void
  promoteBranch(): void
  flip(): void
  liveEnabled: boolean
  setLiveEnabled(enabled: boolean): void
  liveLoading: boolean
  liveLines: EngineLine[]
  /**
   * What the eval bar shows from live analysis: kept from the last position until the new
   * search reaches a steady depth, so the bar does not bob with every move.
   */
  liveEval: LiveEval | undefined
  reviewRunning: boolean
  reviewCompleted: number
  reviewTotal: number
  reviewMoves: MoveReview[]
  runReview(): Promise<void>
  cancelReview(): void
  play: PlayState
  /** Starts a game of `kind` (default: the open study's game). */
  startPlay(settings: PlaySettings, kind?: GameKind): Promise<void>
  togglePause(): void
  resign(): void
  /** Ends the game drawn if the opponent agrees; an engine accepts only when it is not better. */
  offerDraw(): boolean
  stopPlay(): void
  /** Replays the last game's settings from the same start position, with colours swapped. */
  rematch(): Promise<void>
  /** Undo the last move (and the engine's reply) in a game against the engine. */
  takeBack(): void
  canTakeBack: boolean
  /**
   * The eval bar's line in a match: the analysis engine's steady evaluation, or the score of the
   * engine that just moved when there is no analysis engine.
   */
  matchEval: EngineLine | undefined
  match: MatchState
  startMatch(settings: MatchSettings, kind?: GameKind): Promise<void>
  toggleMatchPause(): void
  stopMatch(): void
  /** Opens the workspace in a mode without creating a new study. */
  /** Opens the workspace in a mode, starting a board of `kind` first when the open study is another game. */
  openWorkspace(mode: Mode, kind?: GameKind): Promise<void>
  addEngine(): Promise<void>
  /** Asks for a folder (an engine's endgame database); null when cancelled or unavailable. */
  chooseFolder(title: string): Promise<string | null>
  inspectEngine(id: string): Promise<EngineProfile>
  saveEngine(engine: EngineProfile): Promise<void>
  removeEngine(id: string): Promise<void>
}
