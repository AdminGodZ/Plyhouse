/**
 * Loaded into every bundled Stockfish process before the engine (`-r`, see engineTransport).
 *
 * Nearly all of Stockfish's 99 MB file is its neural network, which the program copies into its
 * memory when it starts. Loading the file as a whole keeps two more copies of it around: about
 * 200 MB for each engine. This hands the engine its program without the network and reads that from
 * the file straight into its memory. A file that looks different from what this expects is loaded as
 * usual.
 */
// Without an import the built file stands alone, as it is copied next to the engines.
const fs = process.getBuiltinModule('node:fs')

const CUSTOM_SECTION = 0
const CODE_SECTION = 10
const DATA_SECTION = 11
/** Contents that a program copies on request, rather than when it is loaded. */
const PASSIVE = 1
const I32_CONST = 0x41
const MEMORY_INIT = [0xfc, 8]
/** Smaller contents stay in the program: together they are below a megabyte. */
const LARGE_BYTES = 1 << 16

/** Contents left out of the program: `length` bytes at `position` in the file. */
interface Segment {
  position: number
  length: number
  /** Where they belong in the engine's memory. */
  address: number
}

interface EngineFile {
  descriptor: number
  segments: Segment[]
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

/** A positive number as an instruction holds it: one more byte where the last would mean "minus". */
function constantBytes(value: number): number[] {
  const bytes = numberBytes(value)
  const last = bytes.length - 1
  return bytes[last] < 64 ? bytes : [...bytes.slice(0, last), bytes[last] | 128, 0]
}

function readAt(descriptor: number, position: number, length: number): Buffer<ArrayBuffer> {
  const bytes = Buffer.alloc(length)
  return bytes.subarray(0, fs.readSync(descriptor, bytes, 0, length, position))
}

/**
 * Makes the program copy nothing for a segment of `length` bytes, and returns the address it would
 * have copied them to. The instructions are: address, 0, length, copy segment `index`.
 */
function skipCopy(code: Buffer, index: number, length: number): number {
  const size = constantBytes(length)
  const copy = Buffer.from([
    ...[I32_CONST, 0, I32_CONST, ...size],
    ...[...MEMORY_INIT, ...numberBytes(index), 0]
  ])
  const at = code.indexOf(copy)
  if (at < 0 || code.indexOf(copy, at + 1) >= 0) throw new Error('The network is not copied once.')
  // Zero, in as many bytes as the length had.
  code.set([...size.slice(1).map(() => 128), 0], at + 3)
  for (let start = at - 2; start >= at - 6; start--) {
    if (code[start] !== I32_CONST) continue
    const [address, next] = readNumber(code, start + 1)
    if (next === at) return address
  }
  throw new Error('The network has no address.')
}

function openEngine(path: string): EngineFile {
  const descriptor = fs.openSync(path, 'r')
  try {
    const size = fs.fstatSync(descriptor).size
    const parts = [readAt(descriptor, 0, 8)]
    const segments: Segment[] = []
    let code: Buffer | undefined
    for (let position = 8; position < size;) {
      const header = readAt(descriptor, position, 16)
      const [length, contents] = readNumber(header, 1)
      const end = position + contents + length
      if (header[0] === DATA_SECTION) {
        if (!code) throw new Error('The engine file has no program.')
        const start = readAt(descriptor, position + contents, 8)
        const [count, first] = readNumber(start, 0)
        const data = [Buffer.from(numberBytes(count))]
        let at = position + contents + first
        for (let index = 0; index < count; index++) {
          const segment = readAt(descriptor, at, 8)
          if (segment[0] !== PASSIVE) throw new Error('Unknown kind of data segment.')
          const [length, offset] = readNumber(segment, 1)
          if (length < LARGE_BYTES) data.push(readAt(descriptor, at, offset + length))
          else {
            data.push(Buffer.from([PASSIVE, 0]))
            const address = skipCopy(code, index, length)
            segments.push({ position: at + offset, length, address })
          }
          at += offset + length
        }
        const contentsLength = data.reduce((total, part) => total + part.length, 0)
        parts.push(Buffer.from([DATA_SECTION, ...numberBytes(contentsLength)]), ...data)
      } else if (header[0] !== CUSTOM_SECTION) {
        const section = readAt(descriptor, position, end - position)
        if (header[0] === CODE_SECTION) code = section
        parts.push(section)
      }
      position = end
    }
    if (!segments.length) throw new Error('The engine file has no network.')
    return { descriptor, segments, program: Buffer.concat(parts) }
  } catch (error) {
    fs.closeSync(descriptor)
    throw error
  }
}

function fillMemory({ descriptor, segments }: EngineFile, memory: WebAssembly.Memory): void {
  const target = new Uint8Array(memory.buffer)
  for (const { position, length, address } of segments)
    for (let done = 0; done < length;) {
      const read = fs.readSync(descriptor, target, address + done, length - done, position + done)
      if (!read) throw new Error('The engine file ends too early.')
      done += read
    }
}

const readFileSync = fs.readFileSync
const instantiate = WebAssembly.instantiate as (
  bytes: BufferSource,
  imports?: WebAssembly.Imports
) => Promise<WebAssembly.WebAssemblyInstantiatedSource>
let engine: (EngineFile & { path: string }) | undefined

export {}

fs.readFileSync = ((path: string, ...options: []) => {
  if (typeof path === 'string' && path.endsWith('.wasm') && !engine)
    try {
      engine = { ...openEngine(path), path }
      return engine.program
    } catch {
      /* Not the file this expects. */
    }
  return readFileSync(path, ...options)
}) as typeof fs.readFileSync

WebAssembly.instantiate = (async (bytes: BufferSource, imports?: WebAssembly.Imports) => {
  if (!engine) return instantiate(bytes, imports)
  try {
    // The engine shares its memory between its threads, so it is made before the program starts.
    const memory = Object.values(imports ?? {})
      .flatMap((module) => Object.values(module))
      .find((value) => value instanceof WebAssembly.Memory)
    if (!memory) throw new Error('The engine keeps its memory to itself.')
    fillMemory(engine, memory)
  } catch {
    return instantiate(readFileSync(engine.path), imports)
  } finally {
    fs.closeSync(engine.descriptor)
  }
  return instantiate(bytes, imports)
}) as typeof WebAssembly.instantiate
