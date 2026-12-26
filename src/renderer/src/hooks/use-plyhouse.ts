import { sameReviewContext } from '../../../shared/mate-evidence'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import type {
  Arrow,
  PlyhouseAPI,
  EngineLine,
  EngineProfile,
  GameDocument,
  LibraryEntry,
  Mode,
  MoveReview,
  Preferences,
  Side
} from '../../../shared/types'
import { DEFAULT_POSITION } from 'chess.js'
import { createGame, mainline, pathTo, promoteVariation, removeNode } from '../../../shared/game'
import type {
  LiveEval,
  PlyhouseController,
  MatchSettings,
  MatchState,
  PlaySettings,
  PlayState
} from '@/lib/controller-types'
import { matchPlayer, playerLabel } from '@/lib/match'
import { prepareToClose } from '@/lib/close-request'
import { defaultPreferences, playSearchDepth } from '../../../shared/validation'
import {
  detectKind,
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
    minutes: 10,
    increment: 0,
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
  settings: {
    a: { engineId: '', elo: null },
    b: { engineId: '', elo: 2200 },
    moveTime: 500,
    games: 2,
    swapColors: true,
    fromCurrent: false
  },
  startFen: DEFAULT_POSITION,
  game: 0,
  scoreA: 0,
  scoreB: 0,
  results: []
}

const SAVE_DELAY = 700
const NO_REVIEWS: MoveReview[] = []
/** An engine accepts a draw offer only if its own score is at most this many centipawns. */
const DRAW_ACCEPT_CP = 30
/** Floor per match move so the slide animation stays readable at short move times. */
const MATCH_MOVE_MIN_MS = 350
const MATCH_NEXT_GAME_MS = 2500
/**
 * A match's eval bar follows one engine, the analysis engine, searching each position to this
 * depth and showing only the finished search. The players' own scores would make it swing at every
 * move: two engines (or one engine at two strengths) rarely agree on a position, and a capped
 * strength searches too shallow to judge. Depth 14 takes tens of milliseconds, well inside the
 * pause between match moves.
 */
const MATCH_EVAL_DEPTH = 14
/**
 * The eval bar keeps the last evaluation until a new position's search is this deep (or ends).
 * Shallower iterations lean towards the side to move, so the bar would bob at every move.
 */
const EVAL_MIN_DEPTH = 8
const noop = (): void => undefined

function getApi(): PlyhouseAPI | undefined {
  if (typeof window === 'undefined') return undefined
  return (window as unknown as { api?: PlyhouseAPI }).api
}

function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isCancelled(error: unknown): boolean {
  return /cancel/i.test(messageOf(error))
}

function turnOf(game: GameDocument): Side {
  const node = game.nodes[game.currentId]
  return node ? rulesFor(game).turn(node.fen) : 'w'
}

function historyOf(game: GameDocument): { initialFen: string; moves: string[] } {
  return { initialFen: game.nodes[game.rootId].fen, moves: pathTo(game).map((node) => node.uci) }
}

/** The move to cut for a take-back: back to the player's last move (and the reply after it). */
function playTakeBackTarget(game: GameDocument, play: PlayState): string | null {
  if (play.status !== 'running') return null
  return takeBackTarget(game, play.settings.opponent === 'human' ? null : play.settings.humanSide)
}

function mergeLine(lines: EngineLine[], line: EngineLine): EngineLine[] {
  return [...lines.filter((l) => l.multipv !== line.multipv), line].sort(
    (a, b) => a.multipv - b.multipv
  )
}

function mergeMove(moves: MoveReview[], move: MoveReview): MoveReview[] {
  return [...moves.filter((m) => m.nodeId !== move.nodeId), move]
}

function outcomeOf(game: GameDocument): { result: string; reason: string } | null {
  return rulesFor(game).outcome(game)
}

