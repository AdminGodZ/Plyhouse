import assert from 'node:assert/strict'
import { test, mock } from 'node:test'
import { EventEmitter } from 'node:events'
import { PassThrough, Writable } from 'node:stream'
import * as childProcess from 'node:child_process'
import { syncBuiltinESMExports, createRequire } from 'node:module'
import { Chess, DEFAULT_POSITION } from 'chess.js'
import { EngineManager } from '../src/main/engines'
import { UciEngine } from '../src/main/uci'
import { MateEvidenceController } from '../src/main/mate-evidence-controller'
import { createGame, importPgn, addMove, mainline } from '../src/shared/game'
import { ANALYSIS_MODEL_VERSION, averageAccuracy } from '../src/shared/analysis'
import { annotateFinalBookMoves } from '../src/main/annotate-final-book'
import { Storage } from '../src/main/storage'
import { selectFirstEligible } from '../src/main/mate-evidence-core'
import {
  createMateEvidence,
  primaryReportSHA256,
  validateMateEvidence
} from '../src/main/review-mate-evidence'
import { profileHash } from '../src/main/mate-evidence-assets'
import { projectPlayedAfter } from '../src/shared/played-root-projection'
import type {
  GameDocument,
  EngineLine,
  MoveReview,
  ReviewReport,
  SearchRequest,
  SearchResult,
  EngineProfile
} from '../src/shared/types'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function stripAnnotation(report: ReviewReport): unknown {
  const { version, moves, ...rest } = report
  void version
  return {
    ...rest,
    moves: moves.map(({ classification, ...move }) => {
      void classification
      return move
    })
  }
}

