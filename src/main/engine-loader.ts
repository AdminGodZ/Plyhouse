/**
 * Loaded into every bundled Stockfish process before the engine (`-r`, see engineTransport).
 *
 * Nearly all of Stockfish's 99 MB file is its neural network, stored as the initial contents of the
 * engine's memory. Loading the file as a whole keeps two more copies of it around: about 180 MB for
 * each engine. This hands the engine its program without those contents, and then reads them from the
 * file straight into its memory. A file that looks different from what this expects is loaded as usual.
 */
// Without an import the built file stands alone, as it is copied next to the engines.
const fs = process.getBuiltinModule('node:fs')

const CUSTOM_SECTION = 0
const DATA_SECTION = 11
const I32_CONST = 0x41
const END = 0x0b
const WINDOW_BYTES = 1 << 20

interface EngineFile {
  path: string
  descriptor: number
  /** Where the data section's contents lie in the file. */
  data: { start: number; end: number }
  /** The same program with empty data segments. */
  program: Buffer<ArrayBuffer>
}

/** An unsigned number in WebAssembly's variable length, and the position after it. */
function readNumber(bytes: Uint8Array, position: number): [value: number, next: number] {
  let value = 0
  for (let scale = 1; ; scale *= 128) {
    const byte = bytes[position++]
    if (byte === undefined) throw new Error('The engine file ends too early.')
    value += (byte & 127) * scale
    if (byte < 128) return [value, position]
  }
}

function numberBytes(value: number): number[] {
  const bytes: number[] = []
  for (; value > 127; value = Math.floor(value / 128)) bytes.push((value & 127) | 128)
  return [...bytes, value]
}

function readAt(descriptor: number, position: number, length: number): Buffer<ArrayBuffer> {
  const bytes = Buffer.alloc(length)
  return bytes.subarray(0, fs.readSync(descriptor, bytes, 0, length, position))
}

function openEngine(path: string): EngineFile {
  const descriptor = fs.openSync(path, 'r')
  try {
    const size = fs.fstatSync(descriptor).size
    const parts = [readAt(descriptor, 0, 8)]
    let data: EngineFile['data'] | undefined
    for (let position = 8; position < size;) {
      const header = readAt(descriptor, position, 16)
      const [length, contents] = readNumber(header, 1)
      const end = position + contents + length
      if (header[0] === DATA_SECTION) data = { start: position + contents, end }
      else if (header[0] !== CUSTOM_SECTION)
        parts.push(readAt(descriptor, position, end - position))
      position = end
    }
    if (!data) throw new Error('The engine file has no data section.')
    const [segments] = readNumber(readAt(descriptor, data.start, 8), 0)
    // The program may name its segments by number, so it keeps as many: passive and empty.
    const empty = [...numberBytes(segments)]
    for (let i = 0; i < segments; i++) empty.push(1, 0)
    parts.push(Buffer.from([DATA_SECTION, ...numberBytes(empty.length), ...empty]))
    return { path, descriptor, data, program: Buffer.concat(parts) }
  } catch (error) {
    fs.closeSync(descriptor)
    throw error
  }
}

function fillMemory({ descriptor, data }: EngineFile, memory: WebAssembly.Memory): void {
  const target = new Uint8Array(memory.buffer)
  const window = Buffer.allocUnsafe(WINDOW_BYTES)
  let windowStart = 0
  let windowEnd = 0
  /** Makes the next bytes of the file available and returns their place in the window. */
  const locate = (position: number, length: number): number => {
    if (position < windowStart || Math.min(position + length, data.end) > windowEnd) {
      windowStart = position
      windowEnd = position + fs.readSync(descriptor, window, 0, WINDOW_BYTES, position)
    }
    return position - windowStart
  }
  let [segments, position] = readNumber(window, locate(data.start, 8))
  position += windowStart
  for (; segments > 0; segments--) {
    const header = locate(position, 32)
    if (window[header] !== 0 || window[header + 1] !== I32_CONST)
      throw new Error('Unknown kind of data segment.')
    const [offset, afterOffset] = readNumber(window, header + 2)
    if (window[afterOffset] !== END) throw new Error('Unknown data segment position.')
    const [length, contents] = readNumber(window, afterOffset + 1)
    position += contents - header
    let done = Math.min(length, windowEnd - position)
    target.set(window.subarray(contents, contents + done), offset)
    while (done < length) {
      const read = fs.readSync(descriptor, target, offset + done, length - done, position + done)
      if (!read) throw new Error('The engine file ends too early.')
      done += read
    }
    position += length
  }
}

const readFileSync = fs.readFileSync
const instantiate = WebAssembly.instantiate as (
  bytes: BufferSource,
  imports?: WebAssembly.Imports
) => Promise<WebAssembly.WebAssemblyInstantiatedSource>
let engine: EngineFile | undefined

export {}

fs.readFileSync = ((path: string, ...options: []) => {
  if (typeof path === 'string' && path.endsWith('.wasm') && !engine)
    try {
      engine = openEngine(path)
      return engine.program
    } catch {
      /* Not the file this expects. */
    }
  return readFileSync(path, ...options)
}) as typeof fs.readFileSync

WebAssembly.instantiate = (async (bytes: BufferSource, imports?: WebAssembly.Imports) => {
  if (!engine) return instantiate(bytes, imports)
  const { path, descriptor } = engine
  try {
    const result = await instantiate(bytes, imports)
    const memory = Object.values(result.instance.exports).find(
      (value) => value instanceof WebAssembly.Memory
    )
    if (!memory) throw new Error('The engine keeps its memory to itself.')
    fillMemory(engine, memory)
    return result
  } catch {
    return instantiate(readFileSync(path), imports)
  } finally {
    fs.closeSync(descriptor)
  }
}) as typeof WebAssembly.instantiate
