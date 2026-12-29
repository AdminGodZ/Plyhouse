/**
 * The loops of the screenshot reader that take nearly all its time, as WebAssembly with SIMD: several
 * times as fast as the JavaScript in `network.ts`, `image.ts` and `find-board.ts`, which computers
 * without it still use. `scripts/board-reader/kernels.rs` is their source. This file decides where
 * everything lies in memory, and hands out arrays that are views of it.
 */
import type { PictureLoops } from './find-board'
import { BRIGHTNESS, COLORS, coverage, type BoardArea, type Coverage, type Picture } from './image'
import { KERNELS } from './kernels'
import { HEADS, weigh, type NetworkLoops } from './network'

/**
 * 20 MB in pages of 64 KB: 4.4 for the weights of both networks and 14.5 for what one board needs. A
 * picture stays outside, only the row being read is copied, so its size makes no difference. The
 * memory never grows, because that would cut off every array that lies in it.
 */
const PAGES = 320
/** The loops may read and write this many bytes beyond the end of an array. */
const BEYOND = 64

type Kernel = (...values: number[]) => number
interface Kernels extends Record<
  | 'mix'
  | 'filter'
  | 'relu'
  | 'add'
  | 'compare'
  | 'tell'
  | 'scale_row'
  | 'add_row'
  | 'sum_up'
  | 'find_corners'
  | 'search',
  Kernel
> {
  /** Where the memory that the module itself needs ends. */
  __heap_base: WebAssembly.Global
}

function load(): { kernels: Kernels; memory: ArrayBuffer } | undefined {
  try {
    const memory = new WebAssembly.Memory({ initial: PAGES, maximum: PAGES })
    const module = new WebAssembly.Module(Uint8Array.from(atob(KERNELS), (c) => c.charCodeAt(0)))
    const { exports } = new WebAssembly.Instance(module, { env: { memory } })
    return { kernels: exports as unknown as Kernels, memory: memory.buffer as ArrayBuffer }
  } catch {
    // No WebAssembly, an old processor without SIMD, not enough memory, or a policy against it.
    return undefined
  }
}

