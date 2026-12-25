import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { Storage } from '../src/main/storage'
import { EngineManager } from '../src/main/engines'
import { importPgn, mainline } from '../src/shared/game'
import {
  currentReviewBenchmarkIdentity,
  replayCurrentReviewSnapshot,
  type ReviewReplayProvenance
} from './review-benchmark-replay'
import type { Classification, EngineProfile, ReviewReport } from '../src/shared/types'
import {
  parseReviewBenchmarkOptions,
  selectReviewBenchmarkEngine
} from './review-benchmark-options'
import {
  benchmarkEngineProvenance,
  benchmarkSourceHashes,
  observeReviewSearchWork,
  type ReviewWorkSummary
} from './review-benchmark-runtime'
import {
  compareWhiteEvaluations,
  summarizeClassificationAgreement,
  summarizeBinaryDetection,
  validateBinaryReference,
  summarizeEvaluationErrors,
  validateDisplayedWhiteEvaluations,
  type EvaluationErrorSummary
} from './review-benchmark-metrics'

interface Reference {
  name: string
  pgn: string
  source: string
  capturedAt: string
  depth: number
  rating: number
  classifications?: (Classification | null)[]
  whiteAccuracy?: number
  blackAccuracy?: number
  split?: string
  referenceEngine?: string
  referenceStrength?: string
  referenceDepth?: number | null
  displayedWhiteEvaluations?: Array<number | null>
  referenceMisses?: boolean[]
  referenceSevereErrors?: boolean[]
}
interface ReviewedPosition {
  beforeFen: string
  afterFen: string
  playedMove: string
}
interface SnapshotGame {
  source: string
  pgnSHA256?: string
  report: ReviewReport
  positions?: ReviewedPosition[]
  work?: ReviewWorkSummary | null
}
async function main(): Promise<void> {
  const options = parseReviewBenchmarkOptions(process.argv.slice(2))
  const referenceBytes = await readFile(options.referencePath)
  const references = JSON.parse(referenceBytes.toString('utf8')) as Reference[]
  if (!Array.isArray(references) || !references.length)
    throw new Error('Supply at least one captured reference review.')
  const snapshot: {
    games: SnapshotGame[]
    generatedAt?: string
    evaluationSource?: string
    provenance?: unknown
  } | null = options.replayPath ? JSON.parse(await readFile(options.replayPath, 'utf8')) : null
  const outputPath = options.outputPath ?? null
  const sourceHashes = await benchmarkSourceHashes()
  const started = Date.now()
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-benchmark-'))
  const storage = new Storage(directory)
  await storage.initialize()
  const manager = new EngineManager(
    storage,
    resolve('node_modules/stockfish/bin/stockfish-19-single.js')
  )
  const observer = snapshot ? null : observeReviewSearchWork()
  try {
    const profile: EngineProfile | null = snapshot
      ? null
      : await selectReviewBenchmarkEngine(storage, manager, options.nativeEngine)
    const engineProvenance = profile ? await benchmarkEngineProvenance(profile) : null
    const games: Array<{
      name: string
      source: string
      pgnSHA256: string
      capturedAt: string
      engine: string
      depth: number
      rating: number
      split: string
      referenceEngine: string | null
      referenceStrength: string | null
      referenceDepth: number | null
      positions: ReviewedPosition[]
      evaluationComparison: EvaluationErrorSummary | null
      annotationDetection: {
        misses: ReturnType<typeof summarizeBinaryDetection> | null
        severeErrors: ReturnType<typeof summarizeBinaryDetection> | null
      } | null
      whiteAccuracy: number | null
      blackAccuracy: number | null
      report: ReviewReport
      primaryModelVersion: 7
      finalReportVersion: 8
      replayProvenance: ReviewReplayProvenance | null
      work: ReviewWorkSummary | null
      differences: unknown[]
      whiteAccuracyError: number | null
      blackAccuracyError: number | null
      elapsedMs: number
      matched: number
      total: number
    }> = []
    let matched = 0
    let total = 0
    const accuracyErrors: number[] = []
    const classificationPairs: Array<{ expected: Classification; actual: Classification }> = []
    const evaluationErrors: number[] = []
    const expectedMisses: boolean[] = []
    const actualMisses: boolean[] = []
    const expectedSevere: boolean[] = []
    const actualSevere: boolean[] = []
    let displayedEvaluationCount = 0
    let excludedEngineMateCount = 0
    const confusion: Record<string, Record<string, number>> = {}
    for (const [index, reference] of references.entries()) {
      if (!reference.source || !reference.capturedAt)
        throw new Error('Every reference needs its source and capture date.')
      const gameStarted = Date.now()
      const requestedDepth = options.depth ?? reference.depth
      const game = importPgn(reference.pgn)
      const nodes = mainline(game)
      const positions = nodes.map((node) => ({
        beforeFen: game.nodes[node.parentId!].fen,
        afterFen: node.fen,
        playedMove: node.uci
      }))
      const displayed = validateDisplayedWhiteEvaluations(
        reference.displayedWhiteEvaluations,
        nodes.length
      )
      const missAnnotations = validateBinaryReference(reference.referenceMisses, nodes.length)
      const severeAnnotations = validateBinaryReference(
        reference.referenceSevereErrors,
        nodes.length
      )
      const pgnSHA256 = createHash('sha256').update(reference.pgn).digest('hex')
      let result: ReviewReport
      let work: ReviewWorkSummary | null = null
      let replayProvenance: ReviewReplayProvenance | null = null
      if (snapshot) {
        const saved = snapshot.games.find((entry) => entry.source === reference.source)
        if (
          !saved ||
          saved.report.moves.length !== nodes.length ||
          saved.report.depth !== requestedDepth ||
          saved.pgnSHA256 !== pgnSHA256
        )
          throw new Error(`Snapshot does not match ${reference.name}.`)
        const replay = replayCurrentReviewSnapshot(game, saved, reference.rating, reference.name)
        result = replay.report
        replayProvenance = replay.provenance
        work = saved.work ?? null
      } else {
        observer!.begin(requestedDepth, positions)
        result = await manager.review(
          {
            id: `benchmark-${index}`,
            engineId: profile!.id,
            game,
            depth: requestedDepth,
            rating: reference.rating
          },
          (progress) => {
            observer!.completed(progress.completed)
            if (progress.completed % 20 === 0 || progress.completed === progress.total)
              console.error(
                `${index + 1}/${references.length} ${reference.name}: ${progress.completed}/${progress.total}`
              )
          }
        )
        if (result.engineId !== profile!.id)
          throw new Error(
            'Review executed a different backend than the explicitly selected benchmark profile.'
          )
        work = observer!.finish()
      }
      currentReviewBenchmarkIdentity(result)
      if (reference.classifications && result.moves.length !== reference.classifications.length)
        throw new Error(`${reference.name}: labels must cover every ply in order.`)
      const differences: unknown[] = []
      const predictedMisses = result.moves.map((move) => move.classification === 'miss')
      const predictedSevere = result.moves.map((move) =>
        ['mistake', 'miss', 'blunder'].includes(move.classification)
      )
      const annotationDetection =
        missAnnotations || severeAnnotations
          ? {
              misses: missAnnotations
                ? summarizeBinaryDetection(missAnnotations, predictedMisses)
                : null,
              severeErrors: severeAnnotations
                ? summarizeBinaryDetection(severeAnnotations, predictedSevere)
                : null
            }
          : null
      if (missAnnotations) {
        expectedMisses.push(...missAnnotations)
        actualMisses.push(...predictedMisses)
      }
      if (severeAnnotations) {
        expectedSevere.push(...severeAnnotations)
        actualSevere.push(...predictedSevere)
      }
      const evaluationComparison = displayed
        ? compareWhiteEvaluations(
            displayed,
            result.moves.map((move) => move.after)
          )
        : null
      if (evaluationComparison) {
        evaluationErrors.push(...evaluationComparison.errors)
        displayedEvaluationCount += evaluationComparison.summary.displayedCount
        excludedEngineMateCount += evaluationComparison.summary.excludedEngineMateCount
      }
      for (const [ply, move] of result.moves.entries()) {
        const expected = reference.classifications?.[ply]
        if (!expected) continue
        const actual = move.classification
        classificationPairs.push({ expected, actual })
        total++
        if (expected === actual) matched++
        else
          differences.push({
            ply: ply + 1,
            expected,
            actual,
            san: nodes[ply].san,
            uci: nodes[ply].uci,
            fen: positions[ply].beforeFen,
            bestMove: move.bestMove,
            beforeCp: move.before.cp,
            afterCp: move.after.cp,
            expectedPointsLoss: move.expectedPointsLoss,
            verification: move.verification ?? null
          })
        confusion[expected] ??= {}
        confusion[expected][actual] = (confusion[expected][actual] || 0) + 1
      }
      const whiteError =
        reference.whiteAccuracy === undefined || result.whiteAccuracy === null
          ? null
          : Math.abs(result.whiteAccuracy! - reference.whiteAccuracy)
      const blackError =
        reference.blackAccuracy === undefined || result.blackAccuracy === null
          ? null
          : Math.abs(result.blackAccuracy! - reference.blackAccuracy)
      for (const error of [whiteError, blackError]) if (error !== null) accuracyErrors.push(error)
      games.push({
        name: reference.name,
        source: reference.source,
        pgnSHA256,
        elapsedMs: Date.now() - gameStarted,
        matched: (reference.classifications?.filter(Boolean).length ?? 0) - differences.length,
        total: reference.classifications?.filter(Boolean).length ?? 0,
        capturedAt: reference.capturedAt,
        engine: result.engineName,
        depth: result.depth,
        rating: result.rating,
        split: reference.split || 'unspecified',
        referenceEngine: reference.referenceEngine ?? null,
        referenceStrength: reference.referenceStrength ?? null,
        referenceDepth: reference.referenceDepth ?? null,
        positions,
        evaluationComparison: evaluationComparison?.summary ?? null,
        annotationDetection,
        whiteAccuracy: result.whiteAccuracy,
        blackAccuracy: result.blackAccuracy,
        report: result,
        primaryModelVersion: currentReviewBenchmarkIdentity().primaryModelVersion,
        finalReportVersion: currentReviewBenchmarkIdentity().finalReportVersion,
        replayProvenance,
        work,
        differences,
        whiteAccuracyError: whiteError,
        blackAccuracyError: blackError
      })
    }
    const labels = new Set([
      'brilliant',
      'great',
      'best',
      'excellent',
      'good',
      'book',
      'inaccuracy',
      'mistake',
      'miss',
      'blunder',
      ...Object.keys(confusion),
      ...Object.values(confusion).flatMap((row) => Object.keys(row))
    ])
    const perClass = Object.fromEntries(
      [...labels].map((label) => {
        const support = Object.values(confusion[label] ?? {}).reduce((sum, n) => sum + n, 0)
        const predicted = Object.values(confusion).reduce((sum, row) => sum + (row[label] ?? 0), 0)
        const correct = confusion[label]?.[label] ?? 0
        return [
          label,
          {
            support,
            predicted,
            precision: predicted ? correct / predicted : null,
            recall: support ? correct / support : null,
            f1: support + predicted ? (2 * correct) / (support + predicted) : null,
            falsePositives: predicted - correct,
            falseNegatives: support - correct
          }
        ]
      })
    )
    if (JSON.stringify(sourceHashes) !== JSON.stringify(await benchmarkSourceHashes()))
      throw new Error('Runtime or benchmark sources changed during the run.')
    if (
      profile &&
      JSON.stringify(engineProvenance!.artifacts) !==
        JSON.stringify((await benchmarkEngineProvenance(profile)).artifacts)
    )
      throw new Error('Benchmark engine artifacts changed during the run.')
    const output = {
      generatedAt: new Date().toISOString(),
      ...currentReviewBenchmarkIdentity(),
      evaluationSource: snapshot ? 'replayed-engine-snapshot' : 'live-stockfish-19',
      provenance: {
        ...engineProvenance,
        referencePath: options.referencePath,
        referenceSHA256: createHash('sha256').update(referenceBytes).digest('hex'),
        baseDepthOverride: options.depth ?? null,
        sourceSHA256: sourceHashes,
        sourcesUnchangedDuringRun: true,
        nodeVersion: process.version,
        nodeExecutable: process.execPath,
        platform: process.platform,
        architecture: process.arch,
        replayConfidenceSemantics: snapshot
          ? 'Retained source metadata; not recomputed by current search confidence'
          : 'Current primary review confidence',
        replaySidecarSemantics: snapshot
          ? 'Any prebound source sidecar is discarded, never rebound during replay'
          : 'No sidecar requested by canonical benchmark',
        workSource: snapshot
          ? 'recorded-snapshot-when-present'
          : 'live-engine-reported-nodes-and-search-wall-time',
        workAccounting:
          'Each search counted once using its maximum reported node count, including unfinished and bound-score iterations. Game wall time additionally includes startup and grading.',
        displayedScoreCaveat:
          'Captured display scores come from a different engine and search procedure; agreement is a diagnostic, not an evaluation oracle.'
      },
      replaySnapshot: snapshot
        ? {
            path: options.replayPath,
            generatedAt: snapshot.generatedAt ?? null,
            evaluationSource: snapshot.evaluationSource ?? null,
            provenance: snapshot.provenance ?? null
          }
        : null,
      elapsedMs: Date.now() - started,
      matched,
      total,
      labelAgreement: total ? matched / total : null,
      meanAbsoluteAccuracyError: accuracyErrors.length
        ? accuracyErrors.reduce((a, b) => a + b, 0) / accuracyErrors.length
        : null,
      evaluationComparison: summarizeEvaluationErrors(
        evaluationErrors,
        displayedEvaluationCount,
        excludedEngineMateCount
      ),
      confusion,
      classificationComparison: summarizeClassificationAgreement(classificationPairs),
      annotationDetection: {
        misses: expectedMisses.length
          ? summarizeBinaryDetection(expectedMisses, actualMisses)
          : null,
        severeErrors: expectedSevere.length
          ? summarizeBinaryDetection(expectedSevere, actualSevere)
          : null
      },
      perClass,
      coverageWarnings: ['miss', 'brilliant']
        .filter((label) => !perClass[label].support)
        .map((label) => `No reference ${label} moves; recall for this class is unmeasured.`),
      bySplit: Object.fromEntries(
        [...new Set(games.map((game) => game.split))].map((split) => {
          const rows = games.filter((game) => game.split === split)
          const errors = rows
            .flatMap((game) => [game.whiteAccuracyError, game.blackAccuracyError])
            .filter((error): error is number => error !== null)
          const count = rows.reduce((sum, game) => sum + game.total, 0)
          return [
            split,
            {
              games: rows.length,
              matched: rows.reduce((sum, game) => sum + game.matched, 0),
              total: count,
              labelAgreement: count
                ? rows.reduce((sum, game) => sum + game.matched, 0) / count
                : null,
              meanAbsoluteAccuracyError: errors.length
                ? errors.reduce((sum, error) => sum + error, 0) / errors.length
                : null
            }
          ]
        })
      ),
      games
    }
    if (outputPath) await writeFile(outputPath, JSON.stringify(output, null, 2) + '\n')
    console.log(
      JSON.stringify(
        outputPath
          ? { ...output, games: games.map((game) => ({ ...game, report: undefined })) }
          : output,
        null,
        2
      )
    )
  } finally {
    observer?.dispose()
    manager.dispose()
    await rm(directory, { recursive: true, force: true })
  }
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
