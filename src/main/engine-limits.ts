import { availableParallelism, totalmem } from 'node:os'

const MB = 1048576

/** Every core of this computer, as its system counts them. */
export const MAX_THREADS = availableParallelism()

/**
 * The most memory an engine may use for the positions it has seen, in megabytes: a power of two, up
 * to 4 GB and up to a quarter of this computer's memory.
 */
export function maxHash(memoryBytes = totalmem()): number {
  return Math.min(4096, 2 ** Math.floor(Math.log2(Math.max(1, memoryBytes / 4 / MB))))
}

/** No line of a real engine is longer. */
export const MAX_LINE_MOVES = 1000
/** No real search gets deeper. Stockfish ends at 245. */
const MAX_DEPTHS = 300

/** Notes what an engine found at a depth. One that counts on for ever loses its oldest ones. */
export function keepDepth<T>(depths: Map<number, T>, depth: number, found: T): void {
  depths.set(depth, found)
  if (depths.size > MAX_DEPTHS) depths.delete(depths.keys().next().value!)
}

/** The bundled Stockfish has 2 GB for everything, its network and its threads included. */
const STOCKFISH_MAX_HASH = 1024

/** The most of an option an engine gets here, however much it would take itself. */
export function engineLimit(option: string, bundled: boolean): number {
  if (option === 'Threads') return MAX_THREADS
  if (option === 'Hash') return bundled ? Math.min(STOCKFISH_MAX_HASH, maxHash()) : maxHash()
  return Infinity
}
