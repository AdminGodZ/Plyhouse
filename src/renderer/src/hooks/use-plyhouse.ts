import { sameReviewContext } from '../../../shared/mate-evidence'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  Arrow,
  PlyhouseAPI,
  EngineLine,
  EngineProfile,
  GameDocument,
  LibraryEntry,
  Mode,
  MoveReview,
  MatchPlayer,
  Preferences,
  RunningClock,
  SearchResult,
  Side
} from '../../../shared/types'
import { DEFAULT_POSITION } from 'chess.js'
import {
  createGame,
  historyOf,
  isNullMove,
  mainline,
  promoteVariation,
  removeNode
} from '../../../shared/game'
import type {
  PlyhouseController,
  MatchSettings,
  MatchState,
  PlaySettings,
  PlayState
} from '@/lib/controller-types'
import { DEFAULT_MATCH_SETUP, matchLabel, matchPlayer, playerLabel } from '@/lib/match'
import { useLiveAnalysis } from './use-live-analysis'
import { saveOrDiscard } from '@/lib/close-request'
import { drawOwnPieces } from '@/lib/own-pieces'
import { isCancelled, messageOf, uid } from '@/lib/requests'
import { registerOwnPieces } from '@/components/chess/piece-theme'
import { importProblem, problemOf, type Problem } from '@/lib/problems'
import { DEFAULT_PIECE_STYLE, isOwnPiecesId, type OwnPiecesId } from '../../../shared/appearance'
import { importGame } from '../../../shared/import-game'
import {
  rememberCountry as remembered,
  withCountry,
  withKnownCountries,
  withRating
} from '../../../shared/players'
import type { OwnPieces } from '../../../shared/own-pieces'
import { defaultPreferences, playMoveTime, playSearchDepth } from '../../../shared/validation'
import {
  GAME_KINDS,
  chosenEngine,
  enginePlays,
  engineIdFor,
  gameKind,
  rulesFor,
  takeBackTarget,
  type GameKind
} from '../../../shared/games'

// Until bootstrap returns the stored preferences, show the same defaults the
// main process would store, with no engine selected yet.
const DEFAULT_PREFERENCES: Preferences = { ...defaultPreferences, engineId: '' }

const DEFAULT_PLAY: PlayState = {
  status: 'idle',
  settings: {
    opponent: 'engine',
    humanSide: 'w',
    clocks: { w: { minutes: 10, increment: 0 }, b: { minutes: 10, increment: 0 } },
    elo: 1500,
    fromCurrent: false
  },
  whiteMs: 0,
  blackMs: 0,
  result: '',
  reason: '',
  startFen: DEFAULT_POSITION
}

const DEFAULT_MATCH: MatchState = {
  status: 'idle',
  settings: { ...DEFAULT_MATCH_SETUP, fromCurrent: false },
  startFen: DEFAULT_POSITION,
  game: 0,
  clocks: { w: 0, b: 0 },
  scoreA: 0,
  scoreB: 0,
  results: []
}

const SAVE_DELAY = 700
/** How long the last review stays while an engine has not said yet what there is to do. */
const REVIEW_START_MS = 250
const NO_REVIEWS: MoveReview[] = []
/** An engine accepts a draw offer only if its own score is at most this many centipawns. */
const DRAW_ACCEPT_CP = 30
/**
 * At a level, Stockfish stops as soon as it has its move, too early to judge a position. For a draw
 * offer it takes another look at full strength, to this depth. That takes about a tenth of a second.
 */
const DRAW_DEPTH = 12
/** Floor per match move so the slide animation stays readable at short move times. */
const MATCH_MOVE_MIN_MS = 350
const MATCH_NEXT_GAME_MS = 2500
/** An engine that says nothing for this long after a request must be thinking by then. */
const ENGINE_START_MS = 2000
/**
 * A match's eval bar follows one engine, the analysis engine, searching each position to this
 * depth and showing only the finished search. The players' own scores would make it swing at every
 * move: two engines (or one engine at two strengths) rarely agree on a position, and a capped
 * strength searches too shallow to judge. Depth 14 takes tens of milliseconds, well inside the
 * pause between match moves.
 */
const MATCH_EVAL_DEPTH = 14
/** The longest the computer thinks about a move at the levels below full strength. */
const LEVEL_MOVE_MS = 800
/**
 * How long your own chess move takes: the piece slides for 200 ms, and its sound is over by then.
 * At a level, the computer mostly knows its reply sooner, but moves only after that.
 */
const OWN_MOVE_MS = 240
const noop = (): void => undefined

/** What is wrong with an answer that gives no move, or one against the rules. */
const badMove = ({ engineName, bestMove }: SearchResult): string =>
  !bestMove || bestMove === '(none)' || bestMove === '0000'
    ? `${engineName} returned no move.`
    : `${engineName} made an illegal move: ${bestMove.slice(0, 40)}.`

function getApi(): PlyhouseAPI | undefined {
  if (typeof window === 'undefined') return undefined
  return (window as unknown as { api?: PlyhouseAPI }).api
}

function turnOf(game: GameDocument): Side {
  const node = game.nodes[game.currentId]
  return node ? rulesFor(game).turn(node.fen) : 'w'
}

/** The move to cut for a take-back: back to the player's last move (and the reply after it). */
function playTakeBackTarget(game: GameDocument, play: PlayState): string | null {
  if (play.status !== 'running') return null
  return takeBackTarget(game, play.settings.opponent === 'human' ? null : play.settings.humanSide)
}

function mergeMove(moves: MoveReview[], move: MoveReview): MoveReview[] {
  return [...moves.filter((m) => m.nodeId !== move.nodeId), move]
}

function outcomeOf(game: GameDocument): { result: string; reason: string } | null {
  return rulesFor(game).outcome(game)
}

