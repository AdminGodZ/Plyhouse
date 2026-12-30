import type { OwnPiecesId } from '../../../shared/appearance'
import type { OwnPieces } from '../../../shared/own-pieces'
import type { Problem } from './problems'
import type {
  Arrow,
  Clock,
  EngineLine,
  EngineProfile,
  GameDocument,
  GameKind,
  LibraryEntry,
  MatchSetup,
  Mode,
  MoveReview,
  Preferences,
  Side
} from '../../../shared/types'

export interface PlaySettings {
  opponent: 'engine' | 'human'
  humanSide: Side
  clocks: Record<Side, Clock>
  elo: number | null
  fromCurrent: boolean
}
export interface MatchSettings extends MatchSetup {
  /** Starts every game from the position on the board. */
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
  /** Milliseconds left in this game, for a player with a clock. */
  clocks: Record<Side, number>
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
  /** The last thing that went wrong, until it is dismissed or right again. */
  problem: Problem | null
  report(problem: Problem): void
  /** Takes the message away, if it is one of `these`. */
  dismissProblem(these?: (problem: Problem) => boolean): void
  saveStatus: 'saving' | 'saved' | 'error'
  /**
   * Starts a study of `kind` (default: the open study's game) from `fen` or the start position.
   * Returns its id, or null when something else was opened in the meantime.
   */
  newStudy(fen?: string, kind?: GameKind, title?: string): Promise<string | null>
  /** Corrects the position the open study starts from, as long as it has no moves. */
  setStartPosition(fen: string): void
  loadStudy(id: string): Promise<void>
  /** Reads a study without opening it. */
  readStudy(id: string): Promise<GameDocument>
  deleteStudy(id: string): Promise<void>
  renameStudy(title: string): void
  /** Whether the game in `text` opened. If not, `onProblem` (default: `report`) hears why. */
  importText(text: string, onProblem?: (problem: Problem) => void): Promise<boolean>
  /** Opens a game that was read from text before. Returns whether it is the open one now. */
  openImported(game: GameDocument): Promise<boolean>
  /** Changes a player's rating in the open study. */
  setPlayerRating(side: Side, rating: number | undefined): void
  /** Changes a player's country in the open study, and remembers it for that name. */
  setPlayerCountry(side: Side, country: string | undefined): void
  /** Remembers a country for the next games of the player with this name. */
  rememberCountry(name: string | undefined, country: string | undefined): void
  /** The text of a chosen file, or the picture for `useScreenshot` to read. Null when cancelled. */
  chooseFile(): Promise<string | Blob | null>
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
  /** The evaluation live analysis shows: the last position's until the new one's is known. */
  liveEval: EngineLine | undefined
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
  offerDraw(): Promise<boolean>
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
  /**
   * Opens the workspace in a mode without creating a new study. When the open study is another game
   * than `kind`, or to start from `fen`, it shows a board that is saved only once there is a game.
   */
  openWorkspace(mode: Mode, kind?: GameKind, fen?: string): Promise<void>
  /** The user's own chess sets. */
  ownPieces: readonly OwnPieces[]
  /** Asks for a folder with pictures of the pieces and plays with them, or rejects. */
  addPieces(): Promise<void>
  removePieces(id: OwnPiecesId): Promise<void>
  addEngine(kind: GameKind): Promise<void>
  /** Asks for a folder (an engine's endgame database); null when cancelled or unavailable. */
  chooseFolder(title: string): Promise<string | null>
  inspectEngine(id: string): Promise<EngineProfile>
  saveEngine(engine: EngineProfile): Promise<void>
  removeEngine(id: string): Promise<void>
}