/** Undefined where the computer can't run them. */
export function startSimd(): (NetworkLoops & PictureLoops) | undefined {
  const loaded = load()
  if (!loaded) return undefined
  const { kernels, memory } = loaded
  const bytes = new Uint8Array(memory)
  const words = new Uint32Array(memory)
  const doubles = new Float64Array(memory)

  let free = kernels.__heap_base.value as number
  /** Everything from here on belongs to the board or picture being read, and is used again. */
  let kept = free
  const take = (size: number): number => {
    const at = free
    free = Math.ceil((at + size + BEYOND) / 64) * 64
    if (free > memory.byteLength) throw new Error('The screenshot reader ran out of memory.')
    return at
  }
  const floats = (length: number): Float32Array =>
    new Float32Array(memory, take(length * 4), length)

  /** For every two new pixels, `Covered` in the kernels. Counts old pixels from `from` on. */
  function writeCovered({ first, weights, each }: Coverage, from: number): number {
    const size = 80
    const start = take(Math.ceil(first.length / 2) * size)
    // With an odd number of pixels, the last one is there twice.
    for (let i = 0; i < first.length + (first.length % 2); i++) {
      const x = Math.min(i, first.length - 1)
      const own = weights.subarray(x * each, (x + 1) * each)
      const last = Math.max(
        0,
        own.findLastIndex((weight) => weight > 0)
      )
      const at = start + (i >> 1) * size
      const [pixel, weight] = [at / 4 + (i % 2), (at + 32) / 8 + (i % 2)]
      words[pixel] = first[x] - from
      words[pixel + 2] = Math.max(0, last - 1)
      words[pixel + 4] = first[x] - from + last
      doubles[weight] = own[0]
      doubles[weight + 2] = last > 1 ? own[1] : 0
      doubles[weight + 4] = last > 0 ? own[last] : 0
    }
    return start
  }

  /** The same as `scale` in `image.ts`. Returns where the planes lie. */
  function scale(
    { width: across, height: down, data }: Picture,
    area: BoardArea,
    width: number,
    height: number,
    mixes: number[][]
  ): number {
    const columns = coverage(area.left, area.width, width)
    const rows = coverage(area.top, area.height, height)
    const planes = floats(width * height * mixes.length).fill(0).byteOffset
    // The old pixels that count, from the first to the last, also those beyond the picture.
    const from = columns.first[0]
    const length = columns.first[width - 1] + columns.each - from
    const pixels = take(length * 4)
    const covered = writeCovered(columns, from)
    const plane = width + (width % 2)
    const line = take(plane * 3 * 4)

    // Which of them lie in the picture. The others repeat its edge.
    const start = Math.min(length, Math.max(0, -from))
    const end = Math.max(start, Math.min(length, across - from))
    function copyRow(row: number): void {
      const copy = (pixel: number, to: number, count: number): void => {
        const at = (row * across + pixel) * 4
        bytes.set(data.subarray(at, at + count * 4), pixels + to * 4)
      }
      const repeat = (pixel: number, to: number, until: number): void => {
        if (to === until) return
        copy(pixel, to, 1)
        words.fill(words[pixels / 4 + to], pixels / 4 + to, pixels / 4 + until)
      }
      repeat(0, 0, start)
      copy(from + start, start, end - start)
      repeat(across - 1, end, length)
    }

    let lineOf = -1
    for (let y = 0; y < height; y++)
      for (let k = 0; k < rows.each; k++) {
        const share = rows.weights[y * rows.each + k] / 255
        if (share <= 0) continue
        const row = Math.min(down - 1, Math.max(0, rows.first[y] + k))
        if (row !== lineOf) {
          lineOf = row
          copyRow(row)
          kernels.scale_row(pixels, covered, plane, line)
        }
        mixes.forEach(([red, green, blue], mix) => {
          const to = planes + (mix * height + y) * width * 4
          kernels.add_row(line, plane, to, width, red, green, blue, share)
        })
      }
    return planes
  }

  return {
    keep(layer) {
      free = kept
      const { inputs, outputs, size, weights } = layer
      // `mix` works out four outputs at a time, so their weights for one input lie together.
      const all = Math.ceil(outputs / 4) * 4
      const bias = floats(all).fill(0)
      bias.set(layer.bias)
      const packed = floats(size === 1 ? all * inputs : weights.length).fill(0)
      if (size === 1)
        for (let output = 0; output < outputs; output++)
          for (let input = 0; input < inputs; input++)
            packed[(output - (output % 4)) * inputs + input * 4 + (output % 4)] =
              weights[output * inputs + input]
      else packed.set(weights)
      kept = free
      return { ...layer, weights: packed, bias }
    },
    start(length) {
      free = kept
      return floats(length)
    },
    floats,
    filter({ inputs, outputs, stride, groups, weights, bias }, input, side) {
      const framed = take((side + 2) ** 2 * 4)
      const output = floats(outputs * (side / stride) ** 2)
      kernels.filter(
        ...[input, output, weights, bias].map((array) => array.byteOffset),
        ...[framed, inputs, outputs, side, stride, groups === 1 ? 0 : 1]
      )
      return output
    },
    mix({ inputs, outputs, weights, bias }, input) {
      const pixels = input.length / inputs
      const block = take(inputs * 8 * 4)
      const output = floats(Math.ceil(outputs / 4) * 4 * pixels)
      kernels.mix(
        ...[input, output, weights, bias].map((array) => array.byteOffset),
        ...[block, inputs, outputs, pixels]
      )
      return output.subarray(0, outputs * pixels)
    },
    relu(values) {
      kernels.relu(values.byteOffset, values.length)
      return values
    },
    add(values, more) {
      kernels.add(values.byteOffset, more.byteOffset, values.length)
      return values
    },
    attend(look, key) {
      const size = HEADS * key * 64
      const heard = floats(size)
      const near = floats(64 * 64)
      for (let first = 0; first < size; first += key * 64) {
        const [asked, offered, told] = [0, 1, 2].map(
          (i) => look.byteOffset + (i * size + first) * 4
        )
        kernels.compare(asked, offered, near.byteOffset, key)
        for (let square = 0; square < 64; square++) {
          const row = near.subarray(square * 64, (square + 1) * 64)
          const sum = weigh(row, key)
          for (let other = 0; other < 64; other++) row[other] /= sum
        }
        kernels.tell(near.byteOffset, told, heard.byteOffset + first * 4, key)
      }
      return heard
    },
    cut(picture, area, size) {
      free = kept
      const planes = scale(picture, area, size, size, COLORS)
      // A copy, since the memory is used again before both networks have seen it.
      return new Float32Array(memory, planes, size * size * 3).slice()
    },
    sum(picture, area, width, height) {
      free = kept
      const length = (width + 1) * (height + 1)
      const sums = take(length * 8)
      kernels.sum_up(scale(picture, area, width, height, BRIGHTNESS), sums, width, height)
      return new Float64Array(memory, sums, length)
    },
    search({ sums, width, height }, reaches, least) {
      const before = free
      const corners = take(width * height * 4)
      const steps = take(width * height * 2)
      const rows = take(width * height * 2)
      const reach = take(7 * 4)
      const score = take(8)
      kernels.find_corners(sums.byteOffset, corners, steps, width, height)
      const found = reaches.map((offsets) => {
        words.set(offsets, reach / 4)
        const at = kernels.search(corners, steps, rows, width, height, reach, least, score)
        return at < 0 ? null : { at, score: doubles[score / 8] }
      })
      free = before
      return found
    }
  }
}