function useLiveAnalysis(
  api: PlyhouseAPI | undefined,
  active: boolean,
  game: GameKind,
  engineId: string,
  fen: string,
  initialFen: string,
  historyMoves: string,
  depth: number,
  multiPV: number,
  idRef: MutableRefObject<string | null>,
  fenRef: MutableRefObject<string>,
  setLines: Dispatch<SetStateAction<EngineLine[]>>,
  setEval: Dispatch<SetStateAction<LiveEval | undefined>>,
  setLoading: Dispatch<SetStateAction<boolean>>,
  onError: (error: unknown) => void,
  revision: number
): void {
  // A new position supersedes its predecessor in the engine manager. Tear down the worker
  // only when leaving live analysis, switching engines or unmounting.
  useEffect(() => {
    if (!api || !active || !engineId) return
    return () => {
      api.cancelSearch('live').catch(noop)
    }
  }, [api, active, engineId])

  useEffect(() => {
    if (!api || !active || !engineId) {
      idRef.current = null
      setLines([])
      setEval(undefined)
      setLoading(false)
      return
    }
    const id = uid()
    idRef.current = id
    fenRef.current = fen
    // The evaluation stays until the new search is deep enough to replace it.
    setLines([])
    setLoading(true)
    api
      .search({
        id,
        engineId,
        channel: 'live',
        game,
        fen,
        depth,
        multiPV,
        history: { initialFen, moves: historyMoves ? historyMoves.split(' ') : [] }
      })
      .then(
        (result) => {
          if (idRef.current !== id) return
          idRef.current = null
          setLines(result.lines)
          if (result.lines[0]) setEval({ fen, line: result.lines[0] })
          setLoading(false)
        },
        (error) => {
          if (idRef.current !== id) return
          idRef.current = null
          // A rejected request (for example, invalid history) may not have replaced the old one.
          api.cancelSearch('live').catch(noop)
          setLoading(false)
          if (!isCancelled(error)) onError(error)
        }
      )
    return () => {
      if (idRef.current === id) idRef.current = null
    }
  }, [
    api,
    active,
    game,
    engineId,
    fen,
    initialFen,
    historyMoves,
    depth,
    multiPV,
    idRef,
    fenRef,
    setLines,
    setEval,
    setLoading,
    onError,
    revision
  ])
}

