import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { importPgn, mainline } from '../src/shared/game'
import {
  compareWhiteEvaluations,
  summarizeClassificationAgreement,
  summarizeBinaryDetection,
  validateBinaryReference,
  summarizeEvaluationErrors,
  validateDisplayedWhiteEvaluations
} from '../scripts/review-benchmark-metrics'

test('complete tactical annotations measure false positives on ungraded positive moves', () => {
  const result = summarizeBinaryDetection([true, false, true, false], [true, true, false, false])
  assert.equal(result.comparedCount, 4)
  assert.equal(result.truePositives, 1)
  assert.equal(result.falsePositives, 1)
  assert.equal(result.falseNegatives, 1)
  assert.equal(result.precision, 0.5)
  assert.equal(result.recall, 0.5)
  assert.equal(result.f1, 0.5)
  assert.equal(summarizeBinaryDetection([], []).f1, null)
  assert.deepEqual(validateBinaryReference([false, true], 2), [false, true])
  assert.equal(validateBinaryReference(undefined, 2), undefined)
  assert.throws(() => validateBinaryReference([false, 'true'], 2), /one boolean per ply/)
  assert.throws(() => validateBinaryReference([false], 2), /one boolean per ply/)
  assert.throws(() => summarizeBinaryDetection([true], []), /same plies/)
})

test('classification metrics distinguish adjacent bands, severe errors and special false positives', () => {
  const result = summarizeClassificationAgreement([
    { expected: 'best', actual: 'excellent' },
    { expected: 'mistake', actual: 'blunder' },
    { expected: 'blunder', actual: 'good' },
    { expected: 'good', actual: 'miss' },
    { expected: 'best', actual: 'great' },
    { expected: 'book', actual: 'book' }
  ])
  assert.equal(result.standardComparedCount, 3)
  assert.equal(result.meanStandardBandDistance, 5 / 3)
  assert.deepEqual(result.severeErrors, {
    truePositive: 1,
    falsePositive: 1,
    falseNegative: 1,
    f1: 0.5
  })
  assert.equal(result.specialFalsePositives, 2)
  assert.equal(summarizeClassificationAgreement([]).severeErrors.f1, null)
})

test('displayed evaluations require an exact-ply array of finite pawn scores or null', () => {
  assert.deepEqual(validateDisplayedWhiteEvaluations([0, -1.2, null], 3), [0, -1.2, null])
  assert.equal(validateDisplayedWhiteEvaluations(undefined, 3), undefined)
  for (const invalid of [[0], [0, NaN, null], [0, Infinity, null], [0, '1.2', null], null])
    assert.throws(
      () => validateDisplayedWhiteEvaluations(invalid, 3),
      /one finite pawn score or null per ply/
    )
})

test('evaluation errors use white-relative pawn scores and retain matched coverage', () => {
  const result = compareWhiteEvaluations(
    [1, -1.5, null, 2, 0],
    [
      { cp: 150, mate: null },
      { cp: -125, mate: null },
      { cp: 0, mate: null },
      { cp: 99997, mate: 3 },
      { cp: -100, mate: null }
    ]
  )
  assert.deepEqual(result.errors, [0.5, 0.25, 1])
  assert.equal(result.summary.displayedCount, 4)
  assert.equal(result.summary.comparedCount, 3)
  assert.equal(result.summary.excludedEngineMateCount, 1)
  assert.equal(result.summary.coverage, 0.75)
  assert.equal(result.summary.meanAbsoluteError, 1.75 / 3)
  assert.equal(result.summary.medianAbsoluteError, 0.5)
  assert.equal(result.summary.perspective, 'white')
  assert.equal(result.summary.unit, 'pawns')
})

test('aggregate evaluation median uses every matched position rather than per-game means', () => {
  const result = summarizeEvaluationErrors([0, 0, 0, 2], 5, 1)
  assert.equal(result.meanAbsoluteError, 0.5)
  assert.equal(result.medianAbsoluteError, 0)
  assert.equal(result.coverage, 0.8)
  assert.equal(summarizeEvaluationErrors([1, 3], 2, 0).medianAbsoluteError, 2)
})