export function usePlyhouse(): PlyhouseController {
  const [api] = useState(getApi)
  const [ready, setReady] = useState(() => !api)
  const [transitioning, setTransitioning] = useState(false)
  const transitioningRef = useRef(false)
  const [game, setGame] = useState<GameDocument>(() => createGame())
  const [library, setLibrary] = useState<LibraryEntry[]>([])
  const [engines, setEngines] = useState<EngineProfile[]>([])
  const [ownPieces, setOwnPieces] = useState<readonly OwnPieces[]>([])
  const showOwnPieces = useCallback((sets: readonly OwnPieces[]) => {
    registerOwnPieces(sets)
    setOwnPieces(sets)
  }, [])
  const [engineRevision, setEngineRevision] = useState(0)
  const [savedPreferences, setPrefsState] = useState<Preferences>(DEFAULT_PREFERENCES)
  const [mode, setModeState] = useState<Mode>('analyze')
  const [page, setPage] = useState<'home' | 'workspace'>('home')
  const [problem, setProblem] = useState<Problem | null>(null)
  const [saveStatus, setSaveStatus] = useState<'saving' | 'saved' | 'error'>('saved')
  const [liveEnabled, setLiveEnabled] = useState(true)
  const [away, setAway] = useState(false)
  const [reviewRunning, setReviewRunning] = useState(false)
  const [reviewCompleted, setReviewCompleted] = useState(0)
  const [reviewTotal, setReviewTotal] = useState(0)
  const [partialMoves, setPartialMoves] = useState<MoveReview[]>([])
  const [play, setPlay] = useState<PlayState>(DEFAULT_PLAY)
  const [match, setMatchState] = useState<MatchState>(DEFAULT_MATCH)
  const [matchEval, setMatchEval] = useState<EngineLine | undefined>(undefined)

  const gameRef = useRef(game)
  const prefsRef = useRef(savedPreferences)
  const playRef = useRef(play)
  const playIdRef = useRef<string | null>(null)
  const lastPlayLineRef = useRef<EngineLine | undefined>(undefined)
  const matchRef = useRef(match)
  const matchIdRef = useRef<string | null>(null)
  const reviewIdRef = useRef<string | null>(null)
  const reviewStartingRef = useRef(false)
  const reviewSilentRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const dirtyRef = useRef(false)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveChainRef = useRef<Promise<void>>(Promise.resolve())
  const lastTickRef = useRef(0)
  /**
   * The computer's engine has not said anything yet. It may still wait for the user's yes, so its
   * clock shows the time but doesn't end the game.
   */
  const silentRef = useRef(false)
  /** The computer's reply waits for your piece to arrive. Nobody's clock runs meanwhile. */
  const waitingRef = useRef(false)
  const saveFailureRef = useRef<unknown>(null)
  const pendingSavesRef = useRef(0)

  // Lite stands in for a Stockfish that doesn't start, and the choice itself stays as it is.
  const standIn =
    savedPreferences.engineId === 'stockfish' &&
    engines.some((engine) => engine.id === 'stockfish' && engine.unavailable)
  const preferences = useMemo(
    () => (standIn ? { ...savedPreferences, engineId: 'stockfish-lite' } : savedPreferences),
    [savedPreferences, standIn]
  )

  const setMatch = useCallback((next: MatchState) => {
    matchRef.current = next
    setMatchState(next)
  }, [])

  /** Takes back the message about something that works again. */
  const solved = useCallback(
    (what: Problem['until']) => setProblem((last) => (last?.until === what ? null : last)),
    []
  )

  const confirmDiscard = useCallback(
    (action: 'Close' | 'Leave', e: unknown) =>
      window.confirm(
        `Plyhouse could not save "${gameRef.current.title}": ${messageOf(e)}\n\n${action} anyway and lose the unsaved changes?`
      ),
    []
  )

  const persist = useCallback(
    function save(): Promise<void> {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
      if (!api) return Promise.resolve()
      if (!dirtyRef.current)
        return saveChainRef.current.then(() => {
          if (saveFailureRef.current) throw saveFailureRef.current
        })
      dirtyRef.current = false
      const snapshot = gameRef.current
      setSaveStatus('saving')
      pendingSavesRef.current++
      const task = saveChainRef.current
        .then(() => api.saveGame(snapshot))
        .finally(() => pendingSavesRef.current--)
        .then((entry) => {
          saveFailureRef.current = null
          solved('saved')
          setLibrary((prev) => [entry, ...prev.filter((e) => e.id !== entry.id)])
          if (!dirtyRef.current) setSaveStatus('saved')
        })
        .catch((e: unknown) => {
          saveFailureRef.current = e
          if (gameRef.current.id === snapshot.id) dirtyRef.current = true
          setSaveStatus('error')
          setProblem(
            problemOf('Your study isn’t saved', e, {
              until: 'saved',
              action: { name: 'Try again', run: () => void save().catch(noop) }
            })
          )
          throw e
        })
      saveChainRef.current = task.catch(noop)
      return task
    },
    [api, solved]
  )

  useEffect(
    () =>
      api?.onCloseRequested?.(() =>
        saveOrDiscard(persist, (e) => confirmDiscard('Close', e)).then(noop)
      ),
    [api, persist, confirmDiscard]
  )
  useEffect(() => {
    if (!api?.checkpointGame) return
    const checkpoint = (): void => {
      // Only changes that may not have reached disk need a checkpoint. Checkpointing a
      // saved or deliberately unsaved study (the blank start-up board, or the board left
      // after deleting the open study) put it into the library on the next launch.
      if (dirtyRef.current || pendingSavesRef.current > 0) api.checkpointGame?.(gameRef.current)
    }
    window.addEventListener('beforeunload', checkpoint)
    return () => window.removeEventListener('beforeunload', checkpoint)
  }, [api])

  const commit = useCallback(
    (next: GameDocument, save = true, touch = save) => {
      if (reviewIdRef.current && !sameReviewContext(gameRef.current, next)) {
        const oldReview = reviewIdRef.current
        reviewIdRef.current = null
        api?.cancelReview(oldReview).catch(noop)
        setReviewRunning(false)
        setPartialMoves([])
      }
      const doc = touch ? { ...next, updatedAt: new Date().toISOString() } : next
      gameRef.current = doc
      setGame(doc)
      if (!save || !api) return
      dirtyRef.current = true
      setSaveStatus('saving')
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      saveTimerRef.current = setTimeout(() => void persist().catch(noop), SAVE_DELAY)
    },
    [api, persist]
  )

  useEffect(() => {
    let cancelled = false
    if (!api) return
    api.bootstrap().then(
      (data) => {
        if (cancelled) return
        const chessEngines = data.engines.filter((e) => enginePlays(e, 'chess'))
        const engineId = chessEngines.some((e) => e.id === data.preferences.engineId)
          ? data.preferences.engineId
          : (chessEngines[0]?.id ?? '')
        const prefs = { ...DEFAULT_PREFERENCES, ...data.preferences, engineId }
        const sets = data.ownPieces ?? []
        if (isOwnPiecesId(prefs.pieceStyle) && !sets.some(({ id }) => id === prefs.pieceStyle))
          prefs.pieceStyle = DEFAULT_PIECE_STYLE
        showOwnPieces(sets)
        prefsRef.current = prefs
        setPrefsState(prefs)
        setEngines(data.engines)
        setLibrary(data.games)
        if (data.current && !dirtyRef.current) commit(data.current, false)
        setReady(true)
      },
      (e: unknown) => {
        if (cancelled) return
        setProblem(problemOf('Your studies can’t be loaded', e))
        setReady(true)
      }
    )
    return () => {
      cancelled = true
    }
  }, [api, commit, showOwnPieces])

  // Only once Home is there, so that it doesn't wait for the studies that have to be read again.
  useEffect(() => {
    if (ready) void api?.checkLibrary?.().then((games) => games && setLibrary(games), noop)
  }, [api, ready])

  useEffect(() => api?.onAway?.(setAway), [api])

  useEffect(
    () =>
      api?.onStockfishFails?.((engines) => {
        setEngines(engines)
        setProblem({
          title: 'Stockfish 19 doesn’t start',
          text: 'The weaker Stockfish 19 Lite takes its place. An antivirus program may be blocking the full one.'
        })
      }),
    [api]
  )

  useEffect(() => {
    if (!api) return
    return api.onReviewProgress((progress) => {
      if (progress.id !== reviewIdRef.current) return
      setReviewCompleted(progress.completed)
      setReviewTotal(progress.total)
      const { known, move } = progress
      if (known) {
        clearTimeout(reviewSilentRef.current)
        setPartialMoves(known)
      }
      if (move) setPartialMoves((m) => mergeMove(m, move))
      if (progress.completed < progress.total) setReviewRunning(true)
    })
  }, [api])

  useEffect(
    () => () => {
      void persist().catch(noop)
      if (reviewIdRef.current) api?.cancelReview(reviewIdRef.current).catch(noop)
      if (playIdRef.current || matchIdRef.current) api?.cancelSearch('play').catch(noop)
    },
    [api, persist]
  )

  const cancelPendingReview = useCallback(() => {
    const id = reviewIdRef.current
    if (!id) return
    reviewIdRef.current = null
    api?.cancelReview(id).catch(noop)
    setReviewRunning(false)
    setPartialMoves([])
  }, [api])

  const cancelPlaySearch = useCallback(() => {
    if (!playIdRef.current) return
    playIdRef.current = null
    api?.cancelSearch('play').catch(noop)
  }, [api])

  const cancelMatchSearch = useCallback(() => {
    if (!matchIdRef.current) return
    matchIdRef.current = null
    api?.cancelSearch('play').catch(noop)
  }, [api])

  /** Leave the scoreboard behind when leaving match mode or switching studies. */
  const resetMatch = useCallback(() => {
    cancelMatchSearch()
    const m = matchRef.current
    if (m.status === 'idle') return
    setMatch({ ...m, status: 'idle' })
  }, [cancelMatchSearch, setMatch])

  const resetPlay = useCallback(() => {
    cancelPlaySearch()
    if (playRef.current.status === 'idle') return
    const next: PlayState = { ...playRef.current, status: 'idle' }
    playRef.current = next
    setPlay(next)
  }, [cancelPlaySearch])

  const setPlayClock = useCallback((side: Side, left: number): void => {
    const current = playRef.current
    const key = side === 'w' ? 'whiteMs' : 'blackMs'
    const next = { ...current, [key]: left }
    // Keep the exact elapsed time for moves, pauses and flag falls. Publish only
    // a change the whole-second clocks actually display.
    playRef.current = next
    if (Math.ceil(current[key] / 1000) !== Math.ceil(left / 1000)) setPlay(next)
  }, [])

  const tick = useCallback((): void => {
    const now = Date.now()
    const delta = waitingRef.current ? 0 : Math.max(0, now - lastTickRef.current)
    lastTickRef.current = now
    const current = playRef.current
    const turn = turnOf(gameRef.current)
    if (current.status !== 'running' || !current.settings.clocks[turn].minutes) return
    const left = current[turn === 'w' ? 'whiteMs' : 'blackMs'] - delta
    setPlayClock(turn, Math.max(silentRef.current ? 1 : 0, left))
  }, [setPlayClock])

  const finishPlay = useCallback(
    (result: string, reason: string) => {
      const p = playRef.current
      if (p.status !== 'running' && p.status !== 'paused') return
      cancelPlaySearch()
      playRef.current = { ...p, status: 'ended', result, reason }
      setPlay(playRef.current)
      const g = gameRef.current
      commit({ ...g, headers: { ...g.headers, Result: result, Termination: reason } })
      void persist().catch(noop)
    },
    [cancelPlaySearch, commit, persist]
  )

  const applyMove = useCallback(
    (move: string): boolean => {
      const g = gameRef.current
      let next: GameDocument
      try {
        next = rulesFor(g).play(g, move)
      } catch {
        return false
      }
      if (!next || next === g || next.currentId === g.currentId) return false
      // commit checks the full review context when a review is actually running.
      commit(next)
      return true
    },
    [commit]
  )

  const playMove = useCallback(
    (move: string): boolean => {
      const turn = turnOf(gameRef.current)
      const { minutes, increment } = playRef.current.settings.clocks[turn]
      const timed = minutes > 0
      if (timed) tick()
      const key = turn === 'w' ? 'whiteMs' : 'blackMs'
      if (timed && playRef.current[key] <= 0) {
        finishPlay(
          rulesFor(gameRef.current).result(key === 'whiteMs' ? 'b' : 'w'),
          key === 'whiteMs' ? 'Black wins on time' : 'White wins on time'
        )
        return false
      }
      if (!applyMove(move)) return false
      if (timed && increment > 0) {
        const next = { ...playRef.current, [key]: playRef.current[key] + increment * 1000 }
        playRef.current = next
        setPlay(next)
      }
      return true
    },
    [applyMove, tick, finishPlay]
  )

  const fen = game.nodes[game.currentId]?.fen ?? ''
  const playStatus = play.status
  const { opponent, humanSide, clocks, elo } = play.settings

  const analysisEngineId = engineIdFor(gameKind(game), preferences)
  const analysisAvailable = engines.some(
    (engine) => engine.id === analysisEngineId && !engine.unavailable
  )
  const matchEvaluating =
    mode === 'match' &&
    (match.status === 'running' || match.status === 'paused') &&
    analysisAvailable
  const matchEvaluatingRef = useRef(matchEvaluating)
  useEffect(() => {
    matchEvaluatingRef.current = matchEvaluating
  }, [matchEvaluating])

  // Analysis mode's live lines, and in a match the search behind the eval bar (same channel: the
  // two modes never run together). Unlimited analysis would go on forever, so it rests while
  // nobody can see the window.
  const analyzing =
    mode === 'analyze' && liveEnabled && analysisAvailable && !(away && preferences.depth === 0)
  const liveActive = page === 'workspace' && (analyzing || matchEvaluating)
  // Primitive keys keep comment edits independent of searches. Clocks and live lines do
  // not need to walk the tree on each render.
  const [initialFen, historyMoves] = useMemo(() => {
    if (!liveActive) return ['', '']
    const { initialFen, moves } = historyOf(game)
    return [initialFen, moves.join(' ')]
  }, [game, liveActive])
  const reviewed = useMemo(
    () => game.review?.moves.find((move) => move.nodeId === game.currentId)?.after,
    [game.review, game.currentId]
  )
  const onAnalysisEnd = useCallback(
    (e?: unknown) => {
      if (e === undefined) return solved('analyzing')
      setProblem(
        problemOf('The analysis stopped', e, {
          until: 'analyzing',
          action: { name: 'Try again', run: () => setEngineRevision((revision) => revision + 1) }
        })
      )
    },
    [solved]
  )
  const live = useLiveAnalysis({
    api,
    active: liveActive,
    game: gameKind(game),
    engineId: analysisEngineId,
    revision: engineRevision,
    initialFen,
    moves: historyMoves,
    fen,
    turn: turnOf(game),
    over: liveActive && outcomeOf(game) !== null,
    reviewed,
    depth: matchEvaluating ? MATCH_EVAL_DEPTH : preferences.depth,
    multiPV: matchEvaluating ? 1 : preferences.multiPV,
    // A match's bar waits for each finished search (see MATCH_EVAL_DEPTH).
    finishedOnly: matchEvaluating,
    onEnd: onAnalysisEnd
  })

  useEffect(() => {
    if (playStatus !== 'running' || !(clocks.w.minutes || clocks.b.minutes)) return
    lastTickRef.current = Date.now()
    const timer = setInterval(tick, 100)
    return () => clearInterval(timer)
  }, [playStatus, clocks, tick])

  useEffect(() => {
    if (playStatus !== 'running') return
    if (clocks.w.minutes && play.whiteMs <= 0)
      finishPlay(rulesFor(gameRef.current).result('b'), 'Black wins on time')
    else if (clocks.b.minutes && play.blackMs <= 0)
      finishPlay(rulesFor(gameRef.current).result('w'), 'White wins on time')
  }, [playStatus, clocks, play.whiteMs, play.blackMs, finishPlay])

  useEffect(() => {
    if (playStatus !== 'running') return
    const outcome = outcomeOf(game)
    if (outcome) finishPlay(outcome.result, outcome.reason)
  }, [game, playStatus, finishPlay])

  const currentId = game.currentId
  useEffect(() => {
    if (!api || playStatus !== 'running' || opponent !== 'engine') return
    const g = gameRef.current
    const kind = gameKind(g)
    const engineId = engineIdFor(kind, prefsRef.current)
    if (!engineId || g.currentId !== currentId || turnOf(g) === humanSide) return
    if (outcomeOf(g)) return
    const id = uid()
    const engineSide = humanSide === 'w' ? 'b' : 'w'
    const timed = clocks[engineSide].minutes > 0
    const before = playRef.current[engineSide === 'w' ? 'whiteMs' : 'blackMs']
    const arrives = performance.now() + (kind === 'chess' && elo !== null ? OWN_MOVE_MS : 0)
    let timer: ReturnType<typeof setTimeout> | undefined
    /** The engine is there. Only the time that it really thought counts. */
    const heard = (thoughtMs: number): void => {
      if (!silentRef.current) return
      silentRef.current = false
      lastTickRef.current = Date.now()
      setPlayClock(engineSide, Math.max(0, before - thoughtMs))
    }
    silentRef.current = timed
    const off = timed
      ? api.onEngineUpdate((update) => {
          if (update.id === id) heard(0)
        })
      : noop
    playIdRef.current = id
    api
      .search({
        id,
        engineId,
        channel: 'play',
        game: kind,
        fen,
        depth: playSearchDepth(prefsRef.current.depth),
        multiPV: 1,
        moveTime: playMoveTime(
          elo === null ? prefsRef.current.thinkSeconds * 1000 : LEVEL_MOVE_MS,
          timed ? before : null,
          clocks[engineSide].increment
        ),
        history: historyOf(g),
        ...(elo === null ? {} : { elo })
      })
      .then(
        (result) => {
          if (playIdRef.current !== id) return
          playIdRef.current = null
          if (gameRef.current.currentId !== currentId || playRef.current.status !== 'running')
            return
          heard(result.elapsedMs ?? 0)
          const reply = (): void => {
            if (gameRef.current.currentId !== currentId || playRef.current.status !== 'running')
              return
            lastPlayLineRef.current = result.lines[0]
            // Its time can also be up.
            const played = playMove(result.bestMove)
            waitingRef.current = false
            if (played || playRef.current.status !== 'running') return
            setProblem({ title: 'The game was stopped', text: badMove(result) })
            resetPlay()
          }
          const wait = arrives - performance.now()
          if (wait <= 0) return reply()
          // What it thought since it was heard still counts.
          tick()
          waitingRef.current = true
          timer = setTimeout(reply, wait)
        },
        (e: unknown) => {
          if (playIdRef.current !== id) return
          playIdRef.current = null
          if (isCancelled(e)) return
          heard(0)
          setProblem(problemOf('Your game is paused', e, { until: 'playing' }))
          // It can go on once the engine works again.
          playRef.current = { ...playRef.current, status: 'paused' }
          setPlay(playRef.current)
        }
      )
    return () => {
      off()
      clearTimeout(timer)
      silentRef.current = false
      waitingRef.current = false
      if (playIdRef.current === id) cancelPlaySearch()
    }
  }, [
    api,
    playStatus,
    opponent,
    humanSide,
    elo,
    clocks,
    fen,
    currentId,
    playMove,
    tick,
    setPlayClock,
    cancelPlaySearch,
    resetPlay,
    engineRevision
  ])

  const beginMatchGame = useCallback(
    (m: MatchState, index: number) => {
      const next: MatchState = { ...m, status: 'running', game: index }
      const start = (side: Side): number => (matchPlayer(next, side).clock?.minutes ?? 0) * 60_000
      next.clocks = { w: start('w'), b: start('b') }
      const white = matchLabel(engines, m.settings, matchPlayer(next, 'w'))
      const black = matchLabel(engines, m.settings, matchPlayer(next, 'b'))
      const base = rulesFor(m.kind ?? 'chess').createGame(m.startFen, `${white} vs ${black}`)
      commit({
        ...base,
        headers: {
          ...base.headers,
          Event: 'Plyhouse engine match',
          Round: String(index + 1),
          Date: new Date().toISOString().slice(0, 10).replace(/-/g, '.'),
          White: white,
          Black: black,
          Result: '*'
        }
      })
      void persist().catch(noop)
      setMatchEval(undefined)
      setMatch(next)
    },
    [engines, commit, persist, setMatch]
  )

  const finishMatchGame = useCallback(
    (result: string, reason: string) => {
      const m = matchRef.current
      if (m.status !== 'running' && m.status !== 'paused') return
      cancelMatchSearch()
      const aIsWhite = matchPlayer(m, 'w') === m.settings.a
      const whitePoints = rulesFor(m.kind ?? 'chess').whiteScore(result) ?? 0.5
      const aPoints = aIsWhite ? whitePoints : 1 - whitePoints
      const last = m.game + 1 >= m.settings.games
      setMatch({
        ...m,
        status: last ? 'ended' : 'between',
        scoreA: m.scoreA + aPoints,
        scoreB: m.scoreB + 1 - aPoints,
        results: [...m.results, result]
      })
      const g = gameRef.current
      commit({ ...g, headers: { ...g.headers, Result: result, Termination: reason } })
      void persist().catch(noop)
    },
    [cancelMatchSearch, commit, persist, setMatch]
  )

  // A study played to the end in Analyze records how it ended, as a game against an engine does.
  // Only on the main line, and never over a result already there (a resignation, an import).
  useEffect(() => {
    if (mode !== 'analyze') return
    const g = gameRef.current
    if ((g.headers.Result ?? '*') !== '*') return
    const last = mainline(g).at(-1)
    if (!last || g.currentId !== last.id) return
    const outcome = rulesFor(g).outcome(g, last.id)
    if (outcome)
      commit({
        ...g,
        headers: { ...g.headers, Result: outcome.result, Termination: outcome.reason }
      })
  }, [game, mode, commit])

  const matchStatus = match.status
  const matchGame = match.game
  useEffect(() => {
    if (matchStatus !== 'running') return
    const outcome = outcomeOf(game)
    if (outcome) finishMatchGame(outcome.result, outcome.reason)
  }, [game, matchStatus, finishMatchGame])

  useEffect(() => {
    if (matchStatus !== 'between') return
    const timer = setTimeout(
      () => beginMatchGame(matchRef.current, matchRef.current.game + 1),
      MATCH_NEXT_GAME_MS
    )
    return () => clearTimeout(timer)
  }, [matchStatus, beginMatchGame])

  useEffect(() => {
    if (!api || matchStatus !== 'running') return
    const m = matchRef.current
    const g = gameRef.current
    if (g.currentId !== currentId || outcomeOf(g)) return
    const side = turnOf(g)
    const player = matchPlayer(m, side)
    const id = uid()
    const started = Date.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    matchIdRef.current = id

    // The clock of the player to move, if it has one.
    const { clock } = player
    const before = m.clocks[side]
    const setClock = (left: number): void => {
      const last = matchRef.current
      const next = { ...last, clocks: { ...last.clocks, [side]: left } }
      // The clock shows whole seconds.
      if (Math.ceil(left / 1000) === Math.ceil(last.clocks[side] / 1000)) matchRef.current = next
      else setMatch(next)
    }
    /** False when the time is up, which ends the game. */
    const spend = (ms: number): boolean => {
      setClock(Math.max(0, before - ms))
      if (ms < before) return true
      finishMatchGame(
        rulesFor(g).result(side === 'w' ? 'b' : 'w'),
        side === 'w' ? 'Black wins on time' : 'White wins on time'
      )
      return false
    }
    // Starting an engine is not its thinking time, so the clock runs from its first words.
    let thinkingSince: number | undefined
    const off = clock
      ? api.onEngineUpdate((update) => {
          if (update.id === id) thinkingSince ??= Date.now()
        })
      : noop
    const ticking = clock
      ? setInterval(() => {
          if (thinkingSince !== undefined) spend(Date.now() - thinkingSince)
          else {
            // It may still wait for the user's yes. Its answer tells how long it really thought.
            const silent = Date.now() - started - ENGINE_START_MS
            if (silent > 0) setClock(Math.max(0, before - silent))
          }
        }, 100)
      : undefined
    const stopClock = (): void => {
      off()
      clearInterval(ticking)
    }
    const running = ({ clock }: MatchPlayer, left: number): RunningClock | undefined =>
      clock && { left, increment: clock.increment * 1000 }
    const own = running(player, before)
    const opponent: Side = side === 'w' ? 'b' : 'w'
    api
      .search({
        id,
        engineId: player.engineId,
        channel: 'play',
        game: gameKind(g),
        fen,
        depth: 30,
        multiPV: 1,
        // An opponent without a clock counts as one with the same time.
        ...(own
          ? {
              clock: {
                [side]: own,
                [opponent]: running(matchPlayer(m, opponent), m.clocks[opponent]) ?? own
              } as Record<Side, RunningClock>
            }
          : { moveTime: player.moveTime }),
        history: historyOf(g),
        ...(player.elo === null ? {} : { elo: player.elo })
      })
      .then(
        (result) => {
          if (matchIdRef.current !== id) return
          matchIdRef.current = null
          stopClock()
          if (gameRef.current.currentId !== currentId || matchRef.current.status !== 'running')
            return
          if (clock && !spend(result.elapsedMs ?? Date.now() - started)) return
          // Without an analysis engine the bar shows the score of the engine that just moved.
          if (result.lines[0] && !matchEvaluatingRef.current) setMatchEval(result.lines[0])
          timer = setTimeout(
            () => {
              if (gameRef.current.currentId !== currentId) return
              if (matchRef.current.status !== 'running') return
              if (clock) setClock(matchRef.current.clocks[side] + clock.increment * 1000)
              if (applyMove(result.bestMove)) return
              setProblem({ title: 'The match was stopped', text: badMove(result) })
              resetMatch()
            },
            Math.max(0, MATCH_MOVE_MIN_MS - (Date.now() - started))
          )
        },
        (e: unknown) => {
          if (matchIdRef.current !== id) return
          matchIdRef.current = null
          stopClock()
          if (isCancelled(e)) return
          // An engine that fails after its time is up has lost this game, not the whole match.
          if (clock && !spend(Date.now() - started)) return
          setProblem(problemOf('The match was stopped', e))
          resetMatch()
        }
      )
    return () => {
      stopClock()
      clearTimeout(timer)
      if (matchIdRef.current === id) cancelMatchSearch()
    }
  }, [
    api,
    matchStatus,
    matchGame,
    fen,
    currentId,
    applyMove,
    cancelMatchSearch,
    finishMatchGame,
    setMatch,
    resetMatch,
    engineRevision
  ])

  const setPreferences = useCallback(
    (patch: Partial<Preferences>) => {
      const next = { ...prefsRef.current, ...patch }
      prefsRef.current = next
      setPrefsState(next)
      api
        ?.savePreferences(next)
        .catch((e: unknown) => setProblem(problemOf('Your settings aren’t saved', e)))
    },
    [api]
  )

  const setMode = useCallback(
    (next: Mode) => {
      if (
        next !== 'play' &&
        (playRef.current.status === 'running' || playRef.current.status === 'paused')
      )
        resetPlay()
      if (next !== 'match') resetMatch()
      setModeState(next)
    },
    [resetPlay, resetMatch]
  )

  const loadTokenRef = useRef(0)

  const replaceGame = useCallback(
    (doc: GameDocument, save: boolean) => {
      cancelPendingReview()
      resetPlay()
      resetMatch()
      setModeState('analyze')
      commit(doc, save)
      if (save) void persist().catch(noop)
    },
    [cancelPendingReview, resetPlay, resetMatch, commit, persist]
  )

  const transition = useCallback(
    async (action: (token: number) => Promise<void>) => {
      const token = ++loadTokenRef.current
      transitioningRef.current = true
      setTransitioning(true)
      resetPlay()
      resetMatch()
      let discarded = false
      try {
        discarded = await saveOrDiscard(persist, (e) => confirmDiscard('Leave', e))
        if (token !== loadTokenRef.current) return
        if (discarded) {
          dirtyRef.current = false
          saveFailureRef.current = null
          setSaveStatus('saved')
        }
        // Whatever it was about, that is over now.
        setProblem(null)
        await action(token)
      } catch (e) {
        if (token !== loadTokenRef.current) return
        // Still there, because the other study didn't open.
        if (discarded) dirtyRef.current = true
        setProblem(problemOf('This study can’t be opened', e))
      } finally {
        if (token === loadTokenRef.current) {
          transitioningRef.current = false
          setTransitioning(false)
        }
      }
    },
    [persist, resetPlay, resetMatch, confirmDiscard]
  )

  const newStudy = useCallback(
    async (startFen?: string, kind?: GameKind, title?: string) => {
      const rules = rulesFor(kind ?? gameKind(gameRef.current))
      let opened: string | null = null
      await transition(async () => {
        const study = rules.createGame(startFen, title)
        replaceGame(study, true)
        setPage('workspace')
        opened = study.id
      })
      return opened
    },
    [transition, replaceGame]
  )

  const setStartPosition = useCallback(
    (startFen: string) => {
      const g = gameRef.current
      const root = g.nodes[g.rootId]
      if (root.children.length) return
      const fen = rulesFor(g).setupPosition(startFen)
      commit({ ...g, nodes: { [root.id]: { ...root, fen } } })
    },
    [commit]
  )

  const openWorkspace = useCallback(
    async (next: Mode, kind = gameKind(gameRef.current), startFen?: string) => {
      if (startFen !== undefined || kind !== gameKind(gameRef.current)) {
        // A match setup preview is not a study. Save only once there's a game.
        await transition(async () => {
          replaceGame(rulesFor(kind).createGame(startFen), false)
          setMode(next)
          setPage('workspace')
        })
        return
      }
      setMode(next)
      setPage('workspace')
    },
    [transition, replaceGame, setMode]
  )

  const loadStudy = useCallback(
    async (id: string) => {
      if (!api) return
      if (id === gameRef.current.id) {
        setPage('workspace')
        return
      }
      await transition(async (token) => {
        const doc = await api.loadGame(id)
        if (token === loadTokenRef.current) {
          replaceGame(doc, false)
          setPage('workspace')
        }
      })
    },
    [api, transition, replaceGame]
  )

  const readStudy = useCallback(
    (id: string) =>
      api ? api.loadGame(id) : Promise.reject(new Error('Studies need the desktop app.')),
    [api]
  )

  const deleteStudy = useCallback(
    async (id: string) => {
      if (!api) return
      const isCurrent = id === gameRef.current.id
      try {
        if (isCurrent) {
          if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
          dirtyRef.current = false
          await saveChainRef.current
        }
        await api.deleteGame(id)
        setLibrary((prev) => prev.filter((e) => e.id !== id))
        if (isCurrent) {
          loadTokenRef.current++
          replaceGame(rulesFor(gameRef.current).createGame(), false)
          setSaveStatus('saved')
        }
      } catch (e) {
        setProblem(problemOf('This study can’t be deleted', e))
      }
    },
    [api, replaceGame]
  )

  const renameStudy = useCallback(
    (title: string) => {
      const g = gameRef.current
      if (title.trim()) commit({ ...g, title: title.trim() })
    },
    [commit]
  )

  const setPlayerRating = useCallback(
    (side: Side, rating: number | undefined) => commit(withRating(gameRef.current, side, rating)),
    [commit]
  )

  const rememberCountry = useCallback(
    (name: string | undefined, country: string | undefined) =>
      setPreferences({ countries: remembered(prefsRef.current.countries, name, country) }),
    [setPreferences]
  )

  const setPlayerCountry = useCallback(
    (side: Side, country: string | undefined) => {
      const g = gameRef.current
      commit(withCountry(g, side, country))
      rememberCountry(g.headers[side === 'w' ? 'White' : 'Black'], country)
    },
    [commit, rememberCountry]
  )

  const openImported = useCallback(
    async (game: GameDocument) => {
      await transition(async () => {
        replaceGame(game, true)
        setPage('workspace')
      })
      return gameRef.current.id === game.id
    },
    [transition, replaceGame]
  )

  const importText = useCallback(
    async (text: string, onProblem: (problem: Problem) => void = setProblem) => {
      // Parse once, before leaving the current game. Keep the dialog open on failure.
      let imported: GameDocument
      try {
        imported = withKnownCountries(importGame(text), prefsRef.current.countries)
      } catch (e) {
        onProblem(importProblem(e))
        return false
      }
      return openImported(imported)
    },
    [openImported]
  )

  const chooseFile = useCallback(async () => {
    if (!api) throw new Error('Files need the desktop app. Paste the game or position instead.')
    const file = await api.importFile()
    return file instanceof Uint8Array ? new Blob([file]) : file
  }, [api])

  const exportFile = useCallback(async () => {
    // A file is a way out for a study that can't be saved. The message about that stays.
    await persist().catch(noop)
    const g = gameRef.current
    const rules = rulesFor(g)
    try {
      const text = rules.exportText(g)
      if (api) {
        await api.exportFile(text, g.title, rules.fileFormat)
        return
      }
      const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `${g.title || 'study'}.${rules.fileExtensions[0]}`
      link.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      setProblem(problemOf('The file wasn’t written', e))
    }
  }, [api, persist])

  const updateNode = useCallback(
    (patch: Partial<{ comment: string; arrows: Arrow[] }>) => {
      const g = gameRef.current
      const node = g.nodes[g.currentId]
      if (!node) return
      commit({ ...g, nodes: { ...g.nodes, [node.id]: { ...node, ...patch } } })
    },
    [commit]
  )
  const updateComment = useCallback((comment: string) => updateNode({ comment }), [updateNode])
  const updateArrows = useCallback((arrows: Arrow[]) => updateNode({ arrows }), [updateNode])

  /**
   * A move made on the board, by the id its game stores (UCI in chess, Regicide's text in
   * checkers): played on the clock in a game, added to the study otherwise.
   */
  const playMoveById = useCallback(
    (id: string) => {
      if (transitioningRef.current) return
      if (mode === 'match' && matchRef.current.status !== 'idle') return
      const p = playRef.current
      if (p.status === 'paused' || (p.status === 'ended' && mode === 'play')) return
      if (p.status === 'running') {
        if (p.settings.opponent === 'engine' && turnOf(gameRef.current) !== p.settings.humanSide)
          return
        playMove(id)
        return
      }
      applyMove(id)
    },
    [mode, applyMove, playMove]
  )

  const makeMove = useCallback(
    (from: string, to: string, promotion?: string) => playMoveById(from + to + (promotion ?? '')),
    [playMoveById]
  )

  const navigate = useCallback(
    (target: string) => {
      if (transitioningRef.current) return
      const status = playRef.current.status
      if (status === 'running' || status === 'paused') return
      const m = matchRef.current.status
      if (m === 'running' || m === 'paused' || m === 'between') return
      const g = gameRef.current
      const node = g.nodes[g.currentId]
      let id: string | undefined
      if (target === 'first') id = g.rootId
      else if (target === 'previous') id = node?.parentId ?? undefined
      else if (target === 'next') id = node?.children[0]
      else if (target === 'last') {
        let cursor = g.currentId
        for (let child = g.nodes[cursor]?.children[0]; child; child = g.nodes[cursor]?.children[0])
          cursor = child
        id = cursor
      } else id = g.nodes[target] ? target : undefined
      if (id && id !== g.currentId) commit({ ...g, currentId: id }, true, false)
    },
    [commit]
  )

  const promoteBranch = useCallback(() => {
    const g = gameRef.current
    const next = promoteVariation(g, g.currentId)
    if (next === g) return
    cancelPendingReview()
    commit(next)
  }, [cancelPendingReview, commit])

  const flip = useCallback(
    () => setPreferences({ orientation: prefsRef.current.orientation === 'w' ? 'b' : 'w' }),
    [setPreferences]
  )

  const runReview = useCallback(async () => {
    const prefs = prefsRef.current
    // Chess reviews with Stockfish (main picks it); checkers with the study's checkers engine.
    const engineId = engineIdFor(gameKind(gameRef.current), prefs)
    if (!api || !engineId) {
      setProblem({
        title: 'This game can’t be reviewed',
        text: api ? 'Choose an engine first.' : 'Reviews need the desktop app.'
      })
      return
    }
    if (mainline(gameRef.current).some(({ uci }) => isNullMove(uci))) {
      setProblem({
        title: 'This game can’t be reviewed',
        text: 'A side passes in its main line (“--”), and engines can’t do that.'
      })
      return
    }
    // A second click while the study is still saving would start a duplicate review.
    if (reviewStartingRef.current) return
    reviewStartingRef.current = true
    cancelPendingReview()
    try {
      await persist()
    } catch {
      return
    } finally {
      reviewStartingRef.current = false
    }
    const g = gameRef.current
    const total = mainline(g).length
    if (total === 0) {
      setProblem({ title: 'There is nothing to review yet', text: 'Add moves first.' })
      return
    }
    const id = uid()
    reviewIdRef.current = id
    // The last review stays until there are moves to grade. When Plyhouse still knows all of them,
    // the next one is there in a moment, and showing its progress would only flicker.
    if (!g.review) setReviewRunning(true)
    else
      reviewSilentRef.current = setTimeout(() => {
        if (reviewIdRef.current === id) setReviewRunning(true)
      }, REVIEW_START_MS)
    setReviewCompleted(0)
    setReviewTotal(total)
    setPartialMoves([])
    try {
      const report = await api.review({
        id,
        game: g,
        engineId,
        depth: prefs.reviewDepth,
        rating: prefs.rating
      })
      if (reviewIdRef.current !== id) return
      const cur = gameRef.current
      if (sameReviewContext(cur, g)) {
        commit({ ...cur, review: report })
        void persist().catch(noop)
      }
    } catch (e) {
      if (reviewIdRef.current === id && !isCancelled(e))
        setProblem(problemOf('The review stopped', e))
    } finally {
      if (reviewIdRef.current === id) {
        reviewIdRef.current = null
        setReviewRunning(false)
        setPartialMoves([])
      }
    }
  }, [api, cancelPendingReview, persist, commit])

  const startGame = useCallback(
    async (settings: PlaySettings, startFen: string, kind: GameKind) => {
      const engineId = engineIdFor(kind, prefsRef.current)
      if (settings.opponent === 'engine' && (!api || !engineId)) {
        setProblem({
          title: 'The game can’t start',
          text: api ? 'Choose an engine first.' : 'Engines need the desktop app.'
        })
        return
      }
      await transition(async () => {
        cancelPendingReview()
        cancelPlaySearch()
        const bot = playerLabel(engines, { engineId, elo: settings.elo })
        const white =
          settings.opponent === 'human' ? 'White' : settings.humanSide === 'w' ? 'You' : bot
        const black =
          settings.opponent === 'human' ? 'Black' : settings.humanSide === 'b' ? 'You' : bot
        const date = new Date().toISOString().slice(0, 10).replace(/-/g, '.')
        lastPlayLineRef.current = undefined
        try {
          const base = rulesFor(kind).createGame(startFen, `${white} vs ${black}`)
          commit(
            withKnownCountries(
              {
                ...base,
                headers: {
                  ...base.headers,
                  Event: 'Plyhouse game',
                  Date: date,
                  White: white,
                  Black: black,
                  Result: '*'
                }
              },
              prefsRef.current.countries
            )
          )
          void persist().catch(noop)
        } catch (e) {
          setProblem(problemOf('The game can’t start', e))
          return
        }
        const next: PlayState = {
          status: 'running',
          kind,
          settings,
          whiteMs: settings.clocks.w.minutes * 60_000,
          blackMs: settings.clocks.b.minutes * 60_000,
          result: '',
          reason: '',
          startFen
        }
        playRef.current = next
        setPlay(next)
        setModeState('play')
        setPage('workspace')
        if (settings.opponent === 'engine') setPreferences({ orientation: settings.humanSide })
      })
    },
    [
      api,
      engines,
      persist,
      transition,
      setPreferences,
      cancelPendingReview,
      cancelPlaySearch,
      commit
    ]
  )

  const startPlay = useCallback(
    (settings: PlaySettings, kind?: GameKind) => {
      const source = gameRef.current
      const game = kind ?? gameKind(source)
      // "From the current position" only applies when the open study is the same game.
      const fromCurrent = settings.fromCurrent && gameKind(source) === game
      return startGame(
        settings,
        fromCurrent ? source.nodes[source.currentId].fen : rulesFor(game).startFen,
        game
      )
    },
    [startGame]
  )

  const rematch = useCallback(() => {
    const { settings, startFen, kind } = playRef.current
    const { humanSide, clocks } = settings
    // Your clock goes with you to the other side.
    const swapped: PlaySettings = {
      ...settings,
      humanSide: humanSide === 'w' ? 'b' : 'w',
      clocks: { w: clocks.b, b: clocks.w }
    }
    return startGame(settings.opponent === 'engine' ? swapped : settings, startFen, kind ?? 'chess')
  }, [startGame])

  const startMatch = useCallback(
    async (settings: MatchSettings, kind?: GameKind) => {
      if (!api) {
        setProblem({ title: 'The match can’t start', text: 'Engines need the desktop app.' })
        return
      }
      const known = (id: string): boolean => engines.some((e) => e.id === id)
      if (!known(settings.a.engineId) || !known(settings.b.engineId)) {
        setProblem({ title: 'The match can’t start', text: 'Choose an engine for both players.' })
        return
      }
      const source = gameRef.current
      const game = kind ?? gameKind(source)
      const startFen =
        settings.fromCurrent && gameKind(source) === game
          ? source.nodes[source.currentId].fen
          : rulesFor(game).startFen
      await transition(async () => {
        cancelPendingReview()
        beginMatchGame({ ...DEFAULT_MATCH, settings, startFen, kind: game }, 0)
        setModeState('match')
        setPage('workspace')
      })
    },
    [api, engines, transition, cancelPendingReview, beginMatchGame]
  )

  const toggleMatchPause = useCallback(() => {
    const m = matchRef.current
    if (m.status === 'running') {
      cancelMatchSearch()
      setMatch({ ...m, status: 'paused' })
    } else if (m.status === 'paused') setMatch({ ...m, status: 'running' })
  }, [cancelMatchSearch, setMatch])

  const stopMatch = useCallback(() => {
    cancelMatchSearch()
    setMatch({ ...matchRef.current, status: 'idle' })
    // The next match starts from the same position again, not from where this game got to.
    const g = gameRef.current
    if (matchRef.current.settings.fromCurrent && g.currentId !== g.rootId)
      commit({ ...g, currentId: g.rootId }, true, false)
    void persist().catch(noop)
  }, [cancelMatchSearch, setMatch, commit, persist])

  const togglePause = useCallback(() => {
    const p = playRef.current
    if (p.status === 'running') {
      tick()
      const { settings, whiteMs, blackMs } = playRef.current
      if (settings.clocks.w.minutes && whiteMs <= 0) return
      if (settings.clocks.b.minutes && blackMs <= 0) return
      cancelPlaySearch()
      playRef.current = { ...playRef.current, status: 'paused' }
      setPlay(playRef.current)
    } else if (p.status === 'paused') {
      playRef.current = { ...p, status: 'running' }
      setPlay(playRef.current)
      solved('playing')
    }
  }, [tick, cancelPlaySearch, solved])

  const resign = useCallback(() => {
    const p = playRef.current
    if (p.status !== 'running' && p.status !== 'paused') return
    const loser = p.settings.opponent === 'engine' ? p.settings.humanSide : turnOf(gameRef.current)
    finishPlay(
      rulesFor(gameRef.current).result(loser === 'w' ? 'b' : 'w'),
      loser === 'w' ? 'Black wins by resignation' : 'White wins by resignation'
    )
  }, [finishPlay])

  const offerDraw = useCallback(async (): Promise<boolean> => {
    const p = playRef.current
    if (p.status !== 'running' && p.status !== 'paused') return false
    if (p.settings.opponent === 'engine') {
      let line = lastPlayLineRef.current
      const g = gameRef.current
      const kind = gameKind(g)
      const engineId = engineIdFor(kind, prefsRef.current)
      const bundled = engines.some((engine) => engine.id === engineId && engine.bundled)
      if (api && line && kind === 'chess' && p.settings.elo !== null && bundled) {
        // Live analysis rests during a game, and the computer may be thinking about its move.
        const answer = await api
          .search({
            id: uid(),
            engineId,
            channel: 'live',
            game: kind,
            fen: g.nodes[g.currentId].fen,
            depth: DRAW_DEPTH,
            multiPV: 1,
            history: historyOf(g)
          })
          .catch(() => undefined)
        if (gameRef.current.id !== g.id) return false
        line = answer?.lines[0]
      }
      if (!line) return false
      const engineScore = p.settings.humanSide === 'w' ? -line.cp : line.cp
      if (engineScore > DRAW_ACCEPT_CP) return false
    }
    finishPlay(rulesFor(gameRef.current).result(null), 'Draw by agreement')
    return true
  }, [api, engines, finishPlay])

  const takeBack = useCallback(() => {
    const g = gameRef.current
    const target = playTakeBackTarget(g, playRef.current)
    if (!target) return
    cancelPlaySearch()
    lastPlayLineRef.current = undefined
    commit(removeNode(g, target))
  }, [cancelPlaySearch, commit])

  const stopPlay = useCallback(() => {
    resetPlay()
    setModeState('analyze')
    void persist().catch(noop)
  }, [resetPlay, persist])

  const upsertEngine = useCallback((profile: EngineProfile) => {
    setEngines((prev) =>
      prev.some((e) => e.id === profile.id)
        ? prev.map((e) => (e.id === profile.id ? profile : e))
        : [...prev, profile]
    )
  }, [])

  const chooseFolder = useCallback(
    async (title: string): Promise<string | null> => {
      if (!api) return null
      try {
        return await api.chooseFolder(title)
      } catch (e) {
        setProblem(problemOf('This folder can’t be used', e))
        return null
      }
    },
    [api]
  )

  const addPieces = useCallback(async () => {
    const folder = await api?.choosePieces?.()
    if (!folder || !api?.savePieces) return
    const set = await api.savePieces(await drawOwnPieces(folder))
    showOwnPieces([...ownPieces, set].sort((a, b) => a.name.localeCompare(b.name)))
    setPreferences({ pieceStyle: set.id })
  }, [api, ownPieces, showOwnPieces, setPreferences])

  const removePieces = useCallback(
    async (id: OwnPiecesId) => {
      await api?.removePieces?.(id)
      if (prefsRef.current.pieceStyle === id) setPreferences({ pieceStyle: DEFAULT_PIECE_STYLE })
      showOwnPieces(ownPieces.filter((set) => set.id !== id))
    },
    [api, ownPieces, showOwnPieces, setPreferences]
  )

  const addEngine = useCallback(
    async (kind: GameKind) => {
      if (!api) {
        setProblem({ title: 'No engine added', text: 'Engines need the desktop app.' })
        return
      }
      setProblem(null)
      try {
        const profile = await api.addEngine(kind)
        if (!profile) return
        upsertEngine(profile)
        setPreferences(chosenEngine(kind, profile.id))
      } catch (e) {
        setProblem(problemOf('No engine added', e))
      }
    },
    [api, upsertEngine, setPreferences]
  )

  const inspectEngine = useCallback(
    async (id: string): Promise<EngineProfile> => {
      if (!api) throw new Error('Engine inspection requires the desktop app.')
      try {
        const profile = await api.inspectEngine(id)
        upsertEngine(profile)
        return profile
      } catch (e) {
        setProblem(problemOf('This engine doesn’t start', e))
        throw e
      }
    },
    [api, upsertEngine]
  )

  const saveEngine = useCallback(
    async (engine: EngineProfile) => {
      if (!api) return
      try {
        upsertEngine(await api.updateEngine(engine))
        setEngineRevision((revision) => revision + 1)
      } catch (e) {
        setProblem(problemOf('This change isn’t saved', e))
      }
    },
    [api, upsertEngine]
  )

  const removeEngine = useCallback(
    async (id: string) => {
      if (!api) return
      try {
        await api.removeEngine(id)
        setEngineRevision((revision) => revision + 1)
        const remaining = engines.filter((e) => e.id !== id)
        setEngines(remaining)
        for (const kind of GAME_KINDS)
          if (engineIdFor(kind, prefsRef.current) === id)
            setPreferences(
              chosenEngine(kind, remaining.find((engine) => enginePlays(engine, kind))?.id ?? '')
            )
      } catch (e) {
        setProblem(problemOf('This engine can’t be removed', e))
      }
    },
    [api, engines, setPreferences]
  )

  const dismissProblem = useCallback(
    (these: (problem: Problem) => boolean = () => true) =>
      setProblem((last) => (last && these(last) ? null : last)),
    []
  )
  const cancelReview = useCallback(() => cancelPendingReview(), [cancelPendingReview])

  const goHome = useCallback(async () => {
    await transition(async () => {
      cancelPendingReview()
      setModeState('analyze')
      setPage('home')
    })
  }, [transition, cancelPendingReview])

  // Nobody waits for an analysis or a game that is over.
  const outdated =
    (problem?.until === 'analyzing' && !liveActive) ||
    (problem?.until === 'playing' && playStatus !== 'paused')

  return {
    ready,
    transitioning,
    desktop: Boolean(api),
    game,
    library,
    engines,
    preferences,
    setPreferences,
    mode,
    page,
    goHome,
    setMode,
    problem: outdated ? null : problem,
    report: setProblem,
    dismissProblem,
    saveStatus,
    newStudy,
    setStartPosition,
    loadStudy,
    readStudy,
    deleteStudy,
    renameStudy,
    importText,
    openImported,
    setPlayerRating,
    setPlayerCountry,
    rememberCountry,
    chooseFile,
    exportFile,
    updateComment,
    updateArrows,
    makeMove,
    playMoveById,
    navigate,
    promoteBranch,
    flip,
    liveEnabled,
    setLiveEnabled,
    liveLoading: live.loading,
    liveLines: live.lines,
    liveEval: live.evaluation,
    reviewRunning,
    reviewCompleted,
    reviewTotal,
    reviewMoves: reviewRunning ? partialMoves : (game.review?.moves ?? NO_REVIEWS),
    runReview,
    cancelReview,
    play,
    startPlay,
    togglePause,
    resign,
    offerDraw,
    stopPlay,
    rematch,
    takeBack,
    canTakeBack: playTakeBackTarget(game, play) !== null,
    matchEval: matchEvaluating ? live.evaluation : matchEval,
    match,
    startMatch,
    toggleMatchPause,
    stopMatch,
    openWorkspace,
    ownPieces,
    addPieces,
    removePieces,
    addEngine,
    chooseFolder,
    inspectEngine,
    saveEngine,
    removeEngine
  }
}
