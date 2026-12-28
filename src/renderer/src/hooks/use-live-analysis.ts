import { useLayoutEffect, useRef, useState } from 'react'
import { EvalMemory, refine } from '@/lib/live-eval'
import { isCancelled, uid } from '@/lib/requests'
import type { EngineLine, GameKind, PlyhouseAPI, Side } from '../../../shared/types'

export interface LiveAnalysis {
  /** The lines to list for the current position, best first. */
  lines: EngineLine[]
  /** The evaluation to show. The last position's until something is known about this one. */
  evaluation: EngineLine | undefined
  loading: boolean
}

const OFF: LiveAnalysis = { lines: [], evaluation: undefined, loading: false }

/**
 * When a running search may change what is shown: first once the piece has landed and the engine
 * has had a moment, then only now and again. An engine reports a dozen scores in its first half
 * second, and showing each of them reads as flicker.
 */
const FIRST_UPDATE_MS = 250
const NEXT_UPDATE_MS = 500

function mergeLine(lines: EngineLine[], line: EngineLine): EngineLine[] {
  return [...lines.filter((l) => l.multipv !== line.multipv), line].sort(
    (a, b) => a.multipv - b.multipv
  )
}

/** Searches the current position while `active` and decides what to show of it, and when. */
export function useLiveAnalysis({
  api,
  active,
  game,
  engineId,
  revision,
  initialFen,
  moves,
  fen,
  turn,
  over,
  reviewed,
  depth,
  multiPV,
  finishedOnly,
  onEnd
}: {
  api: PlyhouseAPI | undefined
  active: boolean
  game: GameKind
  engineId: string
  /** Changes when an engine or its settings do. */
  revision: number
  initialFen: string
  /** The moves from `initialFen` to the position, separated by spaces. */
  moves: string
  fen: string
  turn: Side
  /** The game has ended here, so there is nothing to carry over from the move before. */
  over: boolean
  /** The game review's evaluation of the position. */
  reviewed: EngineLine | undefined
  depth: number
  multiPV: number
  /** Show only finished searches. */
  finishedOnly: boolean
  /** Hears of each search that ends, and why if it failed. */
  onEnd: (error?: unknown) => void
}): LiveAnalysis {
  const [shown, setShown] = useState<LiveAnalysis>(OFF)
  const [memory] = useState(() => new EvalMemory())
  const reviewedRef = useRef(reviewed)
  useLayoutEffect(() => {
    reviewedRef.current = reviewed
  }, [reviewed])

  // A new position supersedes its predecessor in the engine manager. Tear down the worker
  // only when leaving live analysis, switching engines or unmounting.
  useLayoutEffect(() => {
    if (!api || !active || !engineId) return
    return () => {
      api.cancelSearch('live').catch(() => undefined)
    }
  }, [api, active, engineId])

  useLayoutEffect(() => {
    if (!api || !active) return
    return () => setShown(OFF)
  }, [api, active])

  // Before the next paint, so that no frame pairs a position with another one's lines.
  useLayoutEffect(() => {
    if (!api || !active || !engineId) return
    const id = uid()
    const scope = `${game}|${engineId}|${revision}|${initialFen}`
    const mover = turn === 'w' ? 'b' : 'w'
    let known = over ? undefined : memory.recall(scope, moves, mover, reviewedRef.current)
    if (known) memory.set(scope, moves, known)
    let latest: EngineLine[] = []
    let current = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let due = performance.now() + FIRST_UPDATE_MS
    const show = (loading: boolean): void =>
      setShown((last) => ({
        lines: known?.lines.slice(0, multiPV) ?? [],
        evaluation: known?.best ?? last.evaluation,
        loading
      }))
    const learn = (ended: boolean): void => {
      const next = refine(known, latest, ended)
      if (next === known && !ended) return
      known = next
      if (next) memory.set(scope, moves, next)
      show(!ended)
    }
    show(true)
    const off = api.onEngineUpdate((update) => {
      if (!current || update.channel !== 'live' || update.id !== id) return
      latest = mergeLine(latest, update.line)
      if (finishedOnly || timer !== undefined) return
      timer = setTimeout(
        () => {
          timer = undefined
          due = performance.now() + NEXT_UPDATE_MS
          learn(false)
        },
        Math.max(0, due - performance.now())
      )
    })
    api
      .search({
        id,
        engineId,
        channel: 'live',
        game,
        fen,
        depth,
        multiPV,
        history: { initialFen, moves: moves ? moves.split(' ') : [] }
      })
      .then(
        (result) => {
          if (!current) return
          clearTimeout(timer)
          off()
          latest = result.lines
          learn(true)
          onEnd()
        },
        (error) => {
          if (!current) return
          clearTimeout(timer)
          off()
          // A rejected request (for example, invalid history) may not have replaced the old one.
          api.cancelSearch('live').catch(() => undefined)
          show(false)
          if (!isCancelled(error)) onEnd(error)
        }
      )
    return () => {
      current = false
      clearTimeout(timer)
      off()
    }
  }, [
    api,
    active,
    game,
    engineId,
    revision,
    initialFen,
    moves,
    fen,
    turn,
    over,
    depth,
    multiPV,
    finishedOnly,
    memory,
    onEnd
  ])

  return shown
}
