import { useEffect, useRef } from 'react'
import type { PlyhouseController } from '@/lib/controller-types'
import { gameSoundCues, type SoundCue, type SoundPosition } from '@/lib/game-sounds'
import { renderBoardSound } from '@/lib/board-impact'
import type { GameKind } from '../../../shared/types'

type PlaySound = (cues: SoundCue[]) => void

function boardPlayer(context: AudioContext, kind: GameKind): PlaySound {
  const buffers = new Map<string, AudioBuffer>()
  const voices = new Set<AudioBufferSourceNode>()
  let finish = 0
  return (cues) => {
    const key = cues.join(',')
    let buffer = buffers.get(key)
    if (!buffer) {
      const samples = renderBoardSound(kind, cues, context.sampleRate)
      buffer = context.createBuffer(1, samples.length, context.sampleRate)
      buffer.getChannelData(0).set(samples)
      buffers.set(key, buffer)
    }
    const source = context.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = 0.97 + Math.random() * 0.06
    source.connect(context.destination)
    // The controller can publish the result in the render immediately after the last move.
    const now = context.currentTime
    const start = cues[0] === 'end' ? Math.max(now, finish - 0.01) : now
    finish = start + buffer.duration / source.playbackRate.value
    if (voices.size >= 2) {
      const oldest = voices.values().next().value!
      oldest.stop()
      voices.delete(oldest)
    }
    voices.add(source)
    source.onended = () => {
      source.disconnect()
      voices.delete(source)
    }
    source.start(start)
  }
}

export function useGameSounds(c: PlyhouseController): void {
  const { game, mode } = c
  const kind = game.kind ?? 'chess'
  const status =
    !c.ready || c.page !== 'workspace' || mode === 'analyze'
      ? 'idle'
      : mode === 'match'
        ? c.match.status
        : c.play.status
  const enabled = c.preferences.gameSounds && status !== 'idle'
  const previousRef = useRef<SoundPosition | null>(null)
  const playerRef = useRef<PlaySound | null>(null)

  useEffect(() => {
    if (!enabled || typeof AudioContext === 'undefined') return
    let context: AudioContext
    try {
      context = new AudioContext({ latencyHint: 'interactive' })
    } catch {
      // An unavailable output device must never block a game.
      return
    }
    const play = boardPlayer(context, kind)
    let pending: { cues: SoundCue[]; requested: number } | null = null
    const resume = (): void => {
      if (context.state === 'suspended') void context.resume().catch(() => {})
    }
    context.onstatechange = () => {
      if (context.state !== 'running' || !pending) return
      if (performance.now() - pending.requested < 160) play(pending.cues)
      pending = null
    }
    window.addEventListener('pointerdown', resume, true)
    window.addEventListener('keydown', resume, true)
    playerRef.current = (cues) => {
      if (context.state === 'running') {
        pending = null
        play(cues)
      } else if (context.state === 'suspended') {
        // Do not queue a backlog of engine moves while the browser waits for a user gesture.
        if (!pending) resume()
        pending = { cues, requested: performance.now() }
      }
    }
    return () => {
      playerRef.current = null
      context.onstatechange = null
      window.removeEventListener('pointerdown', resume, true)
      window.removeEventListener('keydown', resume, true)
      void context.close().catch(() => {})
    }
  }, [enabled, kind])

  useEffect(() => {
    const before = previousRef.current
    previousRef.current = { game, status }
    if (!playerRef.current) return
    const cues = gameSoundCues(before, previousRef.current)
    if (cues.length) playerRef.current(cues)
  }, [game, status])
}
