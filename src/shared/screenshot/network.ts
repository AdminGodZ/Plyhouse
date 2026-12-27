/**
 * Runs the small neural networks that name the piece on every square, one for chess and one for
 * checkers. They see the whole board at 32 pixels a square and were trained on boards drawn by
 * `scripts/board-reader`. Plain arithmetic on arrays, so it needs no runtime, no graphics card and
 * no connection.
 */

/** One convolution: `groups` is 1, or the number of channels when each has its own filter. */
interface Layer {
  inputs: number
  outputs: number
  size: number
  stride: number
  groups: number
  weights: Float32Array
  bias: Float32Array
}
/** Lets every square look at all others, so that pieces can be told apart by comparison. */
interface Comparison {
  lookNorm: Norm
  /** What a square asks for, what it offers and what it tells. */
  look: Layer
  found: Layer
  thinkNorm: Norm
  think: Layer
  thought: Layer
}
interface Norm {
  scale: Float32Array
  bias: Float32Array
}
/** The size of a network. The training script has the same numbers. */
export interface Shape {
  stem: number
  /** Channels and stride of each block. */
  blocks: [number, number][]
  key: number
  hidden: number
  /** What can stand on a square, nothing included. */
  pieces: number
  /** Answers for the whole board. */
  whole: number
}
export interface Network {
  shape: Shape
  stem: Layer
  /** Pairs of a filter for each channel and a mix of all channels. */
  blocks: [Layer, Layer][]
  comparisons: Comparison[]
  squares: Layer
  edge: Layer
  /** For each answer one number for each of the 8 × 64 edge features, then the biases. */
  side: Float32Array
}
export interface Reading {
  /**
   * The scores for each of the 64 squares, from the top left. In chess 13: empty, white PNBRQK, black
   * pnbrqk. In checkers 5: empty, black man and king, white man and king; Black is the darker colour.
   */
  pieces: Float32Array
  /** Above 0 where the square is coloured: in chess as part of the last move, in checkers at all. */
  moved: Float32Array
  /** Above 0 where something solid covers most of the square: an emote, or a camera's picture. */
  hidden: Float32Array
  /** Above 0 when the coordinates say that Black sits at the bottom. */
  blackBelow: number
  /** Only from the checkers network: above 0 when the board shows checkers and not chess. */
  isCheckers?: number
}

export const BOARD_PIXELS = 256
export const PIECES = ' PNBRQKpnbrqk'
const EDGE = 8
const COMPARISONS = 2
const HEADS = 4

export const CHESS: Shape = {
  stem: 24,
  // prettier-ignore
  blocks: [
    [40, 1], [72, 2], [72, 1], [112, 2], [112, 1], [112, 1],
    [176, 2], [176, 1], [176, 1], [224, 2], [224, 1], [224, 1]
  ],
  key: 32,
  hidden: 256,
  pieces: PIECES.length,
  whole: 1
}
/** Two kinds of disc are easier to tell apart than twelve chess pieces, so this one is smaller. */
export const CHECKERS: Shape = {
  stem: 16,
  // prettier-ignore
  blocks: [
    [24, 1], [48, 2], [48, 1], [80, 2], [80, 1], [80, 1],
    [128, 2], [128, 1], [160, 2], [160, 1]
  ],
  key: 16,
  hidden: 128,
  pieces: 5,
  whole: 2
}

/**
 * Weights are signed bytes with one scale for each output. Every layer is stored as its scales, its
 * biases (both 32-bit floats) and its bytes.
 */
export function readNetwork(base64: string, shape = CHESS): Network {
  const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  let at = 0
  const floats = (count: number): Float32Array => {
    const values = new Float32Array(count)
    for (let i = 0; i < count; i++, at += 4) values[i] = view.getFloat32(at, true)
    return values
  }
  const layer = (inputs: number, outputs: number, size: number, stride = 1, groups = 1): Layer => {
    const scales = floats(outputs)
    const bias = floats(outputs)
    const each = (inputs / groups) * size * size
    const weights = new Float32Array(outputs * each)
    for (let i = 0; i < weights.length; i++)
      weights[i] = view.getInt8(at++) * scales[Math.floor(i / each)]
    return { inputs, outputs, size, stride, groups, weights, bias }
  }
  const stem = layer(3, shape.stem, 3, 2)
  let channels = shape.stem
  const blocks = shape.blocks.map(([outputs, stride]): [Layer, Layer] => {
    const pair: [Layer, Layer] = [
      layer(channels, channels, 3, stride, channels),
      layer(channels, outputs, 1)
    ]
    channels = outputs
    return pair
  })
  const norm = (): Norm => ({ scale: floats(channels), bias: floats(channels) })
  const comparisons = Array.from({ length: COMPARISONS }, () => ({
    lookNorm: norm(),
    look: layer(channels, 3 * HEADS * shape.key, 1),
    found: layer(HEADS * shape.key, channels, 1),
    thinkNorm: norm(),
    think: layer(channels, shape.hidden, 1),
    thought: layer(shape.hidden, channels, 1)
  }))
  const squares = layer(channels, shape.pieces + 2, 1)
  const edge = layer(channels, EDGE, 1)
  const side = floats((EDGE * 64 + 1) * shape.whole)
  if (at !== bytes.length) throw new Error('The board reader is damaged.')
  return { shape, stem, blocks, comparisons, squares, edge, side }
}

