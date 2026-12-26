import type { SoundCue } from './game-sounds'

export interface BoardSamples {
  moves: [Float32Array, Float32Array, Float32Array]
  capture: Float32Array
  start: Float32Array
  end: Float32Array
}

/** Use the original landings for ordinary moves. A special move layers the
 * same pieces, with enough space to hear the second piece or the next jump. */
export function boardSound(
  samples: BoardSamples,
  cues: SoundCue[],
  variation: number,
  rate: number
): Float32Array {
  const { moves, capture } = samples
  const first = moves[variation]
  if (cues.length === 1 && cues[0] === 'move') return first
  if (cues.length === 1 && cues[0] === 'capture') return capture
  if (cues.length === 1 && cues[0] === 'start') return samples.start
  if (cues.length === 1 && cues[0] === 'end') return samples.end

  const layers: { clip: Float32Array; offset: number; gain: number }[] = []
  let time = 0
  const add = (clip: Float32Array, delay: number, gain: number): void => {
    time += delay
    layers.push({ clip, offset: Math.round((time * rate) / 1000), gain })
  }
  // Keep long captures legible by spacing up to three extra landings at least 70 ms apart.
  const hops = Math.min(3, cues.filter((cue) => cue === 'jump').length)
  let hop = 0
  // Repeating the same recording within one move sounds like an echo.
  let last = -1
  const land = (take: number, delay: number, gain: number): void => {
    last = take === last ? (take + 1) % moves.length : take
    add(moves[last], delay, gain)
  }
  for (const cue of cues) {
    switch (cue) {
      case 'start':
        add(samples.start, 0, 1)
        break
      case 'move':
        land(variation, 0, 1)
        break
      case 'capture':
        add(capture, 0, 1)
        time += 72
        break
      case 'en-passant':
        land(variation, 0, 0.92)
        land(1, 86, 0.63)
        break
      case 'castle':
        land(0, 0, 1)
        land(2, 126, 0.85)
        break
      case 'jump':
        if (hop < hops) {
          hop++
          land((variation + hop) % moves.length, Math.min(85, 210 / hops), 0.82)
        }
        break
      case 'promote':
        land(2, 116, 0.86)
        break
      case 'check':
        land(1, 104, 0.55)
        break
      case 'end':
        add(samples.end, layers.length ? 150 : 0, 1)
        break
    }
  }
  const output = new Float32Array(
    Math.max(...layers.map(({ clip, offset }) => clip.length + offset))
  )
  for (const { clip, offset, gain } of layers)
    for (let i = 0; i < clip.length; i++) output[offset + i] += gain * clip[i]
  return output
}
