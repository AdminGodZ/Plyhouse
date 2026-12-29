import { statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { EngineOption, EngineProfile } from '../shared/types'

/**
 * Stockfish is the official program of its developers. Lite, with a much smaller network, only exists
 * as a script for JavaScript, which Electron runs. It lies next to the full one (see
 * scripts/fetch-stockfish.ts), and stands in for it where that doesn't start.
 */
export const bundledEngines = [
  { id: 'stockfish', name: 'Stockfish 19', file: 'stockfish', hash: 32 },
  { id: 'stockfish-lite', name: 'Stockfish 19 Lite', file: 'stockfish-19-lite.js', hash: 16 }
] as const

/**
 * Regicide, the checkers engine, built from source by `npm run build:regicide` into
 * resources/engines/regicide/<platform>-<arch>/ and shipped as engine/regicide/ in packaged apps.
 * It is a native executable with its own text protocol (src/main/regicide.ts), not UCI.
 */
export const REGICIDE_ID = 'regicide'
export const REGICIDE_NAME = 'Regicide'
export const REGICIDE_BUILD_COMMAND = 'npm run build:regicide'

/**
 * How long a bundled engine may take to answer after it starts. The first start is the slow one: the
 * system checks the new file, and Stockfish has 100 MB. An older computer may need more than 15
 * seconds for that. An engine that stops or fails is noticed at once, without this wait.
 */
export const BUNDLED_ENGINE_START_MS = 60000

export type BundledEngineId = (typeof bundledEngines)[number]['id'] | typeof REGICIDE_ID

/** Engines that come with Plyhouse: they cannot be removed, and a stored copy is ignored. */
export function isBundledEngineId(id: string): id is BundledEngineId {
  return id === REGICIDE_ID || bundledEngines.some((engine) => engine.id === id)
}

/** The bundled Stockfish builds, the engines a chess review falls back to. */
export function isBundledChessEngineId(id: string): boolean {
  return bundledEngines.some((engine) => engine.id === id)
}

export function isRegicide(profile: Pick<EngineProfile, 'id' | 'bundled'>): boolean {
  return profile.bundled && profile.id === REGICIDE_ID
}

/** The file name of a bundled program. */
export function programName(name: string, platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? `${name}.exe` : name
}

/** Where the Regicide executable lives under a folder of per-platform builds. */
export function regicideBinaryPath(
  root: string,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): string {
  return join(root, `${platform}-${arch}`, programName('regicide', platform))
}

/** The same for Stockfish (see scripts/fetch-stockfish.ts). */
export function stockfishBinaryPath(root: string): string {
  return join(root, `${process.platform}-${process.arch}`, programName('stockfish'))
}

/** The program that runs people's own checkers engines, next to Regicide (see checkerboard.ts). */
export function checkerBoardHostPath(regicidePath: string): string {
  return join(
    dirname(regicidePath),
    regicidePath.endsWith('.exe') ? 'checkerboard-host.exe' : 'checkerboard-host'
  )
}

/** Why Regicide cannot run from `path`, or undefined when it can. */
export function regicideUnavailable(path: string): string | undefined {
  try {
    if (statSync(path).isFile()) return undefined
  } catch {
    /* Missing: explained below. */
  }
  return `Regicide is not built for this computer (${process.platform}-${process.arch}). Run "${REGICIDE_BUILD_COMMAND}" in the Plyhouse folder to build it from source, then restart Plyhouse.`
}

export function bundledEnginePath(fullPath: string, profile: EngineProfile): string {
  const [, lite] = bundledEngines
  return profile.id === lite.id ? join(dirname(fullPath), lite.file) : fullPath
}

/** The names of two engines and their levels have to fit into the title of a study. */
export const shortName = (name: string): string =>
  name.length > 80 ? `${name.slice(0, 79)}…` : name

export function engineDisplayName(profile: EngineProfile, identity: string): string {
  if (isRegicide(profile)) return REGICIDE_NAME
  if (profile.bundled)
    return bundledEngines.find((engine) => engine.id === profile.id)?.name ?? identity
  // Someone's own copy of a Stockfish that also comes with Plyhouse.
  if (bundledEngines.some((engine) => engine.name === identity)) return `Your ${identity}`
  return shortName(identity)
}

export function nativeReviewBackend(
  profile: EngineProfile,
  identity: { name: string; options: EngineOption[] }
): EngineProfile['reviewBackend'] {
  const major = Number(identity.name.match(/^Stockfish\s+(\d+)\b/i)?.[1])
  if (profile.bundled || !Number.isFinite(major) || major < 19) return undefined
  const option = (name: string): EngineOption | undefined =>
    identity.options.find((option) => option.name === name)
  if (
    option('Hash')?.type !== 'spin' ||
    option('Threads')?.type !== 'spin' ||
    option('MultiPV')?.type !== 'spin' ||
    (option('MultiPV')?.max ?? 0) < 3 ||
    option('UCI_ShowWDL')?.type !== 'check'
  )
    return undefined
  return 'native-stockfish'
}