test('actual EngineManager final pass cannot feed labels back into in-memory primary requests/work/confidence', async () => {
  assert.equal(ANALYSIS_MODEL_VERSION, 7)
  const game = importPgn('1. e4 e5 2. Nf3 Nc6 *'),
    nodes = mainline(game)
  const profile: EngineProfile = {
    id: 'stockfish',
    name: 'Stockfish 19 Full',
    bundled: true,
    options: { Hash: 32, Threads: 1 }
  }
  const requests: Omit<SearchRequest, 'id'>[] = [],
    commands: string[] = [],
    work: number[] = [],
    children: MemoryChild[] = []
  class MemoryChild extends EventEmitter {
    stdout = new PassThrough()
    stderr = new PassThrough()
    closed = false
    stdin = new Writable({
      write: (bytes, _encoding, done) => {
        for (const line of String(bytes).trim().split('\n')) {
          commands.push(line)
          queueMicrotask(() => this.respond(line))
        }
        done()
      }
    })
    multi = 1
    fen = DEFAULT_POSITION
    history: string[] = []
    emitLine(line: string): void {
      this.stdout.write(line + '\n')
    }
    respond(line: string): void {
      if (line === 'uci') {
        this.emitLine('id name Stockfish 19 in-memory fixture')
        for (const [name, type, rest] of [
          ['Threads', 'spin', 'default 1 min 1 max 16'],
          ['Hash', 'spin', 'default 32 min 1 max 1024'],
          ['MultiPV', 'spin', 'default 1 min 1 max 256'],
          ['Skill Level', 'spin', 'default 20 min 0 max 20'],
          ['UCI_LimitStrength', 'check', 'default false'],
          ['UCI_ShowWDL', 'check', 'default false']
        ])
          this.emitLine(`option name ${name} type ${type} ${rest}`)
        this.emitLine('uciok')
      } else if (line === 'isready') this.emitLine('readyok')
      else if (line.startsWith('setoption name MultiPV value '))
        this.multi = Number(line.split(' ').at(-1))
      else if (line.startsWith('position fen ')) {
        const [fen, moves] = line.slice(13).split(' moves ')
        this.fen = fen
        this.history = moves ? moves.split(' ') : []
      } else if (line.startsWith('go ')) {
        const board = new Chess(this.fen)
        for (const m of this.history)
          board.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] })
        const index = this.history.length,
          played = nodes[index].uci,
          legal = board.moves({ verbose: true }).map((m) => m.from + m.to + (m.promotion || ''))
        const best = index === 1 ? 'a7a6' : played,
          roots = [...new Set([best, played, ...legal])].slice(0, this.multi),
          depth = Number(line.match(/depth (\d+)/)?.[1] || 14)
        for (const [i, root] of roots.entries()) {
          const cp = index === 1 ? (root === played ? -100 : root === best ? 100 : 0) : 0
          this.emitLine(
            `info depth ${depth} multipv ${i + 1} score cp ${cp} wdl 500 0 500 nodes ${1000 + i} nps 1000 time 1 pv ${root}`
          )
        }
        work.push(1010)
        this.emitLine(`info depth ${depth + 1} score cp 0 lowerbound nodes 1010 time 2 pv ${best}`)
        this.emitLine(`bestmove ${best}`)
      } else if (line === 'quit') this.kill()
    }
    kill(): boolean {
      if (!this.closed) {
        this.closed = true
        queueMicrotask(() => {
          this.emit('exit', 0, null)
          this.stdout.end()
          this.stderr.end()
          this.emit('close', 0, null)
        })
      }
      return true
    }
  }
  const mutableProcess = createRequire(import.meta.url)('node:child_process') as typeof childProcess
  const spawnMock = mock.method(mutableProcess, 'spawn', () => {
    const child = new MemoryChild()
    children.push(child)
    return child as unknown as childProcess.ChildProcessWithoutNullStreams
  })
  syncBuiltinESMExports()
  const originalSearch = UciEngine.prototype.search
  const searchMock = mock.method(
    UciEngine.prototype,
    'search',
    function (
      this: UciEngine,
      request: SearchRequest,
      p: EngineProfile,
      update: (line: EngineLine) => void
    ): Promise<SearchResult> {
      const { id, ...tuple } = structuredClone(request)
      void id
      requests.push(tuple)
      return originalSearch.call(this, request, p, update)
    }
  )
  const storage = {
    engines: () => [structuredClone(profile)],
    engine: () => structuredClone(profile)
  } as unknown as Storage
  let confirmationCalls = 0
  const confirmationMock = mock.method(
    MateEvidenceController.prototype,
    'confirm',
    async (_game: GameDocument, primary: ReviewReport): Promise<Record<string, unknown>> => {
      confirmationCalls++
      assert.equal(primary.version, 8)
      assert.equal(primary.moves[2].classification, 'book')
      assert(!('mateEvidence' in primary))
      return {
        sourceFrame: null,
        primaryReport: primary,
        confirmation: { status: 'not-eligible' },
        budget: { attempts: 0, requestedNodesCharged: 0 }
      }
    }
  )
  const manager = new EngineManager(storage, '/not-executed/stockfish-19-single.js', {
    utilityPath: '/not-executed/utility.js'
  })
  const emitted: MoveReview[] = []
  let requestSnapshot: unknown, commandSnapshot: unknown, workSnapshot: unknown
  try {
    const result = await manager.review(
      { id: 'in-memory-only', game, engineId: profile.id, depth: 14, rating: 1500 },
      (p) => {
        if (p.move) emitted.push(structuredClone(p.move))
        if (p.completed === nodes.length) {
          requestSnapshot = structuredClone(requests)
          commandSnapshot = [...commands]
          workSnapshot = [...work]
        }
      }
    )
    assert.equal(result.version, 8)
    assert.equal(confirmationCalls, 1)
    assert.equal(children.length, 1)
    assert.deepEqual(requests, requestSnapshot)
    // Only the primary's normal quit command may follow its final progress event.
    assert.deepEqual(
      commands.filter((c) => c !== 'quit'),
      (commandSnapshot as string[]).filter((c) => c !== 'quit')
    )
    assert.deepEqual(work, workSnapshot)
    assert.equal(emitted.length, 4)
    assert.notEqual(emitted[1].classification, 'book')
    assert.notEqual(emitted[2].classification, 'book')
    assert.equal(result.moves[1].classification, emitted[1].classification)
    assert.equal(result.moves[2].classification, 'book')
    assert.equal(result.moves[3].classification, 'book')
    const control7: ReviewReport = {
      ...structuredClone(result),
      version: 7,
      moves: emitted,
      whiteAccuracy: averageAccuracy(emitted, game, 'w'),
      blackAccuracy: averageAccuracy(emitted, game, 'b')
    }
    assert.deepEqual(stripAnnotation(result), stripAnnotation(control7))
    assert.deepEqual(result, annotateFinalBookMoves(game, control7))
    assert(
      result.moves.every(
        (m, i) => JSON.stringify(m.verification) === JSON.stringify(emitted[i].verification)
      )
    )
  } finally {
    manager.dispose()
    searchMock.mock.restore()
    confirmationMock.mock.restore()
    spawnMock.mock.restore()
    syncBuiltinESMExports()
  }
})

