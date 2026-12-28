import { useCallback, useEffect, useRef } from 'react'
import type { PlyhouseController } from '@/lib/controller-types'
import { slideId } from '@/lib/board-slide'
import { gameSoundCues, type SoundCue, type SoundPosition } from '@/lib/game-sounds'
import { discSound, mixLayers, woodSound, type BoardSound } from '@/lib/board-impact'
import type { GameKind, Preferences } from '../../../shared/types'

/** An open sound device keeps the computer from going to sleep, even when nothing plays. */
const REST_MS = 30_000
/** Wireless headphones can take a moment to wake up. A sound later than this would only confuse. */
const LATEST_MS = 500
/** Without an answer after this time, the sounds open anyway. */
const DEVICE_MS = 1000
/** After this time, the computer is asked for its sound device again. */
const DEVICE_KNOWN_MS = 60_000
/** How long a sliding piece takes until it looks like it has arrived. It slows down at the end. */
const LANDING_MS = 75

/**
 * `delay`: how many milliseconds from now the piece lands. Whatever has not sounded by then belongs
 * to a position that is gone, so it stays silent. Without cues, that is all this does.
 */
type PlaySound = (cues: SoundCue[], delay?: number) => void
type Material = 'wood' | 'disc'
const files = import.meta.glob<string>('../assets/sounds/*.wav', {
  eager: true,
  query: '?url',
  import: 'default'
})

/**
 * A new `AudioContext` makes the whole window wait until the computer has found its sound device,
 * which takes about a tenth of a second the first time. A media element asks for the same device
 * without making anything wait.
 */
function askForSoundDevice(): Promise<void> {
  return new Promise((resolve) => {
    const media = new Audio(files['../assets/sounds/wood-1.wav'])
    const done = (): void => {
      clearTimeout(timer)
      media.oncanplaythrough = media.onerror = null
      media.removeAttribute('src')
      media.load()
      resolve()
    }
    const timer = setTimeout(done, DEVICE_MS)
    media.oncanplaythrough = media.onerror = done
  })
}

let asked = { at: -Infinity, answer: Promise.resolve() }

/** Whoever needs the device soon calls this early, so that the first sound is not late. */
function findSoundDevice(): Promise<void> {
  const at = performance.now()
  if (at - asked.at > DEVICE_KNOWN_MS) asked = { at, answer: askForSoundDevice() }
  return asked.answer
}

const loudness = (volume: number): number => (volume / 100) ** 1.5

async function loadSound(context: AudioContext, material: Material): Promise<BoardSound> {
  const load = async (name: string): Promise<Float32Array> => {
    const url = files[`../assets/sounds/${name}.wav`]
    const response = await fetch(url)
    if (!response.ok) throw new Error('Could not load the board sound.')
    const buffer = await context.decodeAudioData(await response.arrayBuffer())
    return buffer.getChannelData(0)
  }
  const takes = (name: string, count: number): Promise<Float32Array[]> =>
    Promise.all(Array.from({ length: count }, (_, i) => load(`${name}-${i + 1}`)))
  if (material === 'wood')
    return woodSound(...(await Promise.all([takes('wood', 6), takes('wood-capture', 3)])))
  return discSound(
    ...(await Promise.all([takes('disc', 3), load('disc-capture'), load('start'), load('end')]))
  )
}

