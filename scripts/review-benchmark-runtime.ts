import { createHash } from 'node:crypto'
import { readFile, readdir, realpath, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { UciEngine } from '../src/main/uci'
import type { EngineLine, EngineProfile, SearchRequest, SearchResult } from '../src/shared/types'

const sourceFiles = [
  'src/main/engines.ts',
  'src/main/annotate-final-book.ts',
  'src/main/uci.ts',
  'src/main/bundled-engines.ts',
  'src/main/storage.ts',
  'src/shared/analysis.ts',
  'src/shared/tactics.ts',
  'src/shared/review-search.ts',
  'src/shared/game.ts',
  'src/shared/opening-book.ts',
  'src/shared/types.ts',
  'src/shared/validation.ts',
  'scripts/compare-reviews.ts',
  'scripts/review-benchmark-replay.ts',
  'scripts/review-benchmark-options.ts',
  'scripts/review-benchmark-runtime.ts',
  'scripts/review-benchmark-metrics.ts',
  'package-lock.json',
  'node_modules/chess.js/dist/cjs/chess.js',
  'node_modules/chess.js/package.json',
  'node_modules/stockfish/package.json'
]

export async function benchmarkSourceHashes(): Promise<Record<string, string>> {
  return Object.fromEntries(
    await Promise.all(
      sourceFiles.map(async (file) => [
        file,
        createHash('sha256')
          .update(await readFile(resolve(file)))
          .digest('hex')
      ])
    )
  )
}

export async function benchmarkEngineProvenance(profile: EngineProfile): Promise<{
  backend: 'bundled-wasm' | 'native-stockfish'
  inspectedProfile: EngineProfile
  hashMB: number
  threads: number
  evalFile: string | null
  artifacts: Array<{ path: string; sha256: string; bytes: number }>
}> {
  const artifacts = profile.bundled
    ? (await readdir(resolve('node_modules/stockfish/bin')))
        .filter(
          (file) =>
            file.startsWith('stockfish-19-single.') || file.startsWith('stockfish-19-single-')
        )
        .sort()
        .map((file) => resolve('node_modules/stockfish/bin', file))
    : [await realpath(profile.path!)]
  if (!artifacts.length) throw new Error('Benchmark engine artifacts are missing.')
  return {
    backend: profile.bundled ? 'bundled-wasm' : 'native-stockfish',
    inspectedProfile: profile,
    hashMB: Number(profile.options.Hash),
    threads: Number(profile.options.Threads),
    evalFile:
      profile.availableOptions?.find((option) => option.name === 'EvalFile')?.default ?? null,
    artifacts: await Promise.all(
      artifacts.map(async (path) => ({
        path,
        sha256: createHash('sha256')
          .update(await readFile(path))
          .digest('hex'),
        bytes: (await stat(path)).size
      }))
    )
  }
}

export interface ReviewSearchWork {
  ply: number
  purpose: 'root' | 'verification' | 'played-root' | 'sacrifice-acceptance'
  requestedDepth: number
  multiPV: number
  searchMoves: string[] | null
  historyPlies: number
  fen: string
  searchedNodes: number
  elapsedMs: number
  attainedDepths: number[]
  rawEngineIdentity: string
}
export interface ReviewWorkSummary {
  searches: ReviewSearchWork[]
  searchedNodes: number
  searchElapsedMs: number
  searchCount: number
  rawEngineIdentities: string[]
}

export function observeReviewSearchWork(): {
  begin(depth: number, positions: ReadonlyArray<{ beforeFen: string }>): void
  completed(plies: number): void
  finish(): ReviewWorkSummary
  dispose(): void
} {
  const original = UciEngine.prototype.search
  let searches: ReviewSearchWork[] = []
  let completed = 0
  let baseDepth = 0
  let positions: ReadonlyArray<{ beforeFen: string }> = []
  UciEngine.prototype.search = async function (
    this: UciEngine,
    request: SearchRequest,
    profile: EngineProfile,
    update: (line: EngineLine) => void
  ): Promise<SearchResult> {
    const result = await original.call(this, request, profile, update)
    if (
      !Number.isSafeInteger(result.searchedNodes) ||
      result.searchedNodes! < 0 ||
      !Number.isFinite(result.elapsedMs)
    )
      throw new Error('Benchmark requires actual reported search work and timing.')
    const ply = completed + 1
    const acceptance = !!positions[ply - 1] && request.fen !== positions[ply - 1].beforeFen
    searches.push({
      ply,
      purpose: acceptance
        ? 'sacrifice-acceptance'
        : request.searchMoves?.length
          ? 'played-root'
          : request.depth > baseDepth
            ? 'verification'
            : 'root',
      requestedDepth: request.depth,
      multiPV: request.multiPV,
      searchMoves: request.searchMoves ?? null,
      historyPlies: request.history?.moves.length ?? 0,
      fen: request.fen,
      searchedNodes: result.searchedNodes!,
      elapsedMs: result.elapsedMs!,
      attainedDepths: result.lines.map((line) => line.depth),
      rawEngineIdentity: result.engineName
    })
    return result
  }
  return {
    begin(depth, value): void {
      searches = []
      completed = 0
      baseDepth = depth
      positions = value
    },
    completed(value): void {
      completed = value
    },
    finish(): ReviewWorkSummary {
      return {
        searches: [...searches],
        searchedNodes: searches.reduce((sum, query) => sum + query.searchedNodes, 0),
        searchElapsedMs: searches.reduce((sum, query) => sum + query.elapsedMs, 0),
        searchCount: searches.length,
        rawEngineIdentities: [...new Set(searches.map((query) => query.rawEngineIdentity))]
      }
    },
    dispose(): void {
      UciEngine.prototype.search = original
    }
  }
}
