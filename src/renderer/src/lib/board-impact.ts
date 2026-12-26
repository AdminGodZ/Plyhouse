import type { GameKind } from '../../../shared/types'
import type { SoundCue } from './game-sounds'

interface Impact {
  ms: number
  edge: boolean
  weight: number
  pitch: number
}

/** Contact at the rim is brighter and shorter than the base settling on the board. */
function impacts(cues: SoundCue[]): Impact[] {
  const hits: Impact[] = []
  let ms = 0
  const tap = (delay: number, edge: boolean, weight: number, pitch: number): void => {
    ms += delay
    hits.push({ ms, edge, weight, pitch })
  }
  const jumps = cues.filter((cue) => cue === 'jump').length
  for (const cue of cues) {
    switch (cue) {
      case 'start':
        tap(0, true, 0.44, 0.94)
        tap(47, false, 0.61, 1.1)
        break
      case 'move':
        tap(0, false, 0.8, 1)
        break
      case 'capture':
        tap(0, true, 0.94, 1.03)
        tap(34, false, 1, 0.93)
        break
      case 'en-passant':
        tap(0, false, 0.96, 0.97)
        tap(52, true, 0.82, 1.07)
        break
      case 'jump':
        // Even a long king circuit should finish before the next engine move.
        tap(Math.min(62, 146 / jumps), false, 0.84, hits.length % 2 ? 0.95 : 1.08)
        break
      case 'castle':
        tap(0, false, 0.96, 0.88)
        tap(83, false, 0.8, 1.04)
        break
      case 'promote':
        tap(73, true, 0.8, 0.87)
        tap(19, false, 0.52, 1.16)
        break
      case 'check':
        tap(82, true, 0.76, 1.26)
        break
      case 'end':
        tap(hits.length ? 110 : 0, false, 0.95, 0.76)
        tap(28, true, 0.54, 0.75)
        break
    }
  }
  return hits
}

// Inharmonic resonances of the board and piece. Each tuple gives Hz, decay in ms and weight.
type Mode = [number, number, number]
const board: Mode[] = [
  [183, 19, 0.42],
  [307, 15, -0.53],
  [491, 12, 0.46],
  [729, 9, 0.24]
]
const base: Mode[] = [
  [926, 8, -0.37],
  [1388, 5.5, 0.28],
  [2123, 4, 0.21],
  [3609, 2.3, -0.15]
]
const rim: Mode[] = [
  [781, 10, 0.39],
  [1539, 8, -0.52],
  [2377, 6, 0.53],
  [3323, 5, -0.26],
  [4820, 3, 0.22]
]

/** Render a short mono sample once. A damped resonator needs only two previous samples,
 * keeping the expensive trigonometry out of the audio loop. */
export function renderBoardSound(kind: GameKind, cues: SoundCue[], rate: number): Float32Array {
  const hits = impacts(cues)
  const samples = new Float32Array(Math.ceil(((hits.at(-1)!.ms + 120) * rate) / 1000))
  const disc = kind === 'checkers'
  for (const { ms, weight, pitch, edge } of hits) {
    const start = Math.floor((ms * rate) / 1000)
    const ring = (modes: Mode[], gain: number, tuning: number): void => {
      for (const [hz, decay, amplitude] of modes) {
        const angle = (2 * Math.PI * hz * tuning) / rate
        const damping = Math.exp(-1000 / (rate * decay))
        const a = 2 * damping * Math.cos(angle)
        const b = damping * damping
        let previous = 0
        let current = Math.sin(angle) * amplitude * gain * weight
        const end = Math.min(samples.length, start + Math.ceil(rate * decay * 0.007))
        for (let i = start + 1; i < end; i++) {
          samples[i] += current
          const next = a * current - b * previous
          previous = current
          current = next
        }
      }
    }
    // Lighter discs excite less of the board and carry more high-frequency edge noise.
    ring(board, (edge ? 0.34 : 1) * (disc ? 0.73 : 1), pitch)
    ring(edge ? rim : base, disc ? 1.18 : 1, pitch * (disc ? 1.21 : 1))

    // Short filtered grain at contact and a quieter rebound as the base settles.
    let seed = 7297 + start
    let grain = 0
    let envelope = 1
    const fall = Math.exp(-1 / (rate * (edge ? 0.0024 : 0.0037)))
    const rebound = Math.round(rate * (edge ? 0.0028 : 0.0053))
    for (let i = 1; i < rate * 0.03; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      grain += (seed / 2147483648 - 1 - grain) * (edge ? 0.73 : 0.48)
      samples[start + i] += grain * envelope * weight * (edge ? 1.12 : 0.76)
      if (i === rebound) envelope += 0.27
      envelope *= fall
    }
  }
  // Very short early reflections soften the dry impact. Mix backwards so they don't feed back.
  const near = Math.round(rate * 0.0087)
  const far = Math.round(rate * 0.0173)
  for (let i = samples.length - 1; i >= near; i--)
    samples[i] += 0.11 * samples[i - near] - (i >= far ? 0.06 * samples[i - far] : 0)
  // Leave headroom for quick replies. Fade the last few milliseconds to zero.
  const fade = rate * 0.005
  for (let i = 0; i < samples.length; i++)
    samples[i] *= 0.21 * Math.min(1, (samples.length - 1 - i) / fade)
  return samples
}