test('old saved7 report is not reannotated; new8 sidecar binds after the final version/class identity', async () => {
  const directory = fs.mkdtempSync(join(tmpdir(), 'book-cache-no-engine-')),
    storage = new Storage(directory)
  await storage.initialize()
  const line = (cp: number, mate: number | null, pv: string[] = []): EngineLine => ({
    depth: 17,
    multipv: 1,
    cp,
    mate,
    pv,
    nodes: 100,
    nps: 1000
  })
  const oldGame = addMove(createGame(), 'e4'),
    oldReport: ReviewReport = {
      version: 7,
      engineId: 'native-fixture',
      engineName: 'Stockfish 19 fixture',
      depth: 14,
      rating: 1500,
      whiteRating: 1500,
      blackRating: 1500,
      completedAt: '2026-10-25T00:00:00.000Z',
      whiteAccuracy: 100,
      blackAccuracy: null,
      moves: [
        {
          nodeId: mainline(oldGame)[0].id,
          classification: 'best',
          before: line(0, null),
          after: line(0, null),
          alternatives: [],
          bestMove: 'e2e4',
          expectedPointsLoss: 0,
          accuracy: 100
        }
      ]
    }
  try {
    await storage.saveGame({ ...oldGame, review: oldReport })
    assert.deepEqual((await storage.loadGame(oldGame.id)).review, oldReport)
    assert.equal((await storage.loadGame(oldGame.id)).review!.moves[0].classification, 'best')
    const game = addMove(createGame('3k4/8/1K5R/4N3/8/8/8/8 w - - 15 95'), 'Kc6'),
      primary: ReviewReport = {
        ...structuredClone(oldReport),
        moves: [
          {
            ...oldReport.moves[0],
            nodeId: mainline(game)[0].id,
            classification: 'excellent',
            before: line(99998, 2),
            after: line(900, null),
            expectedPointsLoss: 0.002
          }
        ]
      }
    const final = annotateFinalBookMoves(game, primary),
      frame = selectFirstEligible(game, final)!
    const root: EngineLine = {
      depth: 24,
      multipv: 1,
      cp: 99995,
      mate: 5,
      nodes: 1000000,
      nps: 1000,
      pv: ['b6c6', 'd8e7', 'h6g6', 'e7e8', 'c6d6', 'e8f8', 'd6e6', 'f8e8', 'g6g8']
    }
    const profile: EngineProfile = {
      id: primary.engineId,
      name: primary.engineName,
      path: process.execPath,
      bundled: false,
      reviewBackend: 'native-stockfish',
      options: { Hash: 32, Threads: 1 }
    }
    const evidence = createMateEvidence(
      game,
      final,
      profile,
      {
        profileSHA256: profileHash(profile),
        assets: [{ path: process.execPath, sha256: 'a'.repeat(64) }]
      },
      {
        sourceFrame: frame,
        budget: { attempts: 1, requestedNodesCharged: 1000000, wallMs: 20 },
        confirmation: {
          status: 'engine-reports-winning-mate',
          rootEvidence: { line: root },
          childEvidence: { line: projectPlayedAfter(root, 'w', new Chess(frame.afterFen)) },
          actualReportedNodes: 1000000,
          engineReportedTimeMs: 1,
          rawScoreObservations: [{ depth: 24, unit: 'mate', rootRelative: 5, bound: false }],
          adverseSignals: [],
          provenance: { identity: { name: 'Stockfish 19 fixture' } },
          supervision: {
            transport: { executable: process.execPath, args: [] },
            engineSpawnReceipt: { pid: 123 },
            engineCloseAcknowledged: true,
            cleanupVerified: true,
            groupEmptyVerified: true
          }
        }
      }
    )
    assert(evidence)
    assert.equal(evidence.binding.primaryReportSHA256, primaryReportSHA256(final))
    assert.notEqual(evidence.binding.primaryReportSHA256, primaryReportSHA256(primary))
    final.mateEvidence = evidence
    assert(validateMateEvidence(evidence, game, final))
    assert.throws(() => annotateFinalBookMoves(game, final), /sidecar/)
    await storage.saveGame({ ...game, review: final })
    assert.deepEqual((await storage.loadGame(game.id)).review, final)
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})
