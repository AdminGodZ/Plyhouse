import { randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { UciEngine } from './uci'
import { RegicideEngine, REGICIDE_OPTIONS, regicideDatabaseFolder } from './regicide'
import { annotateFinalBookMoves } from './annotate-final-book'
import { reviewEngineCount, reviewMoves, reviewStretches } from './chess-review'
import { MateEvidenceController, confirmationSupported } from './mate-evidence-controller'
import { snapshotBackend, profileHash, type EvidenceSnapshot } from './mate-evidence-assets'
import { createMateEvidence } from './review-mate-evidence'
import { engineLimit } from './engine-limits'
import {
  REGICIDE_NAME,
  bundledEnginePath,
  bundledEngines,
  engineDisplayName,
  isBundledChessEngineId,
  isRegicide,
  nativeReviewBackend,
  regicideBinaryPath,
  regicideUnavailable
} from './bundled-engines'
import { mainline } from '../shared/game'
import { GAMES } from '../shared/games'
import { checkersOutcome } from '../shared/games/checkers-document'
import {
  CHECKERS_REVIEW_MODEL_VERSION,
  checkersAverageAccuracy,
  checkersResultLine,
  classifyCheckersMove
} from '../shared/checkers-review'
import { ANALYSIS_MODEL_VERSION, averageAccuracy } from '../shared/analysis'
import { assertEnginePlays, validateGame, validateSearch, safeId } from '../shared/validation'
import type { Storage } from './storage'
import type {
  EngineProfile,
  EngineLine,
  GameDocument,
  GameNode,
  EngineUpdate,
  ReviewProgress,
  ReviewReport,
  ReviewRequest,
  SearchRequest,
  SearchResult
} from '../shared/types'

/** The development location of the Regicide build for this platform (see build-regicide.ts). */
export function defaultRegicidePath(): string {
  return regicideBinaryPath(resolve('resources/engines/regicide'))
}

interface EngineChannel {
  engine: UciEngine | RegicideEngine
  /** The other engines sharing a chess review. */
  helpers?: UciEngine[]
  reusableId?: string
  idle?: NodeJS.Timeout
}

export class EngineManager {
  private channels = new Map<string, EngineChannel>()
  private reviewId: string | null = null
  private reviewToken: symbol | null = null
  private reviewAbort: AbortController | null = null
  private confirmationJobs = new Map<string, MateEvidenceController>()
  private ownedConfirmations = new Set<MateEvidenceController>()
  constructor(
    private storage: Storage,
    private bundledPath: string,
    private evidenceOptions?: { utilityPath: string; runtime?: string },
    private regicidePath = defaultRegicidePath(),
    /** How many engines share a chess review. */
    private reviewEngines = reviewEngineCount
  ) {}
  /** Why an engine cannot run here, or undefined. Only the bundled checkers engine can be missing. */
  availability(profile: EngineProfile): string | undefined {
    if (isRegicide(profile)) return regicideUnavailable(this.regicidePath)
    return undefined
  }
  /** A Regicide process with the profile's settings. */
  private regicide(profile: EngineProfile): RegicideEngine {
    const unavailable = this.availability(profile)
    if (unavailable) throw new Error(unavailable)
    const folder = regicideDatabaseFolder(profile.options)
    if (folder && !(existsSync(folder) && statSync(folder).isDirectory()))
      throw new Error(
        `The endgame database folder ${folder} does not exist. Choose another folder in Regicide's settings, or clear it.`
      )
    return new RegicideEngine(this.regicidePath)
  }
  cancel(channel: SearchRequest['channel']): void {
    const current = this.channels.get(channel)
    clearTimeout(current?.idle)
    current?.engine.dispose()
    for (const helper of current?.helpers ?? []) helper.dispose()
    this.channels.delete(channel)
    if (channel === 'review') {
      this.reviewAbort?.abort()
      this.reviewAbort = null
      if (this.reviewId) this.confirmationJobs.get(this.reviewId)?.cancel()
      this.reviewId = null
      this.reviewToken = null
    }
  }
  /**
   * Restart live analysis and play so they pick up changed engine settings.
   * A running review keeps the engine and options it started with.
   */
  restartInteractiveSearches(): void {
    this.cancel('live')
    this.cancel('play')
  }
  cancelReview(id: string): void {
    if (this.reviewId === id) this.cancel('review')
  }
  async inspect(profile: EngineProfile): Promise<EngineProfile> {
    if (isRegicide(profile)) {
      const unavailable = this.availability(profile)
      if (unavailable) throw new Error(unavailable)
      const engine = new RegicideEngine(this.regicidePath)
      try {
        await engine.inspect()
        return {
          ...profile,
          name: REGICIDE_NAME,
          games: ['checkers'],
          availableOptions: REGICIDE_OPTIONS.map((option) => ({ ...option }))
        }
      } finally {
        engine.dispose()
      }
    }
    const engine = new UciEngine(profile, bundledEnginePath(this.bundledPath, profile))
    try {
      const info = await engine.inspect()
      const hash = profile.bundled && bundledEngines.find(({ id }) => id === profile.id)?.hash
      return {
        ...profile,
        reviewBackend: nativeReviewBackend(profile, info),
        name: engineDisplayName(profile, info.name),
        availableOptions: info.options.map((option) => {
          const limit = engineLimit(option.name, profile.bundled)
          return {
            ...option,
            default: option.name === 'Hash' && hash ? String(hash) : option.default,
            max: Number.isFinite(limit) ? Math.min(option.max ?? limit, limit) : option.max
          }
        })
      }
    } finally {
      engine.dispose()
    }
  }
  async search(value: SearchRequest, emit: (update: EngineUpdate) => void): Promise<SearchResult> {
    const request = validateSearch(value)
    if (request.channel === 'review')
      throw new Error('Use the game review action for review searches.')
    const profile = this.storage.engine(request.engineId)
    const game = request.game ?? 'chess'
    assertEnginePlays(profile, game)
    if (game === 'checkers' && !isRegicide(profile))
      throw new Error(`${profile.name} cannot be run for checkers. Choose Regicide.`)
    // Compiling bundled Stockfish's WASM on each move costs more than many searches.
    // Keep at most one worker per interactive channel. Custom engines retain their
    // process-per-search isolation. Reviews continue to own a separate process.
    // Live analysis follows one game, so its engine also keeps its hash table from move to move
    // and carries on where it was instead of starting over. So does a player at full strength.
    // A weaker one must not know what a stronger search found.
    const keepsHash = request.channel === 'live' || request.elo === undefined
    const reusableId =
      profile.bundled && (isBundledChessEngineId(profile.id) || (keepsHash && isRegicide(profile)))
        ? profile.id
        : undefined
    const previous = this.channels.get(request.channel)
    let engine: UciEngine | RegicideEngine
    if (
      reusableId &&
      previous?.reusableId === reusableId &&
      !previous.engine.isClosed() &&
      // Only the end of its process ends a Regicide search early.
      (previous.engine instanceof UciEngine || !previous.engine.isSearching())
    ) {
      clearTimeout(previous.idle)
      engine = previous.engine
      // UciEngine serializes searches until the old bestmove acknowledges stop.
      if (engine instanceof UciEngine) void engine.stop()
    } else {
      this.cancel(request.channel)
      engine =
        game === 'checkers'
          ? this.regicide(profile)
          : new UciEngine(profile, bundledEnginePath(this.bundledPath, profile))
    }
    const session: EngineChannel = { engine, reusableId }
    this.channels.set(request.channel, session)
    const current = (): boolean => this.channels.get(request.channel) === session
    try {
      const update = (line: EngineLine): void => {
        if (current()) emit({ id: request.id, channel: request.channel, line })
      }
      const result =
        engine instanceof UciEngine
          ? await engine.search(request, profile, update, { current, newGame: !keepsHash })
          : await engine.search(request, profile, update)
      if (!current()) throw new Error('Search cancelled')
      if (reusableId) {
        session.idle = setTimeout(() => {
          if (current()) this.cancel(request.channel)
        }, 15_000)
        session.idle.unref()
      } else this.cancel(request.channel)
      return { ...result, engineName: engineDisplayName(profile, result.engineName) }
    } catch (error) {
      if (!current()) throw new Error('Search cancelled', { cause: error })
      this.cancel(request.channel)
      throw error
    }
  }
  async review(
    value: ReviewRequest,
    emit: (progress: ReviewProgress) => void
  ): Promise<ReviewReport> {
    const game = validateGame(value.game)
    safeId(value.id)
    if (
      !Number.isInteger(value.depth) ||
      value.depth < 1 ||
      value.depth > 30 ||
      !Number.isFinite(value.rating) ||
      value.rating < 400 ||
      value.rating > 2800
    )
      throw new Error('Invalid review settings.')
    const nodes = mainline(game)
    if (!nodes.length) throw new Error('Play or import a game before running review.')
    if (game.kind === 'checkers') return this.reviewCheckers(value, game, nodes, emit)
    // Full/Lite remain the defaults. An explicitly selected native profile is
    // eligible after inspection discovers compatible Stockfish capabilities.
    const selected = this.storage.engines().find((engine) => engine.id === value.engineId)
    const reviewEngine =
      selected?.reviewBackend === 'native-stockfish'
        ? selected
        : this.storage.engine(isBundledChessEngineId(value.engineId) ? value.engineId : 'stockfish')
    // Several copies of the bundled engine share a review, one thread each. That beats one copy with
    // many threads, and the review is the same on every computer. More memory changes little.
    const bundled = bundledEngines.find(({ id }) => id === reviewEngine.id)
    const profile: EngineProfile = {
      ...reviewEngine,
      options: bundled
        ? { Hash: bundled.hash, Threads: 1 }
        : { Hash: reviewEngine.options.Hash ?? 64, Threads: reviewEngine.options.Threads ?? 1 }
    }
    this.cancel('review')
    const token = Symbol(value.id)
    this.reviewToken = token
    const reviewAbort = new AbortController()
    this.reviewAbort = reviewAbort
    this.reviewId = value.id
    const enginePath = bundledEnginePath(this.bundledPath, profile)
    const engine = new UciEngine(profile, enginePath)
    const channel: EngineChannel = { engine }
    this.channels.set('review', channel)
    // Reads every file of the engine, while the engine itself starts.
    const snapshotting: Promise<EvidenceSnapshot | undefined> =
      this.evidenceOptions && confirmationSupported(profile)
        ? snapshotBackend(
            profile,
            enginePath,
            this.evidenceOptions.runtime || process.execPath,
            this.evidenceOptions.utilityPath,
            reviewAbort.signal
          ).catch(
            // Primary review can proceed; unavailable immutable assets explicitly skip confirmation.
            () => undefined
          )
        : Promise.resolve(undefined)
    const report: ReviewReport = {
      whiteRating:
        Number(game.headers.WhiteElo) >= 400
          ? Math.min(2800, Number(game.headers.WhiteElo))
          : value.rating,
      blackRating:
        Number(game.headers.BlackElo) >= 400
          ? Math.min(2800, Number(game.headers.BlackElo))
          : value.rating,
      version: ANALYSIS_MODEL_VERSION,
      engineId: profile.id,
      engineName: profile.name,
      depth: value.depth,
      rating: value.rating,
      completedAt: '',
      moves: [],
      whiteAccuracy: null,
      blackAccuracy: null
    }
    const check = (): void => {
      if (this.reviewToken !== token || this.reviewId !== value.id)
        throw new Error('Review cancelled')
    }
    try {
      const identity = await engine.inspect()
      const major = Number(identity.name.match(/^Stockfish\s+(\d+)\b/i)?.[1])
      if (!Number.isFinite(major) || major < 19)
        throw new Error('Game review requires Stockfish 19 or newer.')
      if (!profile.bundled && nativeReviewBackend(profile, identity) !== 'native-stockfish')
        throw new Error('Native review requires Stockfish 19 with MultiPV and WDL support.')
      report.engineName = engineDisplayName(profile, identity.name)
      const snapshot = await snapshotting
      check()
      const stretches = reviewStretches(game, nodes)
      const helpers = Array.from(
        { length: Math.min(this.reviewEngines(profile), stretches.length) - 1 },
        () => new UciEngine(profile, enginePath)
      )
      channel.helpers = helpers
      emit({ id: value.id, completed: 0, total: nodes.length })
      report.moves = await reviewMoves(
        {
          game,
          nodes,
          engineId: profile.id,
          depth: value.depth,
          ratings: { w: report.whiteRating!, b: report.blackRating! }
        },
        profile,
        [engine, ...helpers],
        stretches,
        check,
        (move, completed) => emit({ id: value.id, completed, total: nodes.length, move })
      )
      report.whiteAccuracy = averageAccuracy(report.moves, game, 'w')
      report.blackAccuracy = averageAccuracy(report.moves, game, 'b')
      report.completedAt = new Date().toISOString()
      engine.dispose()
      for (const helper of helpers) helper.dispose()
      // Final labels cannot feed primary scheduling/grading. Bind sidecars only afterward.
      const finalReport = annotateFinalBookMoves(game, report)
      if (this.evidenceOptions) {
        check()
        for (const previous of this.ownedConfirmations)
          if (!previous.hasRetainedCleanup) this.ownedConfirmations.delete(previous)
        const blockedReason = this.ownedConfirmations.size
          ? 'Previous confirmation cleanup remains quarantined; no new confirmation is launched'
          : undefined
        const controller = new MateEvidenceController({
          utilityScript: this.evidenceOptions.utilityPath,
          cwd: process.cwd(),
          runtime: this.evidenceOptions.runtime,
          snapshot,
          snapshotRequired: true,
          blockedReason
        })
        this.confirmationJobs.set(value.id, controller)
        this.ownedConfirmations.add(controller)
        try {
          const envelope = await controller.confirm(game, finalReport, profile, this.bundledPath)
          check()
          const evidence = createMateEvidence(
            game,
            finalReport,
            profile,
            snapshot || { profileSHA256: profileHash(profile), assets: [] },
            envelope
          )
          if (evidence) finalReport.mateEvidence = evidence
        } finally {
          if (this.confirmationJobs.get(value.id) === controller)
            this.confirmationJobs.delete(value.id)
          if (!controller.hasRetainedCleanup) this.ownedConfirmations.delete(controller)
        }
      }
      return finalReport
    } finally {
      reviewAbort.abort()
      if (this.channels.get('review') === channel) {
        this.channels.delete('review')
        this.reviewId = null
        this.reviewToken = null
        this.reviewAbort = null
      }
      engine.dispose()
      for (const helper of channel.helpers ?? []) helper.dispose()
    }
  }
  /**
   * Checkers review (see shared/checkers-review.ts): every mainline position is searched once at
   * the review depth with Regicide. The search before a move
   * gives the best move; the search after it, at the same depth, the played move's score. A
   * position where the game has ended is scored from its result instead.
   */
  private async reviewCheckers(
    value: ReviewRequest,
    game: GameDocument,
    nodes: GameNode[],
    emit: (progress: ReviewProgress) => void
  ): Promise<ReviewReport> {
    const profile = this.storage.engine('regicide')
    this.cancel('review')
    const engine = this.regicide(profile)
    const token = Symbol(value.id)
    this.reviewToken = token
    this.reviewId = value.id
    this.channels.set('review', { engine })
    const check = (): void => {
      if (this.reviewToken !== token || this.reviewId !== value.id)
        throw new Error('Review cancelled')
      // The driver ends a search that overruns its deadline and closes the engine.
      if (engine.isClosed())
        throw new Error(`${profile.name} stopped during the review. Choose a lower review depth.`)
    }
    const report: ReviewReport = {
      version: CHECKERS_REVIEW_MODEL_VERSION,
      game: 'checkers',
      engineId: profile.id,
      engineName: profile.name,
      depth: value.depth,
      rating: value.rating,
      completedAt: '',
      moves: [],
      whiteAccuracy: null,
      blackAccuracy: null
    }
    const initialFen = game.nodes[game.rootId].fen
    const played: string[] = []
    const evaluate = async (node: GameNode): Promise<EngineLine> => {
      const outcome = checkersOutcome(game, node.id)
      if (outcome) {
        const whiteScore = GAMES.checkers.whiteScore(outcome.result) ?? 0.5
        return checkersResultLine(whiteScore, value.depth)
      }
      const result = await engine.search(
        {
          id: randomUUID(),
          game: 'checkers',
          engineId: profile.id,
          channel: 'review',
          fen: node.fen,
          depth: value.depth,
          multiPV: 1,
          history: { initialFen, moves: [...played] }
        },
        profile,
        () => {}
      )
      check()
      report.engineName = engineDisplayName(profile, result.engineName)
      if (!result.lines[0]) throw new Error('Engine returned no evaluation for this position.')
      return result.lines[0]
    }
    try {
      emit({ id: value.id, completed: 0, total: nodes.length })
      check()
      let before = await evaluate(game.nodes[game.rootId])
      for (const node of nodes) {
        check()
        const parent = game.nodes[node.parentId!]
        played.push(node.uci)
        // The child search is the opponent's view after the played move, at the parent's depth;
        // EngineLine scores are White's, so grading reads both from the mover's side.
        const after = await evaluate(node)
        const review = classifyCheckersMove(node, parent.fen, before, after)
        report.moves.push(review)
        emit({ id: value.id, completed: report.moves.length, total: nodes.length, move: review })
        before = after
      }
      report.whiteAccuracy = checkersAverageAccuracy(report.moves, game, 'w')
      report.blackAccuracy = checkersAverageAccuracy(report.moves, game, 'b')
      report.completedAt = new Date().toISOString()
      return report
    } catch (error) {
      if (this.reviewToken !== token) throw new Error('Review cancelled', { cause: error })
      throw error
    } finally {
      if (this.channels.get('review')?.engine === engine) {
        this.channels.delete('review')
        this.reviewId = null
        this.reviewToken = null
      }
      engine.dispose()
    }
  }
  dispose(): void {
    this.reviewAbort?.abort()
    this.reviewAbort = null
    // before-quit cannot rely on a timer after the Electron host exits.
    for (const controller of this.ownedConfirmations) {
      controller.dispose()
      if (!controller.hasRetainedCleanup) this.ownedConfirmations.delete(controller)
    }
    for (const { engine, helpers = [], idle } of this.channels.values()) {
      clearTimeout(idle)
      for (const running of [engine, ...helpers]) running.hardTerminate()
    }
    this.channels.clear()
    this.reviewId = null
    this.reviewToken = null
  }
}
