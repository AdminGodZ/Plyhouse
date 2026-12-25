import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { importPgn, mainline } from '../src/shared/game'
import { ANALYSIS_MODEL_VERSION } from '../src/shared/analysis'
import {
  currentReviewBenchmarkIdentity,
  replayCurrentReviewSnapshot
} from '../scripts/review-benchmark-replay'
import type { ReviewReport, EngineLine } from '../src/shared/types'
import type { ReviewMateEvidence } from '../src/shared/mate-evidence'

function fixture(): {
  game: ReturnType<typeof importPgn>
  saved: {
    report: ReviewReport
    positions: { beforeFen: string; afterFen: string; playedMove: string }[]
    work: { marker: string }
  }
  pgn: string
} {
  const pgn = '1. e4 e5 2. Nf3 Nc6 *',
    game = importPgn(pgn),
    nodes = mainline(game)
  const line = (cp: number, root: string): EngineLine => ({
    depth: 17,
    multipv: 1,
    cp,
    mate: null,
    pv: [root],
    nodes: 100,
    nps: 1000
  })
  const report: ReviewReport = {
    version: 6,
    engineId: 'snapshot-fixture',
    engineName: 'Recorded fixture, no engine',
    depth: 14,
    rating: 1500,
    whiteRating: 1500,
    blackRating: 1500,
    completedAt: '2026-01-01T00:00:00.000Z',
    whiteAccuracy: 12.3,
    blackAccuracy: 45.6,
    moves: nodes.map((node, i) => {
      const before = line(i === 1 ? -100 : 0, i === 1 ? 'a7a6' : node.uci),
        played = line(i === 1 ? 100 : 0, node.uci)
      return {
        nodeId: node.id,
        classification: 'best',
        before,
        after: { ...played, pv: [] },
        alternatives: i === 1 ? [before, played] : [played],
        bestMove: before.pv[0],
        expectedPointsLoss: 0,
        accuracy: 100,
        verification: {
          initialDepth: 14,
          finalDepth: 17,
          reasons: ['root-instability'],
          unresolved: true,
          remainingReasons: ['root-instability']
        }
      }
    }),
    mateEvidence: {
      binding: { primaryReportSHA256: 'stale-source-hash' }
    } as unknown as ReviewMateEvidence
  }
  const saved = {
    report,
    positions: nodes.map((node) => ({
      beforeFen: game.nodes[node.parentId!].fen,
      afterFen: node.fen,
      playedMove: node.uci
    })),
    work: { marker: 'recorded-work-only' }
  }
  return { game, saved, pgn }
}
function withoutAnnotations(report: ReviewReport): unknown {
  const { version, moves, ...rest } = report
  void version
  return {
    ...rest,
    moves: moves.map(({ classification, ...m }) => {
      void classification
      return m
    })
  }
}
test('current benchmark metadata distinguishes final8 from primary7 and rejects mislabeled live7', () => {
  assert.equal(ANALYSIS_MODEL_VERSION, 7)
  assert.deepEqual(currentReviewBenchmarkIdentity(), {
    modelVersion: 8,
    primaryModelVersion: 7,
    finalReportVersion: 8,
    annotationStage: 'final-book-v1-after-complete-primary'
  })
  assert.throws(() => currentReviewBenchmarkIdentity({ version: 7 } as ReviewReport), /version 8/)
})
test('pure snapshot replay grades sequential primary7, then annotates8, retaining confidence/work and dropping stale sidecar', () => {
  const { game, saved } = fixture(),
    original = JSON.stringify(saved),
    replay = replayCurrentReviewSnapshot(
      game,
      saved,
      1500,
      'pure fixture',
      '2026-10-25T00:00:00.000Z'
    )
  assert.equal(replay.primary7.version, 7)
  assert.equal(replay.report.version, 8)
  assert.notEqual(replay.primary7.moves[1].classification, 'book')
  assert.notEqual(replay.primary7.moves[2].classification, 'book')
  assert.equal(replay.report.moves[1].classification, replay.primary7.moves[1].classification)
  assert.equal(replay.report.moves[2].classification, 'book')
  assert.equal(replay.report.moves[3].classification, 'book')
  assert.deepEqual(withoutAnnotations(replay.report), withoutAnnotations(replay.primary7))
  assert.equal(JSON.stringify(saved), original)
  assert(!('mateEvidence' in replay.primary7))
  assert(!('mateEvidence' in replay.report))
  assert.equal(replay.provenance.preboundMateEvidenceDiscarded, true)
  assert.equal(replay.provenance.sourceReportVersion, 6)
  assert.equal(replay.provenance.sourceCompletedAt, saved.report.completedAt)
  assert.equal(replay.provenance.sourceConfidence, 'retained-source-metadata-not-recomputed')
  for (const [i, move] of replay.report.moves.entries())
    assert.deepEqual(move.verification, saved.report.moves[i].verification)
  assert.equal(replay.report.whiteAccuracy, replay.primary7.whiteAccuracy)
  assert.equal(replay.report.blackAccuracy, replay.primary7.blackAccuracy)
})
test(
  'canonical replay CLI reports8/primary7 and never rebinds source sidecar, without a live backend',
  { timeout: 10000 },
  () => {
    const { saved, pgn } = fixture(),
      directory = fs.mkdtempSync(join(tmpdir(), 'book-replay-cli-no-engine-'))
    const reference = join(directory, 'reference.json'),
      snapshot = join(directory, 'snapshot.json'),
      output = join(directory, 'output.json')
    try {
      fs.writeFileSync(
        reference,
        JSON.stringify([
          {
            name: 'Synthetic CLI only',
            source: 'synthetic-book-replay',
            pgn,
            capturedAt: '2026-10-25',
            depth: 14,
            rating: 1500
          }
        ])
      )
      const work = {
        searches: [],
        searchedNodes: 12345,
        searchElapsedMs: 99,
        searchCount: 0,
        rawEngineIdentities: ['Recorded only']
      }
      fs.writeFileSync(
        snapshot,
        JSON.stringify({
          games: [
            {
              ...saved,
              source: 'synthetic-book-replay',
              pgnSHA256: createHash('sha256').update(pgn).digest('hex'),
              work
            }
          ]
        })
      )
      const result = spawnSync(
        process.execPath,
        [
          '--import',
          'tsx',
          resolve('scripts/compare-reviews.ts'),
          reference,
          output,
          '--replay',
          snapshot
        ],
        { encoding: 'utf8' }
      )
      assert.equal(result.status, 0, result.stderr)
      const json = JSON.parse(fs.readFileSync(output, 'utf8'))
      assert.equal(json.modelVersion, 8)
      assert.equal(json.primaryModelVersion, 7)
      assert.equal(json.finalReportVersion, 8)
      assert.equal(json.evaluationSource, 'replayed-engine-snapshot')
      assert.equal(json.games[0].report.version, 8)
      assert.equal(json.games[0].primaryModelVersion, 7)
      assert.equal(json.games[0].finalReportVersion, 8)
      assert.equal(json.games[0].replayProvenance.sourceReportVersion, 6)
      assert.equal(json.games[0].replayProvenance.preboundMateEvidenceDiscarded, true)
      assert(!('mateEvidence' in json.games[0].report))
      assert.deepEqual(json.games[0].work, work)
      assert(json.provenance.sourceSHA256['src/main/annotate-final-book.ts'])
      assert(json.provenance.sourceSHA256['scripts/review-benchmark-replay.ts'])
    } finally {
      fs.rmSync(directory, { recursive: true, force: true })
    }
  }
)
