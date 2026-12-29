/** A picture as a canvas gives it: rows of red, green, blue and alpha bytes. */
export interface Picture {
  width: number
  height: number
  data: Uint8ClampedArray | Uint8Array
}

/** Where the board lies in the picture. Its edges can lie outside a tightly cut picture. */
export interface BoardArea {
  left: number
  top: number
  width: number
  height: number
}

/** For every new pixel: the first old pixel it covers, and how much each one from there counts. */
export interface Coverage {
  first: Int32Array
  /** `each` weights for every new pixel. */
  weights: Float32Array
  each: number
}
export function coverage(from: number, length: number, size: number): Coverage {
  const step = length / size
  const each = step <= 1 ? 2 : Math.ceil(step) + 1
  const first = new Int32Array(size)
  const weights = new Float32Array(size * each)
  for (let i = 0; i < size; i++) {
    if (step <= 1) {
      const center = from + (i + 0.5) * step - 0.5
      first[i] = Math.floor(center)
      weights[i * each + 1] = center - first[i]
      weights[i * each] = 1 - weights[i * each + 1]
    } else {
      const start = from + i * step
      first[i] = Math.floor(start)
      for (let k = 0; k < each; k++) {
        const covered = Math.min(start + step, first[i] + k + 1) - Math.max(start, first[i] + k)
        weights[i * each + k] = Math.max(0, covered) / step
      }
    }
  }
  return { first, weights, each }
}

export const COLORS = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1]
]
export const BRIGHTNESS = [[0.299, 0.587, 0.114]]

/** One plane of 0–1 values for each mix of red, green and blue. */
function scale(
  { width: across, height: down, data }: Picture,
  area: BoardArea,
  width: number,
  height: number,
  mixes: number[][]
): Float32Array {
  const columns = coverage(area.left, area.width, width)
  const rows = coverage(area.top, area.height, height)
  const plane = width * height
  const result = new Float32Array(plane * mixes.length)
  const line = new Float32Array(width * 3)
  let lineOf = -1
  for (let y = 0; y < height; y++)
    for (let k = 0; k < rows.each; k++) {
      const share = rows.weights[y * rows.each + k] / 255
      if (share <= 0) continue
      // Pixels beyond the picture repeat its edge.
      const row = Math.min(down - 1, Math.max(0, rows.first[y] + k))
      if (row !== lineOf) {
        lineOf = row
        const start = row * across
        for (let x = 0; x < width; x++) {
          let red = 0
          let green = 0
          let blue = 0
          for (let i = 0; i < columns.each; i++) {
            const weight = columns.weights[x * columns.each + i]
            const at = (start + Math.min(across - 1, Math.max(0, columns.first[x] + i))) * 4
            red += data[at] * weight
            green += data[at + 1] * weight
            blue += data[at + 2] * weight
          }
          line[x * 3] = red
          line[x * 3 + 1] = green
          line[x * 3 + 2] = blue
        }
      }
      for (let mix = 0; mix < mixes.length; mix++) {
        const [red, green, blue] = mixes[mix]
        const to = mix * plane + y * width
        for (let x = 0; x < width; x++)
          result[to + x] +=
            (line[x * 3] * red + line[x * 3 + 1] * green + line[x * 3 + 2] * blue) * share
      }
    }
  return result
}

/** Cuts `area` out and scales it to a square: a plane each for red, green and blue, from 0 to 1. */
export const scaleArea = (picture: Picture, area: BoardArea, size: number): Float32Array =>
  scale(picture, area, size, size, COLORS)

/** Cuts `area` out and scales it: how bright every pixel is, from 0 to 1. */
export const brightness = (
  picture: Picture,
  area: BoardArea,
  width: number,
  height: number
): Float32Array => scale(picture, area, width, height, BRIGHTNESS)