export function usePlyhouse(): PlyhouseController {
  const [api] = useState(getApi)
  const [ready, setReady] = useState(() => !api)
  const [transitioning, setTransitioning] = useState(false)
  const transitioningRef = useRef(false)
  const [game, setGame] = useState<GameDocument>(() => createGame())
  const [library, setLibrary] = useState<LibraryEntry[]>([])
  const [engines, setEngines] = useState<EngineProfile[]>([])
  const [engineRevision, setEngineRevision] = useState(0)
  const [preferences, setPrefsState] = useState<Preferences>(DEFAULT_PREFERENCES)
  const [mode, setModeState] = useState<Mode>('analyze')
  const [page, setPage] = useState<'home' | 'workspace'>('home')
  const [error, setError] = useState<string | null>(null)
  const [saveStatus, setSaveStatus] = useState<'saving' | 'saved' | 'error'>('saved')
  const [liveEnabled, setLiveEnabled] = useState(true)
  const [liveLoading, setLiveLoading] = useState(false)
  const [liveLines, setLiveLines] = useState<EngineLine[]>([])
  const [liveEval, setLiveEval] = useState<LiveEval | undefined>(undefined)
  const liveFenRef = useRef('')
  /** The depth from which a running live search's top line replaces the bar's evaluation. */
  const liveEvalDepthRef = useRef(EVAL_MIN_DEPTH)
  const [reviewRunning, setReviewRunning] = useState(false)
  const [reviewCompleted, setReviewCompleted] = useState(0)
  const [reviewTotal, setReviewTotal] = useState(0)
  const [partialMoves, setPartialMoves] = useState<MoveReview[]>([])
  const [play, setPlay] = useState<PlayState>(DEFAULT_PLAY)
  const [match, setMatchState] = useState<MatchState>(DEFAULT_MATCH)
  const [matchEval, setMatchEval] = useState<EngineLine | undefined>(undefined)

  const gameRef = useRef(game)
  const prefsRef = useRef(preferences)
  const playRef = useRef(play)
  const liveIdRef = useRef<string | null>(null)
  const playIdRef = useRef<string | null>(null)
  const lastPlayLineRef = useRef<EngineLine | undefined>(undefined)
  const matchRef = useRef(match)
  const matchIdRef = useRef<string | null>(null)
  const reviewIdRef = useRef<string | null>(null)
  const reviewStartingRef = useRef(false)
  const dirtyRef = useRef(false)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveChainRef = useRef<Promise<void>>(Promise.resolve())
  const lastTickRef = useRef(0)
  const saveFailureRef = useRef<unknown>(null)
  const pendingSavesRef = useRef(0)

  const setMatch = useCallback((next: MatchState) => {
    matchRef.current = next
    setMatchState(next)
  }, [])

  const reportError = useCallback((e: unknown) => setError(messageOf(e)), [])

  const persist = useCallback((): Promise<void> => {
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
        setLibrary((prev) => [entry, ...prev.filter((e) => e.id !== entry.id)])
        if (!dirtyRef.current) setSaveStatus('saved')
      })
      .catch((e: unknown) => {
        saveFailureRef.current = e
        if (gameRef.current.id === snapshot.id) dirtyRef.current = true
        setSaveStatus('error')
        setError(`Could not save study: ${messageOf(e)}`)
        throw e
      })
    saveChainRef.current = task.catch(noop)
    return task
  }, [api])

  useEffect(
    () =>
      api?.onCloseRequested?.(() =>
        prepareToClose(persist, (e) =>
          window.confirm(
            `Plyhouse could not save "${gameRef.current.title}": ${messageOf(e)}\n\nClose anyway and lose the unsaved changes?`
          )
        )
      ),
    [api, persist]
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
        prefsRef.current = prefs
        setPrefsState(prefs)
        setEngines(data.engines)
        setLibrary(data.games)
        if (data.current && !dirtyRef.current) commit(data.current, false)
        setReady(true)
      },
      (e: unknown) => {
        if (cancelled) return
        setError(`Could not load workspace: ${messageOf(e)}`)
        setReady(true)
      }
    )
    return () => {
      cancelled = true
    }
  }, [api, commit])

  useEffect(() => {
    if (!api) return
    // MultiPV can emit many depths in a single display frame. Publish only the latest
    // update per candidate, and never overwrite the final result or a newer position.
    const pending = new Map<number, EngineLine>()
    let pendingId: string | undefined
    let frame: number | undefined
    const offEngine = api.onEngineUpdate((update) => {
      if (update.channel !== 'live' || update.id !== liveIdRef.current) return
      if (pendingId !== update.id) pending.clear()
      pendingId = update.id
      pending.set(update.line.multipv, update.line)
      if (frame !== undefined) return
      frame = requestAnimationFrame(() => {
        frame = undefined
        if (pendingId !== liveIdRef.current) return
        const lines = [...pending.values()]
        const best = pending.get(1)
        pending.clear()
        setLiveLines((previous) => lines.reduce(mergeLine, previous))
        if (best && best.depth >= liveEvalDepthRef.current)
          setLiveEval({ fen: liveFenRef.current, line: best })
      })
    })
    const offReview = api.onReviewProgress((progress) => {
      if (progress.id !== reviewIdRef.current) return
      setReviewCompleted(progress.completed)
      setReviewTotal(progress.total)
      const move = progress.move
      if (move) setPartialMoves((m) => mergeMove(m, move))
    })
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      offEngine()
      offReview()
    }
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

  const tick = useCallback((): void => {
    const now = Date.now()
    const delta = Math.max(0, now - lastTickRef.current)
    lastTickRef.current = now
    const current = playRef.current
    if (current.status !== 'running' || current.settings.minutes === 0) return
    const key = turnOf(gameRef.current) === 'w' ? 'whiteMs' : 'blackMs'
    const next = { ...current, [key]: Math.max(0, current[key] - delta) }
    // Keep the exact elapsed time for moves, pauses and flag falls. Publish only
    // a change the whole-second clocks actually display.
    playRef.current = next
    if (Math.ceil(current[key] / 1000) !== Math.ceil(next[key] / 1000)) setPlay(next)
  }, [])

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
      const { settings } = playRef.current
      const timed = settings.minutes > 0
      if (timed) tick()
      const key = turnOf(gameRef.current) === 'w' ? 'whiteMs' : 'blackMs'
      if (timed && playRef.current[key] <= 0) {
        finishPlay(
          rulesFor(gameRef.current).result(key === 'whiteMs' ? 'b' : 'w'),
          key === 'whiteMs' ? 'Black wins on time' : 'White wins on time'
        )
        return false
      }
      if (!applyMove(move)) return false
      if (timed && settings.increment > 0) {
        const next = { ...playRef.current, [key]: playRef.current[key] + settings.increment * 1000 }
        playRef.current = next
        setPlay(next)
      }
      return true
    },
    [applyMove, tick, finishPlay]
  )

  const fen = game.nodes[game.currentId]?.fen ?? ''
  const playStatus = play.status
  const { opponent, humanSide, minutes, elo } = play.settings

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
    // A match's bar waits for each finished search (see MATCH_EVAL_DEPTH).
    liveEvalDepthRef.current = matchEvaluating ? Infinity : EVAL_MIN_DEPTH
  }, [matchEvaluating])

  // Analysis mode's live lines, and in a match the search behind the eval bar (same channel: the
  // two modes never run together).
  const liveActive =
    page === 'workspace' &&
    ((mode === 'analyze' && liveEnabled && analysisAvailable) || matchEvaluating)
  // A primitive key keeps comment edits independent of searches. Clocks and live lines do
  // not need to walk the tree on each render.
  const historyMoves = useMemo(
    () => (liveActive ? historyOf(game).moves.join(' ') : ''),
    [game, liveActive]
  )
  useLiveAnalysis(
    api,
    liveActive,
    gameKind(game),
    analysisEngineId,
    fen,
    game.nodes[game.rootId].fen,
    historyMoves,
    matchEvaluating ? MATCH_EVAL_DEPTH : preferences.depth,
    matchEvaluating ? 1 : preferences.multiPV,
    liveIdRef,
    liveFenRef,
    setLiveLines,
    setLiveEval,
    setLiveLoading,
    reportError,
    engineRevision
  )

  useEffect(() => {
    if (playStatus !== 'running' || minutes === 0) return
    lastTickRef.current = Date.now()
    const timer = setInterval(tick, 100)
    return () => clearInterval(timer)
  }, [playStatus, minutes, tick])

  useEffect(() => {
    if (playStatus !== 'running' || minutes === 0) return
    if (play.whiteMs <= 0) finishPlay(rulesFor(gameRef.current).result('b'), 'Black wins on time')
    else if (play.blackMs <= 0)
      finishPlay(rulesFor(gameRef.current).result('w'), 'White wins on time')
  }, [playStatus, minutes, play.whiteMs, play.blackMs, finishPlay])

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
        moveTime: 800,
        history: historyOf(g),
        ...(elo === null ? {} : { elo })
      })
      .then(
        (result) => {
          if (playIdRef.current !== id) return
          playIdRef.current = null
          if (gameRef.current.currentId !== currentId || playRef.current.status !== 'running')
            return
          lastPlayLineRef.current = result.lines[0]
          const move = result.bestMove
          if (!move || move === '(none)' || move === '0000') return
          playMove(move)
        },
        (e: unknown) => {
          if (playIdRef.current !== id) return
          playIdRef.current = null
          if (!isCancelled(e)) reportError(e)
        }
      )
    return () => {
      if (playIdRef.current === id) cancelPlaySearch()
    }
  }, [
    api,
    playStatus,
    opponent,
    humanSide,
    elo,
    fen,
    currentId,
    playMove,
    cancelPlaySearch,
    reportError,
    engineRevision
  ])

  const beginMatchGame = useCallback(
    (m: MatchState, index: number) => {
      const next: MatchState = { ...m, status: 'running', game: index }
      const white = playerLabel(engines, matchPlayer(next, 'w'))
      const black = playerLabel(engines, matchPlayer(next, 'b'))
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
    const player = matchPlayer(m, turnOf(g))
    const id = uid()
    const started = Date.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    matchIdRef.current = id
    api
      .search({
        id,
        engineId: player.engineId,
        channel: 'play',
        game: gameKind(g),
        fen,
        depth: 30,
        multiPV: 1,
        moveTime: m.settings.moveTime,
        history: historyOf(g),
        ...(player.elo === null ? {} : { elo: player.elo })
      })
      .then(
        (result) => {
          if (matchIdRef.current !== id) return
          matchIdRef.current = null
          if (gameRef.current.currentId !== currentId || matchRef.current.status !== 'running')
            return
          const move = result.bestMove
          if (!move || move === '(none)' || move === '0000') {
            setError(`${result.engineName} returned no move; the match was stopped.`)
            resetMatch()
            return
          }
          // Without an analysis engine the bar shows the score of the engine that just moved.
          if (result.lines[0] && !matchEvaluatingRef.current) setMatchEval(result.lines[0])
          timer = setTimeout(
            () => {
              if (gameRef.current.currentId !== currentId) return
              if (matchRef.current.status !== 'running') return
              applyMove(move)
            },
            Math.max(0, MATCH_MOVE_MIN_MS - (Date.now() - started))
          )
        },
        (e: unknown) => {
          if (matchIdRef.current !== id) return
          matchIdRef.current = null
          if (isCancelled(e)) return
          reportError(e)
          resetMatch()
        }
      )
    return () => {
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
    resetMatch,
    reportError,
    engineRevision
  ])

  const setPreferences = useCallback(
    (patch: Partial<Preferences>) => {
      const next = { ...prefsRef.current, ...patch }
      prefsRef.current = next
      setPrefsState(next)
      api?.savePreferences(next).catch(reportError)
    },
    [api, reportError]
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
      try {
        await persist()
        if (token === loadTokenRef.current) await action(token)
      } catch (e) {
        if (token === loadTokenRef.current) reportError(e)
      } finally {
        if (token === loadTokenRef.current) {
          transitioningRef.current = false
          setTransitioning(false)
        }
      }
    },
    [persist, resetPlay, resetMatch, reportError]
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
    async (next: Mode, kind?: GameKind) => {
      if (kind && kind !== gameKind(gameRef.current)) {
        // A match setup preview is not a study. Save only once there's a game.
        await transition(async () => {
          replaceGame(rulesFor(kind).createGame(), false)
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
        reportError(e)
      }
    },
    [api, replaceGame, reportError]
  )

  const renameStudy = useCallback(
    (title: string) => {
      const g = gameRef.current
      if (title.trim()) commit({ ...g, title: title.trim() })
    },
    [commit]
  )

  const importText = useCallback(
    async (text: string, ply = 0, onError: (message: string) => void = setError) => {
      // Parse once, before leaving the current game. Keep the dialog open on failure.
      let imported: GameDocument
      try {
        imported = rulesFor(detectKind(text)).importText(text)
      } catch (e) {
        onError(`Could not import: ${messageOf(e)}`)
        return false
      }
      if (ply > 0) imported.currentId = mainline(imported)[ply - 1]?.id ?? imported.rootId
      await transition(async () => {
        replaceGame(imported, true)
        setPage('workspace')
      })
      return gameRef.current.id === imported.id
    },
    [transition, replaceGame]
  )

  const importFile = useCallback(
    async (onError: (message: string) => void) => {
      if (!api) {
        onError('File import requires the desktop app. Paste the game or position instead.')
        return false
      }
      try {
        const file = await api.importFile()
        if (file instanceof Uint8Array) return new Blob([file])
        return file ? await importText(file, 0, onError) : false
      } catch (e) {
        onError(messageOf(e))
        return false
      }
    },
    [api, importText]
  )

  const exportFile = useCallback(async () => {
    try {
      await persist()
    } catch {
      return
    }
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
      reportError(e)
    }
  }, [api, persist, reportError])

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
      setError(
        api ? 'Select an engine before running a review.' : 'Game review requires the desktop app.'
      )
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
      setError('Add moves to the mainline before reviewing.')
      return
    }
    const id = uid()
    reviewIdRef.current = id
    setReviewRunning(true)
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
      if (reviewIdRef.current === id && !isCancelled(e)) reportError(e)
    } finally {
      if (reviewIdRef.current === id) {
        reviewIdRef.current = null
        setReviewRunning(false)
        setPartialMoves([])
      }
    }
  }, [api, cancelPendingReview, persist, commit, reportError])

  const startGame = useCallback(
    async (settings: PlaySettings, startFen: string, kind: GameKind) => {
      const engineId = engineIdFor(kind, prefsRef.current)
      if (settings.opponent === 'engine' && (!api || !engineId)) {
        setError(
          api
            ? 'Select an engine before playing against it.'
            : 'Engine play requires the desktop app.'
        )
        return
      }
      await transition(async () => {
        cancelPendingReview()
        cancelPlaySearch()
        const engineName = engines.find((e) => e.id === engineId)?.name ?? 'Engine'
        const bot = `${engineName} (${settings.elo === null ? 'Native' : settings.elo})`
        const white =
          settings.opponent === 'human' ? 'White' : settings.humanSide === 'w' ? 'You' : bot
        const black =
          settings.opponent === 'human' ? 'Black' : settings.humanSide === 'b' ? 'You' : bot
        const date = new Date().toISOString().slice(0, 10).replace(/-/g, '.')
        lastPlayLineRef.current = undefined
        try {
          const base = rulesFor(kind).createGame(startFen, `${white} vs ${black}`)
          commit({
            ...base,
            headers: {
              ...base.headers,
              Event: 'Plyhouse game',
              Date: date,
              White: white,
              Black: black,
              Result: '*'
            }
          })
          void persist().catch(noop)
        } catch (e) {
          reportError(e)
          return
        }
        const ms = Math.max(0, settings.minutes) * 60_000
        const next: PlayState = {
          status: 'running',
          kind,
          settings,
          whiteMs: ms,
          blackMs: ms,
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
      commit,
      reportError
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
    const humanSide = settings.opponent === 'engine' && settings.humanSide === 'w' ? 'b' : 'w'
    return startGame(
      { ...settings, humanSide: settings.opponent === 'engine' ? humanSide : settings.humanSide },
      startFen,
      kind ?? 'chess'
    )
  }, [startGame])

  const startMatch = useCallback(
    async (settings: MatchSettings, kind?: GameKind) => {
      if (!api) {
        setError('Engine matches require the desktop app.')
        return
      }
      const known = (id: string): boolean => engines.some((e) => e.id === id)
      if (!known(settings.a.engineId) || !known(settings.b.engineId)) {
        setError('Choose an engine for both players.')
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
    void persist().catch(noop)
  }, [cancelMatchSearch, setMatch, persist])

  const togglePause = useCallback(() => {
    const p = playRef.current
    if (p.status === 'running') {
      if (p.settings.minutes > 0) {
        tick()
        if (playRef.current.whiteMs <= 0 || playRef.current.blackMs <= 0) return
      }
      cancelPlaySearch()
      playRef.current = { ...playRef.current, status: 'paused' }
      setPlay(playRef.current)
    } else if (p.status === 'paused') {
      playRef.current = { ...p, status: 'running' }
      setPlay(playRef.current)
    }
  }, [tick, cancelPlaySearch])

  const resign = useCallback(() => {
    const p = playRef.current
    if (p.status !== 'running' && p.status !== 'paused') return
    const loser = p.settings.opponent === 'engine' ? p.settings.humanSide : turnOf(gameRef.current)
    finishPlay(
      rulesFor(gameRef.current).result(loser === 'w' ? 'b' : 'w'),
      loser === 'w' ? 'Black wins by resignation' : 'White wins by resignation'
    )
  }, [finishPlay])

  const offerDraw = useCallback((): boolean => {
    const p = playRef.current
    if (p.status !== 'running' && p.status !== 'paused') return false
    if (p.settings.opponent === 'engine') {
      const line = lastPlayLineRef.current
      if (!line) return false
      const engineScore = p.settings.humanSide === 'w' ? -line.cp : line.cp
      if (engineScore > DRAW_ACCEPT_CP) return false
    }
    finishPlay(rulesFor(gameRef.current).result(null), 'Draw by agreement')
    return true
  }, [finishPlay])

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
        reportError(e)
        return null
      }
    },
    [api, reportError]
  )

  const addEngine = useCallback(async () => {
    if (!api) {
      setError('Adding engines requires the desktop app.')
      return
    }
    try {
      const profile = await api.addEngine()
      if (!profile) return
      upsertEngine(profile)
      if (!prefsRef.current.engineId) setPreferences({ engineId: profile.id })
    } catch (e) {
      reportError(e)
    }
  }, [api, upsertEngine, setPreferences, reportError])

  const inspectEngine = useCallback(
    async (id: string): Promise<EngineProfile> => {
      if (!api) throw new Error('Engine inspection requires the desktop app.')
      try {
        const profile = await api.inspectEngine(id)
        upsertEngine(profile)
        return profile
      } catch (e) {
        reportError(e)
        throw e
      }
    },
    [api, upsertEngine, reportError]
  )

  const saveEngine = useCallback(
    async (engine: EngineProfile) => {
      if (!api) return
      try {
        upsertEngine(await api.updateEngine(engine))
        setEngineRevision((revision) => revision + 1)
      } catch (e) {
        reportError(e)
      }
    },
    [api, upsertEngine, reportError]
  )

  const removeEngine = useCallback(
    async (id: string) => {
      if (!api) return
      try {
        await api.removeEngine(id)
        setEngineRevision((revision) => revision + 1)
        const remaining = engines.filter((e) => e.id !== id)
        setEngines(remaining)
        if (prefsRef.current.engineId === id) setPreferences({ engineId: remaining[0]?.id ?? '' })
      } catch (e) {
        reportError(e)
      }
    },
    [api, engines, setPreferences, reportError]
  )

  const clearError = useCallback(() => setError(null), [])
  const cancelReview = useCallback(() => cancelPendingReview(), [cancelPendingReview])

  const goHome = useCallback(async () => {
    await transition(async () => {
      cancelPendingReview()
      setModeState('analyze')
      setPage('home')
    })
  }, [transition, cancelPendingReview])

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
    error,
    clearError,
    saveStatus,
    newStudy,
    setStartPosition,
    loadStudy,
    deleteStudy,
    renameStudy,
    importText,
    importFile,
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
    liveLoading,
    liveLines,
    liveEval,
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
    matchEval: matchEvaluating ? liveEval?.line : matchEval,
    match,
    startMatch,
    toggleMatchPause,
    stopMatch,
    openWorkspace,
    addEngine,
    chooseFolder,
    inspectEngine,
    saveEngine,
    removeEngine
  }
}
