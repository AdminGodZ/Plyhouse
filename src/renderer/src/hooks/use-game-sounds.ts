import { useCallback, useEffect, useRef } from 'react'
import type { PlyhouseController } from '@/lib/controller-types'
import { gameSoundCues, type SoundCue, type SoundPosition } from '@/lib/game-sounds'
import { boardSound, type BoardSamples } from '@/lib/board-impact'
import type { GameKind, Preferences } from '../../../shared/types'

type PlaySound = (cues: SoundCue[]) => void
type Material = 'wood' | 'disc'
const files = import.meta.glob<string>('../assets/sounds/*.wav', {
  eager: true,
  query: '?url',
  import: 'default'
})

async function loadSamples(context: AudioContext, material: Material): Promise<BoardSamples> {
  const load = async (name: string): Promise<Float32Array> => {
    const url = files[`../assets/sounds/${name}.wav`]
    const response = await fetch(url)
    if (!response.ok) throw new Error('Could not load the board sound.')
    const buffer = await context.decodeAudioData(await response.arrayBuffer())
    return buffer.getChannelData(0)
  }
  const [a, b, c, capture, start, end] = await Promise.all([
    load(`${material}-1`),
    load(`${material}-2`),
    load(`${material}-3`),
    load(`${material}-capture`),
    load('start'),
    load('end')
  ])
  return { moves: [a, b, c], capture, start, end }
}

function boardPlayer(
  context: AudioContext,
  samples: BoardSamples,
  destination: AudioNode
): PlaySound {
  const buffers = new Map<string, AudioBuffer>()
  const voices = new Set<AudioBufferSourceNode>()
  let finish = 0
  let variation = Math.floor(Math.random() * 3)
  return (cues) => {
    // Rotate actual takes instead of repeatedly pitching a single sample.
    const varies = cues.some((cue) => cue === 'move' || cue === 'jump' || cue === 'en-passant')
    if (varies) variation = (variation + 1 + Math.floor(Math.random() * 2)) % 3
    const key = cues.join(',') + (varies ? variation : '')
    let buffer = buffers.get(key)
    if (!buffer) {
      const pcm = boardSound(samples, cues, variation, context.sampleRate)
      buffer = context.createBuffer(1, pcm.length, context.sampleRate)
      buffer.getChannelData(0).set(pcm)
      buffers.set(key, buffer)
    }
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(destination)
    const now = context.currentTime
    const start = cues[0] === 'end' ? Math.max(now, finish - 0.06) : now
    finish = start + buffer.duration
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

/** The settings preview and actual games use the same samples and gain. */
export function useBoardAudio(
  kind: GameKind,
  preferences: Preferences,
  active: boolean
): PlaySound {
  const { gameSounds, soundStyle, soundVolume } = preferences
  const enabled = active && gameSounds
  const material = soundStyle === 'auto' ? (kind === 'chess' ? 'wood' : 'disc') : soundStyle
  const playerRef = useRef<PlaySound | null>(null)
  const outputRef = useRef<GainNode | null>(null)

  useEffect(() => {
    if (!enabled || typeof AudioContext === 'undefined') return
    let context: AudioContext
    try {
      context = new AudioContext({ latencyHint: 'interactive' })
    } catch {
      return
    }
    const output = context.createGain()
    output.gain.value = 0
    output.connect(context.destination)
    outputRef.current = output
    let play: PlaySound | undefined
    let pending: { cues: SoundCue[]; requested: number } | null = null
    const resume = (): void => {
      if (context.state === 'suspended') void context.resume().catch(() => {})
    }
    const flush = (): void => {
      if (!play || context.state !== 'running' || !pending) return
      if (performance.now() - pending.requested < 200) play(pending.cues)
      pending = null
    }
    context.onstatechange = flush
    void loadSamples(context, material)
      .then((samples) => {
        if (outputRef.current !== output) return
        play = boardPlayer(context, samples, output)
        flush()
      })
      .catch((error) => {
        if (outputRef.current === output) console.warn('Game sounds unavailable', error)
      })
    window.addEventListener('pointerdown', resume, true)
    window.addEventListener('keydown', resume, true)
    playerRef.current = (cues) => {
      // Only the latest move can wait for decoding or a suspended device.
      pending = { cues, requested: performance.now() }
      resume()
      flush()
    }
    return () => {
      playerRef.current = null
      outputRef.current = null
      context.onstatechange = null
      window.removeEventListener('pointerdown', resume, true)
      window.removeEventListener('keydown', resume, true)
      void context.close().catch(() => {})
    }
  }, [enabled, material])

  useEffect(() => {
    const output = outputRef.current
    if (!output) return
    const level = (soundVolume / 100) ** 1.5
    if (output.gain.value === 0) output.gain.value = level
    else output.gain.setTargetAtTime(level, output.context.currentTime, 0.008)
  }, [soundVolume, enabled, material])

  return useCallback((cues: SoundCue[]) => playerRef.current?.(cues), [])
}

export function useGameSounds(c: PlyhouseController): void {
  const { game, mode } = c
  const status =
    !c.ready || c.page !== 'workspace' || mode === 'analyze'
      ? 'idle'
      : mode === 'match'
        ? c.match.status
        : c.play.status
  const previousRef = useRef<SoundPosition | null>(null)
  const play = useBoardAudio(game.kind ?? 'chess', c.preferences, status !== 'idle')
  useEffect(() => {
    const before = previousRef.current
    previousRef.current = { game, status }
    if (!c.preferences.gameSounds) return
    const cues = gameSoundCues(before, previousRef.current)
    if (cues.length) play(cues)
  }, [game, status, play, c.preferences.gameSounds])
}