function boardPlayer(context: AudioContext, sound: BoardSound, destination: AudioNode): PlaySound {
  const buffers = new Map<string, AudioBuffer>()
  /** What plays or is about to, and when it starts. */
  const voices = new Map<AudioBufferSourceNode, number>()
  const silence = (source: AudioBufferSourceNode): void => {
    source.stop()
    voices.delete(source)
  }
  let finish = 0
  const count = sound.moves.length
  let variation = Math.floor(Math.random() * count)
  return (cues, delay = 0) => {
    // A result follows the move that led to it. Anything else replaces what is still to come.
    if (cues[0] !== 'end')
      for (const [source, start] of voices) if (start > context.currentTime) silence(source)
    if (!cues.length) return
    // Rotate actual takes instead of repeatedly pitching a single sample.
    variation = (variation + 1 + Math.floor(Math.random() * (count - 1))) % count
    const key = cues.join(',') + variation
    let buffer = buffers.get(key)
    if (!buffer) {
      const pcm = mixLayers(sound.layers(cues, variation), context.sampleRate)
      buffer = context.createBuffer(1, pcm.length, context.sampleRate)
      buffer.getChannelData(0).set(pcm)
      buffers.set(key, buffer)
    }
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(destination)
    const now = context.currentTime + Math.max(0, delay) / 1000
    const start = cues[0] === 'end' ? Math.max(now, finish + sound.pause / 1000) : now
    finish = start + buffer.duration
    if (voices.size >= 2) silence(voices.keys().next().value!)
    voices.set(source, start)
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
  const volumeRef = useRef(soundVolume)

  useEffect(() => {
    if (!enabled || typeof AudioContext === 'undefined') return
    let closed = false
    let context: AudioContext | undefined
    let play: PlaySound | undefined
    let pending: { cues: SoundCue[]; lands: number } | null = null
    let rest: ReturnType<typeof setTimeout> | undefined
    const resume = (): void => {
      if (!context) return
      clearTimeout(rest)
      rest = setTimeout(() => void context?.suspend().catch(() => {}), REST_MS)
      if (context.state === 'suspended') void context.resume().catch(() => {})
    }
    const flush = (): void => {
      if (!play || context?.state !== 'running' || !pending) return
      const delay = pending.lands - performance.now()
      if (delay > -LATEST_MS) play(pending.cues, delay)
      pending = null
    }
    const open = async (): Promise<void> => {
      await findSoundDevice()
      if (closed) return
      context = new AudioContext({ latencyHint: 'interactive' })
      const output = context.createGain()
      output.gain.value = loudness(volumeRef.current)
      output.connect(context.destination)
      outputRef.current = output
      context.onstatechange = flush
      resume()
      const sound = await loadSound(context, material)
      if (closed) return
      play = boardPlayer(context, sound, output)
      flush()
    }
    void open().catch((error) => {
      if (!closed) console.warn('Game sounds unavailable', error)
    })
    window.addEventListener('pointerdown', resume, true)
    window.addEventListener('keydown', resume, true)
    playerRef.current = (cues, delay = 0) => {
      // Only the latest move can wait for decoding or a suspended device, together with the result.
      if (!cues.length) {
        pending = null
        play?.([])
        return
      }
      pending =
        pending && cues[0] === 'end'
          ? { ...pending, cues: [...pending.cues, ...cues] }
          : { cues, lands: performance.now() + delay }
      resume()
      flush()
    }
    return () => {
      closed = true
      playerRef.current = null
      outputRef.current = null
      clearTimeout(rest)
      window.removeEventListener('pointerdown', resume, true)
      window.removeEventListener('keydown', resume, true)
      if (!context) return
      context.onstatechange = null
      void context.close().catch(() => {})
    }
  }, [enabled, material])

  useEffect(() => {
    volumeRef.current = soundVolume
    const output = outputRef.current
    output?.gain.setTargetAtTime(loudness(soundVolume), output.context.currentTime, 0.008)
  }, [soundVolume])

  return useCallback<PlaySound>((cues, delay) => playerRef.current?.(cues, delay), [])
}

/** Holding an arrow key steps through the moves faster than this. They would only rattle. */
const FAST_STEP_MS = 125

export function useGameSounds(c: PlyhouseController): void {
  const { game, mode } = c
  const status =
    !c.ready || c.page !== 'workspace'
      ? 'away'
      : mode === 'analyze'
        ? 'idle'
        : mode === 'match'
          ? c.match.status
          : c.play.status
  const previousRef = useRef<SoundPosition | null>(null)
  const steppedRef = useRef(0)
  const play = useBoardAudio(game.kind ?? 'chess', c.preferences, status !== 'away')
  const soon = status === 'away' && c.preferences.gameSounds
  useEffect(() => {
    if (!soon) return
    // Every way from Home to a board starts with one of these.
    window.addEventListener('pointerdown', findSoundDevice, true)
    window.addEventListener('keydown', findSoundDevice, true)
    return () => {
      window.removeEventListener('pointerdown', findSoundDevice, true)
      window.removeEventListener('keydown', findSoundDevice, true)
    }
  }, [soon])
  useEffect(() => {
    const before = previousRef.current
    previousRef.current = { game, status }
    if (before?.game.currentId !== game.currentId) {
      play([])
      const last = steppedRef.current
      steppedRef.current = performance.now()
      const played = !before?.game.nodes[game.currentId]
      if (!played && steppedRef.current - last < FAST_STEP_MS) return
    }
    if (!c.preferences.gameSounds) return
    const cues = gameSoundCues(before, previousRef.current)
    if (!cues.length) return
    // The board has already started to slide the piece, unless it was dragged there.
    const slide = slideId(game.nodes[game.currentId].uci.slice(2, 4))
    const slides = document.getAnimations().some(({ id }) => id === slide)
    play(cues, slides ? LANDING_MS : 0)
  }, [game, status, play, c.preferences.gameSounds])
}
