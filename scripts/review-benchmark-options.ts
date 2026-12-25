import { constants } from 'node:fs'
import { access, realpath, stat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import type { EngineManager } from '../src/main/engines'
import type { Storage } from '../src/main/storage'
import type { EngineProfile } from '../src/shared/types'

export interface ReviewBenchmarkOptions {
  referencePath: string
  outputPath?: string
  replayPath?: string
  nativeEngine?: string
  depth?: number
}

export function parseReviewBenchmarkOptions(
  args: string[],
  cwd = process.cwd()
): ReviewBenchmarkOptions {
  const positions: string[] = []
  const values = new Map<string, string>()
  for (let index = 0; index < args.length; index++) {
    const argument = args[index]
    if (!argument.startsWith('--')) {
      positions.push(argument)
      continue
    }
    const equal = argument.indexOf('=')
    const name = equal < 0 ? argument : argument.slice(0, equal)
    if (!['--replay', '--native-engine', '--depth'].includes(name))
      throw new Error('Unknown review benchmark option: ' + name)
    if (values.has(name)) throw new Error('Duplicate review benchmark option: ' + name)
    const value = equal < 0 ? args[++index] : argument.slice(equal + 1)
    if (!value || value.startsWith('--')) throw new Error(name + ' requires a value.')
    values.set(name, value)
  }
  if (!positions.length || positions.length > 2)
    throw new Error(
      'Usage: npm run review:benchmark -- reference-reviews.json [output.json] [--replay snapshot.json] [--native-engine /absolute/stockfish] [--depth 14]'
    )
  const options: ReviewBenchmarkOptions = {
    referencePath: resolve(cwd, positions[0]),
    ...(positions[1] ? { outputPath: resolve(cwd, positions[1]) } : {})
  }
  const replay = values.get('--replay')
  if (replay) options.replayPath = resolve(cwd, replay)
  const native = values.get('--native-engine')
  if (native) {
    if (!isAbsolute(native))
      throw new Error('--native-engine requires an absolute executable path.')
    if (replay) throw new Error('--native-engine cannot be combined with --replay.')
    options.nativeEngine = native
  }
  const depth = values.get('--depth')
  if (depth !== undefined) {
    const parsed = Number(depth)
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 30)
      throw new Error('--depth must be an integer between 1 and 30.')
    options.depth = parsed
  }
  return options
}

export async function selectReviewBenchmarkEngine(
  storage: Storage,
  manager: Pick<EngineManager, 'inspect'>,
  nativePath?: string
): Promise<EngineProfile> {
  let selected: EngineProfile
  if (nativePath) {
    const path = await realpath(nativePath)
    if (!(await stat(path)).isFile())
      throw new Error('--native-engine must name an executable file.')
    await access(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK)
    selected = await manager.inspect({
      id: 'benchmark-native',
      name: 'Benchmark native engine',
      path,
      bundled: false,
      options: { Hash: 32, Threads: 1 }
    })
    if (selected.reviewBackend !== 'native-stockfish')
      throw new Error(
        'The selected executable is not compatible native Stockfish 19 or newer; benchmark will not fall back to Full.'
      )
  } else
    selected = await manager.inspect({
      ...storage.engine('stockfish'),
      options: { Hash: 32, Threads: 1 }
    })
  const hash = selected.availableOptions?.find((option) => option.name === 'Hash')
  const threads = selected.availableOptions?.find((option) => option.name === 'Threads')
  if (
    hash?.type !== 'spin' ||
    (hash.min ?? 0) > 32 ||
    (hash.max ?? 0) < 32 ||
    (nativePath && (threads?.type !== 'spin' || (threads.min ?? 0) > 1 || (threads.max ?? 0) < 1))
  )
    throw new Error('Benchmark engine cannot honor Hash 32 and Threads 1 without clamping.')
  await storage.updateEngine(selected)
  const persisted = storage.engine(selected.id)
  if (
    persisted.options.Hash !== 32 ||
    persisted.options.Threads !== 1 ||
    (nativePath &&
      (persisted.reviewBackend !== 'native-stockfish' || persisted.path !== selected.path))
  )
    throw new Error('The inspected benchmark backend and options did not persist.')
  return persisted
}
