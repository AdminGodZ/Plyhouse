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
  const jumpCount = cues.filter((cue) => cue === 'jump').length
  let next = variation
  for (const cue of cues) {
    switch (cue) {
      case 'start':
        add(samples.start, 0, 1)
        break
      case 'move':
        add(first, 0, 1)
        break
      case 'capture':
        add(capture, 0, 1)
        time += 72
        break
      case 'en-passant':
        add(first, 0, 0.92)
        add(moves[1], 86, 0.63)
        break
      case 'castle':
        add(moves[0], 0, 1)
        add(moves[2], 126, 0.85)
        break
      case 'jump':
        next = (next + 1) % moves.length
        add(moves[next], Math.min(85, 210 / jumpCount), 0.82)
        break
      case 'promote':
        add(moves[2], 116, 0.86)
        break
      case 'check':
        add(moves[0], 104, 0.55)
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
