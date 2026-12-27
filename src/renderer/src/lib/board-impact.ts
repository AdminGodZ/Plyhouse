import type { SoundCue } from './game-sounds'

/** What a board sounds like: takes of a landing, takes of a capture, and how they combine. */
export interface BoardSound {
  moves: Float32Array[]
  captures: Float32Array[]
  /** The layers of a move, start or result. `variation` picks the takes. */
  layers: (cues: SoundCue[], variation: number) => Layer[]
  /** Milliseconds between the end of the last move and the sound of the result. */
  pause: number
}

interface Layer {
  clip: Float32Array
  /** Milliseconds after the first landing. */
  at: number
  gain: number
}

/**
 * Wooden chess pieces, set down softly: one touch for each piece that lands. A capture and a check
 * land a little more firmly. The start and the end are two quiet touches.
 */
export function woodSound(moves: Float32Array[], captures: Float32Array[]): BoardSound {
  return {
    moves,
    captures,
    pause: 100,
    layers: (cues, variation) => {
      const layers: Layer[] = []
      let time = 0
      let take = variation
      const add = (clips: Float32Array[], delay: number, gain: number): void => {
        time += delay
        // The next take each time: the same recording twice in one move sounds like an echo.
        layers.push({ clip: clips[take++ % clips.length], at: time, gain })
      }
      const jumps = cues.filter((cue) => cue === 'jump').length
      for (const cue of cues) {
        switch (cue) {
          case 'move':
            if (cues.includes('check')) add(captures, 0, 0.9)
            else add(moves, 0, 1)
            break
          case 'capture':
          case 'en-passant':
            add(captures, 0, 1)
            break
          case 'jump':
            if (layers.length < 4) add(captures, jumps > 1 ? 110 : 150, 0.84)
            break
          case 'castle':
            add(moves, 0, 1)
            add(moves, 140, 0.75)
            break
          case 'promote':
            add(moves, 150, 0.75)
            break
          case 'start':
            add(moves, 0, 0.9)
            add(moves, 160, 0.7)
            break
          case 'end':
            add(captures, layers.length ? 260 : 0, 0.8)
            add(moves, 210, 0.56)
            break
        }
      }
      return layers
    }
  }
}

/** Checkers discs: a special move layers the same landings, far enough apart to hear each one. */
export function discSound(
  moves: Float32Array[],
  capture: Float32Array,
  start: Float32Array,
  end: Float32Array
): BoardSound {
  return {
    moves,
    captures: [capture],
    pause: -60,
    layers: (cues, variation) => {
      const layers: Layer[] = []
      let time = 0
      const add = (clip: Float32Array, delay: number, gain: number): void => {
        time += delay
        layers.push({ clip, at: time, gain })
      }
      // Keep long captures legible by spacing up to three extra landings at least 70 ms apart.
      const hops = Math.min(3, cues.filter((cue) => cue === 'jump').length)
      let hop = 0
      // Repeating the same recording within one move sounds like an echo.
      let last = -1
      const land = (take: number, delay: number, gain: number): void => {
        last = (take === last ? take + 1 : take) % moves.length
        add(moves[last], delay, gain)
      }
      for (const cue of cues) {
        switch (cue) {
          case 'start':
            add(start, 0, 1)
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
            add(end, layers.length ? 150 : 0, 1)
            break
        }
      }
      return layers
    }
  }
}

/** Everything a move plays, in one clip. */
export function mixLayers(layers: Layer[], rate: number): Float32Array {
  const placed = layers.map(({ clip, at, gain }) => ({
    clip,
    gain,
    offset: Math.round((at * rate) / 1000)
  }))
  const output = new Float32Array(
    Math.max(...placed.map(({ clip, offset }) => clip.length + offset))
  )
  for (const { clip, offset, gain } of placed)
    for (let i = 0; i < clip.length; i++) output[offset + i] += gain * clip[i]
  return output
}