/** Adds up a layer over a square input `side` pixels wide, zero beyond its edges. */
function convolve(layer: Layer, input: Float32Array, side: number, relu: boolean): Float32Array {
  const { inputs, outputs, size, stride, groups, weights, bias } = layer
  const pad = (size - 1) / 2
  const out = side / stride
  const output = new Float32Array(outputs * out * out)
  let next = 0
  for (let o = 0; o < outputs; o++) {
    const plane = output.subarray(o * out * out, (o + 1) * out * out).fill(bias[o])
    for (let i = groups === 1 ? 0 : o; i < (groups === 1 ? inputs : o + 1); i++) {
      const source = input.subarray(i * side * side, (i + 1) * side * side)
      for (let dy = -pad; dy <= pad; dy++)
        for (let dx = -pad; dx <= pad; dx++) {
          const weight = weights[next++]
          if (weight === 0) continue
          const firstX = dx < 0 ? Math.ceil(-dx / stride) : 0
          const lastX = Math.min(out - 1, Math.floor((side - 1 - dx) / stride))
          for (let y = dy < 0 ? Math.ceil(-dy / stride) : 0; y < out; y++) {
            const row = y * stride + dy
            if (row >= side) break
            let from = row * side + firstX * stride + dx
            for (let to = y * out + firstX; to <= y * out + lastX; to++, from += stride)
              plane[to] += weight * source[from]
          }
        }
    }
    if (relu) for (let i = 0; i < plane.length; i++) if (plane[i] < 0) plane[i] = 0
  }
  return output
}

/** Evens out each square's values. Like everywhere here, the values of one channel lie together. */
function normalize({ scale, bias }: Norm, values: Float32Array): Float32Array {
  const channels = scale.length
  const output = new Float32Array(values.length)
  for (let square = 0; square < 64; square++) {
    let sum = 0
    let squared = 0
    for (let at = square; at < values.length; at += 64) {
      sum += values[at]
      squared += values[at] * values[at]
    }
    const mean = sum / channels
    const spread = Math.sqrt(squared / channels - mean * mean + 1e-5)
    for (let channel = 0; channel < channels; channel++) {
      const at = channel * 64 + square
      output[at] = ((values[at] - mean) / spread) * scale[channel] + bias[channel]
    }
  }
  return output
}

const add = (values: Float32Array, more: Float32Array): Float32Array =>
  values.map((value, i) => value + more[i])

function compare(layers: Comparison, values: Float32Array, key: number): Float32Array {
  const look = convolve(layers.look, normalize(layers.lookNorm, values), 8, false)
  const size = HEADS * key * 64
  const told = new Float32Array(size)
  const near = new Float32Array(64)
  for (let head = 0; head < HEADS; head++)
    for (let square = 0; square < 64; square++) {
      const first = head * key * 64
      const last = first + key * 64
      near.fill(0)
      for (let at = first; at < last; at += 64)
        for (let other = 0; other < 64; other++)
          near[other] += look[at + square] * look[size + at + other]
      const most = Math.max(...near)
      let sum = 0
      for (let other = 0; other < 64; other++)
        sum += near[other] = Math.exp((near[other] - most) / Math.sqrt(key))
      for (let at = first; at < last; at += 64) {
        let value = 0
        for (let other = 0; other < 64; other++) value += near[other] * look[2 * size + at + other]
        told[at + square] = value / sum
      }
    }
  const wiser = add(values, convolve(layers.found, told, 8, false))
  const thought = convolve(layers.think, normalize(layers.thinkNorm, wiser), 8, true)
  return add(wiser, convolve(layers.thought, thought, 8, false))
}

/** Reads a board from three planes of 0–1 values, `BOARD_PIXELS` wide. */
export function readBoard(network: Network, colors: Float32Array): Reading {
  const { key, pieces: kinds, whole } = network.shape
  let values: Float32Array = Float32Array.from(colors, (value) => (value - 0.5) * 4)
  let side = BOARD_PIXELS
  values = convolve(network.stem, values, side, true)
  side /= network.stem.stride
  for (const [filter, mix] of network.blocks) {
    const result = convolve(mix, convolve(filter, values, side, true), side / filter.stride, true)
    // Blocks that keep their shape only learn what to add.
    const adds = filter.stride === 1 && mix.outputs === filter.inputs
    values = adds ? add(values, result) : result
    side /= filter.stride
  }
  const edge = convolve(network.edge, values, side, true)
  for (const layers of network.comparisons) values = compare(layers, values, key)
  const squares = convolve(network.squares, values, side, false)
  const pieces = new Float32Array(64 * kinds)
  for (let square = 0; square < 64; square++)
    for (let piece = 0; piece < kinds; piece++)
      pieces[square * kinds + piece] = squares[piece * 64 + square]
  const [blackBelow, isCheckers] = Array.from({ length: whole }, (_, answer) => {
    let sum = network.side[whole * edge.length + answer]
    for (let i = 0; i < edge.length; i++) sum += edge[i] * network.side[answer * edge.length + i]
    return sum
  })
  const [moved, hidden] = [0, 1].map((extra) =>
    squares.slice((kinds + extra) * 64, (kinds + extra + 1) * 64)
  )
  return { pieces, moved, hidden, blackBelow, isCheckers }
}
