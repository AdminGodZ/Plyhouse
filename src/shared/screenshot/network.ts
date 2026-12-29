/**
 * Runs the small neural networks that name the piece on every square, one for chess and one for
 * checkers. They see the whole board at 32 pixels a square and were trained on boards drawn by
 * `scripts/board-reader`. Plain arithmetic on arrays, so it needs no runtime, no graphics card and
 * no connection.
 */

/** One convolution: `groups` is 1, or the number of channels when each has its own filter. */
export interface Layer {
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
/**
 * The loops that take nearly all the time. The ones here are plain JavaScript and work everywhere.
 * `simd.ts` has faster ones that come to the same scores, but for rounding.
 */
export interface NetworkLoops {
  /** Puts the weights of a layer where and how the loops want them. */
  keep: (layer: Layer) => Layer
  /** Room for a new board. All that the loops returned for the last one may be used again. */
  start: (length: number) => Float32Array
  floats: (length: number) => Float32Array
  /** Slides filters of 3 × 3 over a square input `side` pixels wide, zero beyond its edges. */
  filter: (layer: Layer, input: Float32Array, side: number) => Float32Array
  /** Mixes all channels of each pixel. */
  mix: (layer: Layer, input: Float32Array) => Float32Array
  /** Turns everything below zero into zero, in place. */
  relu: (values: Float32Array) => Float32Array
  /** May put the sum in place of `values`. */
  add: (values: Float32Array, more: Float32Array) => Float32Array
  /** What each square hears from all others, by what `Comparison.look` made of them. */
  attend: (look: Float32Array, key: number) => Float32Array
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
  loops: NetworkLoops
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
export const HEADS = 4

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
export function readNetwork(base64: string, shape = CHESS, loops = PLAIN): Network {
  const text = atob(base64)
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = text.charCodeAt(i)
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
    for (let output = 0, i = 0; output < outputs; output++)
      for (const last = i + each; i < last; i++) weights[i] = view.getInt8(at++) * scales[output]
    return loops.keep({ inputs, outputs, size, stride, groups, weights, bias })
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
  return { shape, loops, stem, blocks, comparisons, squares, edge, side }
}

function relu(values: Float32Array): Float32Array {
  for (let i = 0; i < values.length; i++) if (values[i] < 0) values[i] = 0
  return values
}

function filter(layer: Layer, input: Float32Array, side: number): Float32Array {
  const { inputs, outputs, stride, groups, weights, bias } = layer
  const out = side / stride
  const output = new Float32Array(outputs * out * out)
  for (let o = 0; o < outputs; o++) output.fill(bias[o], o * out * out, (o + 1) * out * out)
  // A frame of zeros around each channel, so that no pixel needs to know whether it is at an edge.
  const wide = side + 2
  const framed = new Float32Array(wide * wide)
  for (let i = 0; i < inputs; i++) {
    for (let y = 0; y < side; y++)
      framed.set(
        input.subarray((i * side + y) * side, (i * side + y + 1) * side),
        (y + 1) * wide + 1
      )
    for (let o = groups === 1 ? 0 : i; o < (groups === 1 ? outputs : i + 1); o++) {
      const first = (groups === 1 ? o * inputs + i : i) * 9
      const [a, b, c, d, e, f, g, h, k] = weights.subarray(first, first + 9)
      let to = o * out * out
      for (let y = 0; y < out; y++) {
        let above = y * stride * wide
        for (let x = 0; x < out; x++, to++, above += stride) {
          const here = above + wide
          const below = here + wide
          output[to] +=
            a * framed[above] +
            b * framed[above + 1] +
            c * framed[above + 2] +
            d * framed[here] +
            e * framed[here + 1] +
            f * framed[here + 2] +
            g * framed[below] +
            h * framed[below + 1] +
            k * framed[below + 2]
        }
      }
    }
  }
  return relu(output)
}

/** This is most of the work, so it adds up four channels at a time. Every layer has a multiple of that. */
function mix({ inputs, outputs, weights, bias }: Layer, input: Float32Array): Float32Array {
  const pixels = input.length / inputs
  const output = new Float32Array(outputs * pixels)
  for (let o = 0; o < outputs; o++) {
    const first = o * pixels
    const last = first + pixels
    output.fill(bias[o], first, last)
    for (let i = 0; i < inputs; i += 4) {
      const [a, b, c, d] = weights.subarray(o * inputs + i, o * inputs + i + 4)
      let one = i * pixels
      let two = one + pixels
      let three = two + pixels
      let four = three + pixels
      for (let to = first; to < last; to++)
        output[to] += a * input[one++] + b * input[two++] + c * input[three++] + d * input[four++]
    }
  }
  return output
}

/** Evens out each square's values. Like everywhere here, the values of one channel lie together. */
function normalize(
  { scale, bias }: Norm,
  values: Float32Array,
  output: Float32Array
): Float32Array {
  const channels = scale.length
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

/** Turns how near the other squares are into how much each one counts. Returns the sum of that. */
export function weigh(near: Float32Array, key: number): number {
  const most = Math.max(...near)
  let sum = 0
  for (let other = 0; other < 64; other++)
    sum += near[other] = Math.exp((near[other] - most) / Math.sqrt(key))
  return sum
}

function attend(look: Float32Array, key: number): Float32Array {
  const size = HEADS * key * 64
  const heard = new Float32Array(size)
  const near = new Float32Array(64)
  for (let head = 0; head < HEADS; head++)
    for (let square = 0; square < 64; square++) {
      const first = head * key * 64
      const last = first + key * 64
      near.fill(0)
      for (let at = first; at < last; at += 64)
        for (let other = 0; other < 64; other++)
          near[other] += look[at + square] * look[size + at + other]
      const sum = weigh(near, key)
      for (let at = first; at < last; at += 64) {
        let value = 0
        for (let other = 0; other < 64; other++) value += near[other] * look[2 * size + at + other]
        heard[at + square] = value / sum
      }
    }
  return heard
}

const floats = (length: number): Float32Array => new Float32Array(length)
const PLAIN: NetworkLoops = {
  keep: (layer) => layer,
  start: floats,
  floats,
  filter,
  mix,
  relu,
  add,
  attend
}

function compare(
  layers: Comparison,
  values: Float32Array,
  key: number,
  { floats, mix, relu, add, attend }: NetworkLoops
): Float32Array {
  const even = (norm: Norm, values: Float32Array): Float32Array =>
    normalize(norm, values, floats(values.length))
  const heard = attend(mix(layers.look, even(layers.lookNorm, values)), key)
  const wiser = add(values, mix(layers.found, heard))
  const thought = relu(mix(layers.think, even(layers.thinkNorm, wiser)))
  return add(wiser, mix(layers.thought, thought))
}

/** Reads a board from three planes of 0–1 values, `BOARD_PIXELS` wide. */
export function readBoard(network: Network, colors: Float32Array): Reading {
  const { key, pieces: kinds, whole } = network.shape
  const { loops } = network
  const { filter, mix, relu, add } = loops
  let values = loops.start(colors.length)
  for (let i = 0; i < colors.length; i++) values[i] = (colors[i] - 0.5) * 4
  let side = BOARD_PIXELS
  values = filter(network.stem, values, side)
  side /= network.stem.stride
  for (const [each, all] of network.blocks) {
    const result = relu(mix(all, filter(each, values, side)))
    // Blocks that keep their shape only learn what to add.
    const adds = each.stride === 1 && all.outputs === each.inputs
    values = adds ? add(values, result) : result
    side /= each.stride
  }
  const edge = relu(mix(network.edge, values))
  for (const layers of network.comparisons) values = compare(layers, values, key, loops)
  const squares = mix(network.squares, values)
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
