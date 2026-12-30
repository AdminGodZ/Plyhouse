import { existsSync, statSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { EngineStartError, UciEngine } from './uci'
import { CheckerBoardEngine } from './checkerboard'
import { checkEngineFile } from './engine-file'
import { killOwnEngines } from './engine-process'
import { paced } from './paced'
import {
  REGICIDE_DEFAULT_OPTIONS,
  REGICIDE_KIND,
  RegicideEngine,
  regicideDatabaseFolder
} from './regicide'
import { annotateFinalBookMoves } from './annotate-final-book'
import { reviewCheckersMoves } from './checkers-review'
import {
  reviewEngineCount,
  reviewMoves,
  reviewStretches,
  type MoveReviewContext
} from './chess-review'
import { MateEvidenceController, confirmationSupported } from './mate-evidence-controller'
import { snapshotBackend, profileHash, type EvidenceSnapshot } from './mate-evidence-assets'
import { createMateEvidence } from './review-mate-evidence'
import { GameMemory, ReviewMemory } from './review-memory'
import { engineLimit } from './engine-limits'
import {
  REGICIDE_BUILD_COMMAND,
  bundledEnginePath,
  bundledEngines,
  checkerBoardHostPath,
  engineDisplayName,
  isBundledChessEngineId,
  isRegicide,
  nativeReviewBackend,
  regicideBinaryPath,
  regicideUnavailable,
  stockfishBinaryPath
} from './bundled-engines'
import { mainline } from '../shared/game'
import { CHECKERS_REVIEW_MODEL_VERSION, checkersAverageAccuracy } from '../shared/checkers-review'
import { ANALYSIS_MODEL_VERSION, averageAccuracy } from '../shared/analysis'
import { MAX_REVIEW_RATING, MIN_REVIEW_RATING, reviewRating } from '../shared/players'
import { assertEnginePlays, validateGame, validateSearch, safeId } from '../shared/validation'
import type { Storage } from './storage'
import type {
  EngineProfile,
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

/** The development location of Stockfish for this platform (see fetch-stockfish.ts). */
export function defaultStockfishPath(): string {
  return stockfishBinaryPath(resolve('resources/engines/stockfish'))
}

type Engine = UciEngine | RegicideEngine | CheckerBoardEngine

/** How long an engine without work waits for more, in case the next search is for it. */
const IDLE_MS = 15_000
/** An engine whose opponent is another one waits longer: that one may think for a while. */
const PARKED_MS = 60_000
/** How long a program may take to say that it is a Regicide. Any program can be chosen. */
const OWN_START_MS = 15_000

/** Tells whether an engine's file is still the same one. Bundled engines never change. */
function fileVersion({ bundled, path }: EngineProfile): string | undefined {
  if (bundled) return 'bundled'
  const file = statSync(path!, { throwIfNoEntry: false })
  return file && `${path} ${file.mtimeMs} ${file.size}`
}

interface EngineChannel {
  engine: Engine
  /** The other engines sharing a review. */
  helpers?: Engine[]
  reusableId?: string
  idle?: NodeJS.Timeout
}

export class EngineManager {
  private channels = new Map<string, EngineChannel>()
  /** The other engine of a match, waiting for its turn. */
  private parked: EngineChannel | null = null
  private reviewId: string | null = null
  private reviewToken: symbol | null = null
  private reviewAbort: AbortController | null = null
  /** The searches that wait for the user to allow their engine. */
  private asking = new Map<SearchRequest['channel'], string>()
  private confirmationJobs = new Map<string, MateEvidenceController>()
  private ownedConfirmations = new Set<MateEvidenceController>()
  /** What each engine said about itself, and the file it had then. */
  private inspected = new Map<string, { file?: string; profile: EngineProfile }>()
  private reviewMemory = new ReviewMemory()
  /** The user's own engines that failed at a second search, and start anew for each one instead. */
  private startsAnew = new Set<string>()
  /** Stockfish does not start on this computer. Until Plyhouse starts again, Lite stands in. */
  private stockfishFails = false
  constructor(
    private storage: Storage,
    private bundledPath: string,
    private evidenceOptions?: { utilityPath: string; runtime?: string },
    private regicidePath = defaultRegicidePath(),
    /** How many engines share a review. */
    private reviewEngines = reviewEngineCount,
    /** Whether a program of the user may start on this computer (see engine-approvals.ts). */
    private mayStart: (path: string) => boolean | Promise<boolean> = () => true,
    /** Hears once that Stockfish does not start. */
    private onStockfishFails: () => void = () => {}
  ) {}
  /** Runs a task of the chess engines, and once more with Lite when Stockfish does not start. */
  private async withStandIn<T>(task: () => Promise<T>): Promise<T> {
    try {
      return await task()
    } catch (error) {
      if (!(error instanceof EngineStartError) || error.engineId !== bundledEngines[0].id)
        throw error
      if (!this.stockfishFails) {
        this.stockfishFails = true
        console.error('Stockfish does not start:', error.message)
        this.onStockfishFails()
      }
      return task()
    }
  }
  /** The engine that runs for a profile. */
  private standIn(profile: EngineProfile): EngineProfile {
    const [stockfish, lite] = bundledEngines
    return this.stockfishFails && profile.id === stockfish.id
      ? this.storage.engine(lite.id)
      : profile
  }
  /**
   * Someone's own engine starts only when the user allowed it. Undefined when that is settled, which
   * it is for the bundled ones. Comes before anything else touches the file.
   */
  private approval({ bundled, path }: EngineProfile): Promise<void> | undefined {
    const answer = bundled || this.mayStart(path!)
    if (answer === true) return undefined
    return Promise.resolve(answer).then((yes) => {
      if (!yes)
        throw new Error(`${basename(path!)} may not start. To allow it, add the engine again.`)
    })
  }
  /** Waits for the user's answer, unless the search `id` is cancelled or replaced meanwhile. */
  private async approved(
    channel: SearchRequest['channel'],
    id: string,
    approval: Promise<void>
  ): Promise<void> {
    this.asking.set(channel, id)
    await approval
    if (this.asking.get(channel) !== id) throw new Error('Search cancelled')
    this.asking.delete(channel)
  }
  /** Why a bundled engine cannot run here, or undefined. */
  availability(profile: EngineProfile): string | undefined {
    if (isRegicide(profile)) return regicideUnavailable(this.regicidePath)
    return this.stockfishFails && profile.id === bundledEngines[0].id
      ? 'Doesn’t start on this computer.'
      : undefined
  }
  /**
   * The engine of a checkers profile: Regicide, or someone's own engine. That one is made for
   * CheckerBoard when it is a library, and another Regicide when it is a program.
   */
  private checkers(profile: EngineProfile): RegicideEngine | CheckerBoardEngine {
    if (profile.bundled) return this.regicide(profile, this.regicidePath)
    const path = profile.path!
    if (!checkEngineFile(path).library) return this.regicide(profile, path)
    const host = checkerBoardHostPath(this.regicidePath)
    if (!existsSync(host))
      throw new Error(
        `Plyhouse cannot run your own checkers engines here. Run "${REGICIDE_BUILD_COMMAND}" in the Plyhouse folder, then restart Plyhouse.`
      )
    return new CheckerBoardEngine(host, path)
  }
  /** A Regicide process with the profile's settings. */
  private regicide(profile: EngineProfile, path: string): RegicideEngine {
    const unavailable = this.availability(profile)
    if (unavailable) throw new Error(unavailable)
    const folder = regicideDatabaseFolder(profile.options)
    if (folder && !(existsSync(folder) && statSync(folder).isDirectory()))
      throw new Error(
        `The endgame database folder ${folder} does not exist. Choose another folder in Regicide's settings, or clear it.`
      )
    return new RegicideEngine(path, REGICIDE_KIND, !profile.bundled)
  }
  /** Ends the engines at work for a channel. */
  private end(channel: SearchRequest['channel']): void {
    const current = this.channels.get(channel)
    clearTimeout(current?.idle)
    current?.engine.dispose()
    for (const helper of current?.helpers ?? []) helper.dispose()
    this.channels.delete(channel)
  }
  cancel(channel: SearchRequest['channel']): void {
    this.asking.delete(channel)
    this.end(channel)
    if (channel === 'play') this.unpark()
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
    if (this.reviewId === id || this.asking.get('review') === id) this.cancel('review')
  }
  /** Starts an engine to ask for its name and options. */
  async inspect(profile: EngineProfile): Promise<EngineProfile> {
    await this.approval(profile)
    const file = fileVersion(profile)
    const found = await this.withStandIn(() => this.ask(this.standIn(profile)))
    this.inspected.set(profile.id, { file, profile: found })
    return found
  }
  /** What the engine said when it was last inspected. Only starts it when its file is another one. */
  async describe(profile: EngineProfile): Promise<EngineProfile> {
    await this.approval(profile)
    const known = this.inspected.get(profile.id)
    if (!known?.file || known.file !== fileVersion(profile)) return this.inspect(profile)
    return { ...known.profile, options: profile.options }
  }
  private async ask(profile: EngineProfile): Promise<EngineProfile> {
    if (profile.games?.includes('checkers')) {
      const engine = this.checkers({ ...profile, options: {} })
      try {
        const { name, options, ...found } = await (profile.bundled ||
        engine instanceof CheckerBoardEngine
          ? engine.inspect()
          : engine.inspect(OWN_START_MS).catch((error) => {
              throw new Error(
                `${basename(profile.path!)} is neither an engine for CheckerBoard nor a Regicide.`,
                { cause: error }
              )
            }))
        return {
          ...profile,
          ...found,
          name: engineDisplayName(profile, name),
          availableOptions: options.map((option) => ({ ...option }))
        }
      } finally {
        engine.dispose()
      }
    }
    if (profile.path) checkEngineFile(profile.path)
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
  /**
   * What someone's own chess engine must still be to go on with live analysis: the same file with
   * the same settings. Undefined when it has to start anew.
   */
  private sameOwnEngine(profile: EngineProfile): string | undefined {
    const file = fileVersion(profile)
    const id = file && JSON.stringify([profile.id, file, profile.options])
    return id && !this.startsAnew.has(id) ? id : undefined
  }
  /** The running engine that can take the next search of a channel. Any other one of it ends. */
  private session(
    channel: SearchRequest['channel'],
    reusableId: string | undefined
  ): EngineChannel | undefined {
    const usable = ({ reusableId, engine }: EngineChannel): boolean =>
      !!reusableId &&
      !engine.isClosed() &&
      // Only the end of its process ends a Regicide search early.
      !(engine instanceof RegicideEngine && engine.isSearching())
    const current = this.channels.get(channel)
    if (current && usable(current) && current.reusableId === reusableId) return current
    if (channel !== 'play') {
      this.end(channel)
      return undefined
    }
    // Two engines take turns in a match. Each keeps running while the other one thinks.
    const waiting = this.parked
    const found =
      waiting && usable(waiting) && waiting.reusableId === reusableId ? waiting : undefined
    if (found) this.parked = null
    if (current && usable(current)) {
      this.channels.delete(channel)
      this.unpark()
      this.park(current)
    } else this.end(channel)
    return found
  }
  private park(session: EngineChannel): void {
    clearTimeout(session.idle)
    if (!(session.engine instanceof RegicideEngine)) void session.engine.stop()
    this.parked = session
    session.idle = setTimeout(() => {
      if (this.parked === session) this.unpark()
    }, PARKED_MS)
    session.idle.unref()
  }
  private unpark(): void {
    clearTimeout(this.parked?.idle)
    this.parked?.engine.dispose()
    this.parked = null
  }
  search(value: SearchRequest, emit: (update: EngineUpdate) => void): Promise<SearchResult> {
    return this.withStandIn(() => this.searchOnce(value, emit))
  }
  private async searchOnce(
    value: SearchRequest,
    emit: (update: EngineUpdate) => void
  ): Promise<SearchResult> {
    const request = validateSearch(value)
    if (request.channel === 'review')
      throw new Error('Use the game review action for review searches.')
    const profile = this.standIn(this.storage.engine(request.engineId))
    const game = request.game ?? 'chess'
    assertEnginePlays(profile, game)
    this.asking.delete(request.channel)
    const approval = this.approval(profile)
    if (approval) await this.approved(request.channel, request.id, approval)
    // Starting an engine for each move costs more than many searches.
    // Keep at most one worker per interactive channel. Reviews continue to own a separate process.
    // Live analysis follows one game, so its engine also keeps its hash table from move to move
    // and carries on where it was instead of starting over. So does a player at full strength.
    // A weaker one must not know what a stronger search found, so your own chess engine gets a new
    // process for each of its moves. Your own checkers engine has no levels, and may need a while
    // to load its database.
    const keepsHash = request.channel === 'live' || request.elo === undefined
    const ownLive = !profile.bundled && game === 'chess' && request.channel === 'live'
    const reusableId = ownLive
      ? this.sameOwnEngine(profile)
      : keepsHash || (profile.bundled && isBundledChessEngineId(profile.id))
        ? profile.id
        : undefined
    const previous = this.session(request.channel, reusableId)
    let engine: Engine
    if (previous) {
      clearTimeout(previous.idle)
      engine = previous.engine
      // These engines serialize searches until the old one has ended.
      if (!(engine instanceof RegicideEngine)) void engine.stop()
    } else {
      engine =
        game === 'checkers'
          ? this.checkers(profile)
          : new UciEngine(profile, bundledEnginePath(this.bundledPath, profile))
    }
    const session: EngineChannel = { engine, reusableId }
    this.channels.set(request.channel, session)
    const current = (): boolean => this.channels.get(request.channel) === session
    try {
      const updates = paced((line) => {
        if (current()) emit({ id: request.id, channel: request.channel, line })
      })
      const result = await (
        engine instanceof UciEngine
          ? engine.search(request, profile, updates.next, {
              current,
              newGame: !keepsHash,
              replaceable: ownLive
            })
          : engine.search(request, profile, updates.next)
      ).finally(updates.end)
      if (!current()) throw new Error('Search cancelled')
      if (reusableId) {
        session.idle = setTimeout(() => {
          if (current()) this.end(request.channel)
        }, IDLE_MS)
        session.idle.unref()
      } else this.end(request.channel)
      return { ...result, engineName: engineDisplayName(profile, result.engineName) }
    } catch (error) {
      if (!current()) throw new Error('Search cancelled', { cause: error })
      const failed = engine.isClosed()
      this.cancel(request.channel)
      // Not every engine manages a second search. Then a new process does it, and each later one.
      if (ownLive && previous && failed) {
        this.startsAnew.add(reusableId!)
        return this.searchOnce(value, emit)
      }
      throw error
    }
  }
  review(value: ReviewRequest, emit: (progress: ReviewProgress) => void): Promise<ReviewReport> {
    return this.withStandIn(() => this.reviewOnce(value, emit))
  }
  private async reviewOnce(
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
      value.rating < MIN_REVIEW_RATING ||
      value.rating > MAX_REVIEW_RATING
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
        : this.standIn(
            this.storage.engine(
              isBundledChessEngineId(value.engineId) ? value.engineId : 'stockfish'
            )
          )
    // Several copies of the bundled engine share a review, one thread each. That beats one copy with
    // many threads, and the review is the same on every computer. More memory changes little.
    const bundled = bundledEngines.find(({ id }) => id === reviewEngine.id)
    const profile: EngineProfile = {
      ...reviewEngine,
      options: bundled
        ? { Hash: bundled.hash, Threads: 1 }
        : { Hash: reviewEngine.options.Hash ?? 64, Threads: reviewEngine.options.Threads ?? 1 }
    }
    const stretches = reviewStretches(game, nodes)
    this.cancel('review')
    const approval = this.approval(profile)
    if (approval) await this.approved('review', value.id, approval)
    const token = Symbol(value.id)
    this.reviewToken = token
    const reviewAbort = new AbortController()
    this.reviewAbort = reviewAbort
    this.reviewId = value.id
    const report: ReviewReport = {
      whiteRating: reviewRating(game, 'w', value.rating),
      blackRating: reviewRating(game, 'b', value.rating),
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
    const context: MoveReviewContext = {
      game,
      nodes,
      engineId: profile.id,
      depth: value.depth,
      ratings: { w: report.whiteRating!, b: report.blackRating! }
    }
    const enginePath = bundledEnginePath(this.bundledPath, profile)
    // An engine with several threads finds something else every time.
    const file = Number(profile.options.Threads) === 1 ? fileVersion(profile) : undefined
    const engine = new UciEngine(profile, enginePath)
    let memory: GameMemory | undefined
    /** Looks up what is known already, and starts as many other engines as the rest can use. */
    const startHelpers = (): UciEngine[] => {
      if (file)
        memory = new GameMemory(
          this.reviewMemory,
          [profile.id, file, engine.name, profile.options],
          context,
          stretches
        )
      const left = stretches.length - (memory?.known.size ?? 0)
      return Array.from(
        { length: Math.max(0, Math.min(this.reviewEngines(profile), left) - 1) },
        () => new UciEngine(profile, enginePath)
      )
    }
    const tellKnown = (): void => {
      const known = [...(memory?.known.values() ?? [])].flat().map(({ move }) => move)
      emit({ id: value.id, completed: known.length, total: nodes.length, known })
    }
    // Starting takes a moment, so all start together. Someone's own engine first has to tell
    // whether it can review at all.
    let helpers = bundled ? startHelpers() : []
    const channel: EngineChannel = { engine, helpers }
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
    const check = (): void => {
      if (this.reviewToken !== token || this.reviewId !== value.id)
        throw new Error('Review cancelled')
    }
    try {
      if (bundled) tellKnown()
      const identity = await engine.inspect().catch((error) => {
        check()
        throw error
      })
      const major = Number(identity.name.match(/^Stockfish\s+(\d+)\b/i)?.[1])
      if (!Number.isFinite(major) || major < 19)
        throw new Error('Game review requires Stockfish 19 or newer.')
      if (!profile.bundled && nativeReviewBackend(profile, identity) !== 'native-stockfish')
        throw new Error('Native review requires Stockfish 19 with MultiPV and WDL support.')
      report.engineName = engineDisplayName(profile, identity.name)
      const snapshot = await snapshotting
      check()
      if (!bundled) {
        channel.helpers = helpers = startHelpers()
        tellKnown()
      }
      report.moves = await reviewMoves(
        context,
        profile,
        [engine, ...helpers],
        stretches,
        check,
        (move, completed) => emit({ id: value.id, completed, total: nodes.length, move }),
        memory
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
    const regicide = this.storage.engine('regicide')
    // As in chess: several copies with one thread each. Only the endgame database changes a review.
    const profile: EngineProfile = {
      ...regicide,
      options: { ...regicide.options, ...REGICIDE_DEFAULT_OPTIONS }
    }
    this.cancel('review')
    const engines = Array.from(
      { length: Math.min(this.reviewEngines(profile), nodes.length + 1) },
      () => this.regicide(profile, this.regicidePath)
    )
    const [engine, ...helpers] = engines
    const token = Symbol(value.id)
    this.reviewToken = token
    this.reviewId = value.id
    this.channels.set('review', { engine, helpers })
    const check = (): void => {
      if (this.reviewToken !== token || this.reviewId !== value.id)
        throw new Error('Review cancelled')
      // The driver ends a search that overruns its deadline and closes the engine.
      if (engines.some((running) => running.isClosed()))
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
    try {
      emit({ id: value.id, completed: 0, total: nodes.length })
      report.moves = await reviewCheckersMoves(
        game,
        nodes,
        value.depth,
        profile,
        engines,
        check,
        (move, completed) => emit({ id: value.id, completed, total: nodes.length, move })
      )
      report.engineName = engineDisplayName(profile, engine.name)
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
      for (const running of engines) running.dispose()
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
    clearTimeout(this.parked?.idle)
    this.parked?.engine.hardTerminate()
    this.parked = null
    // Also those that still had time to end by themselves, or were only asked for their name.
    killOwnEngines()
    this.reviewId = null
    this.reviewToken = null
  }
}