test('missing and mate-only evaluation comparisons do not report zero error', () => {
  const missing = compareWhiteEvaluations([null], [{ cp: 0, mate: null }]).summary
  assert.equal(missing.meanAbsoluteError, null)
  assert.equal(missing.medianAbsoluteError, null)
  assert.equal(missing.coverage, null)
  const mate = compareWhiteEvaluations([5], [{ cp: 99999, mate: 1 }]).summary
  assert.equal(mate.comparedCount, 0)
  assert.equal(mate.coverage, 0)
  assert.equal(mate.meanAbsoluteError, null)
  assert.throws(() => compareWhiteEvaluations([0], []), /same plies/)
})

test('snapshot replay checks the PGN fingerprint, recorded position and legal continuation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-replay-integrity-'))
  try {
    const pgn = '1. a3 *'
    const game = importPgn(pgn)
    const node = mainline(game)[0]
    const before = { cp: 10, mate: null, depth: 14, multipv: 1, pv: ['a2a3'], nodes: 1, nps: 1 }
    const position = {
      beforeFen: game.nodes[game.rootId].fen,
      afterFen: node.fen,
      playedMove: node.uci
    }
    const snapshotGame = {
      source: 'protocol-reference',
      pgnSHA256: createHash('sha256').update(pgn).digest('hex'),
      positions: [position],
      report: {
        depth: 14,
        rating: 1500,
        engineName: 'Snapshot protocol fixture',
        moves: [
          {
            nodeId: 'a-different-import-uuid',
            before,
            after: { ...before, pv: [] },
            alternatives: [before],
            bestMove: 'a2a3',
            verification: {
              initialDepth: 14,
              finalDepth: 14,
              reasons: ['root-instability'],
              unresolved: true,
              remainingReasons: ['root-instability']
            }
          }
        ]
      }
    }
    const referencePath = join(directory, 'references.json')
    const snapshotPath = join(directory, 'snapshot.json')
    const outputPath = join(directory, 'output.json')
    await writeFile(
      referencePath,
      JSON.stringify([
        {
          name: 'Protocol reference',
          pgn,
          source: 'protocol-reference',
          capturedAt: '2026-10-24',
          depth: 14,
          rating: 1500,
          displayedWhiteEvaluations: [0.2]
        }
      ])
    )
    const run = (): SpawnSyncReturns<string> =>
      spawnSync(
        process.execPath,
        [
          '--import',
          'tsx',
          resolve('scripts/compare-reviews.ts'),
          referencePath,
          outputPath,
          '--replay',
          snapshotPath
        ],
        { encoding: 'utf8' }
      )
    for (const invalid of [
      { ...snapshotGame, pgnSHA256: undefined },
      { ...snapshotGame, pgnSHA256: 'a-different-pgn' },
      { ...snapshotGame, positions: [{ ...position, playedMove: 'a2a4' }] },
      {
        ...snapshotGame,
        report: {
          ...snapshotGame.report,
          moves: [{ ...snapshotGame.report.moves[0], after: { ...before, pv: ['a2a4'] } }]
        }
      },
      {
        ...snapshotGame,
        report: {
          ...snapshotGame.report,
          moves: [{ ...snapshotGame.report.moves[0], sacrificeLine: { ...before, pv: ['a2a4'] } }]
        }
      }
    ]) {
      await writeFile(snapshotPath, JSON.stringify({ games: [invalid] }))
      const result = run()
      assert.notEqual(result.status, 0)
      assert.match(
        result.stderr,
        /Snapshot (?:does not match|position does not match|PV does not match)/
      )
    }
    await writeFile(snapshotPath, JSON.stringify({ games: [snapshotGame] }))
    const result = run()
    assert.equal(result.status, 0, result.stderr)
    const output = JSON.parse(await readFile(outputPath, 'utf8'))
    assert.equal(output.evaluationSource, 'replayed-engine-snapshot')
    assert.equal(output.evaluationComparison.comparedCount, 1)
    assert.equal(output.evaluationComparison.meanAbsoluteError, 0.1)
    assert.equal(output.games[0].positions[0].playedMove, 'a2a3')
    assert.deepEqual(
      output.games[0].report.moves[0].verification,
      snapshotGame.report.moves[0].verification
    )
    assert.equal(output.perClass.miss.support, 0)
    assert.equal(output.perClass.miss.recall, null)
    assert.equal(output.perClass.brilliant.f1, null)
    assert.ok(
      output.coverageWarnings.some((warning: string) => warning.includes('No reference miss'))
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
