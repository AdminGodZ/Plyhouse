import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { Chess } from 'chess.js'
import { projectPlayedAfter } from '../src/shared/played-root-projection'
import { spawn } from 'node:child_process'
import { createGame, addMove, mainline } from '../src/shared/game'
import {
  sameReviewContext,
  reviewContextSignature,
  type ReviewMateEvidence
} from '../src/shared/mate-evidence'
import { Replay, selectFirstEligible, summarizeConfirmation } from '../src/main/mate-evidence-core'
import { MateEvidenceController } from '../src/main/mate-evidence-controller'
import { profileHash } from '../src/main/mate-evidence-assets'
import {
  createMateEvidence,
  primaryReportSHA256,
  validateMateEvidence,
  validateStoredMateEvidence
} from '../src/main/review-mate-evidence'
import { wireResult } from '../src/main/mate-evidence-wire'
import type { EngineProfile, ReviewReport, EngineLine } from '../src/shared/types'
const require = createRequire(import.meta.url),
  loader = require.resolve('tsx')
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
function sample(bundled = false): {
  game: ReturnType<typeof createGame>
  report: ReviewReport
  profile: EngineProfile
} {
  const game = addMove(createGame('3k4/8/1K5R/4N3/8/8/8/8 w - - 15 95'), 'Kc6')
  const options = { Hash: 32, Threads: 1 }
  const profile: EngineProfile = bundled
    ? { id: 'stockfish', name: 'Stockfish 19', bundled, options }
    : {
        id: 'native-fixture',
        name: 'Fixture',
        bundled,
        path: process.execPath,
        reviewBackend: 'native-stockfish',
        options
      }
  const line = (cp: number, mate: number | null, pv: string[] = []): EngineLine => ({
    depth: 17,
    multipv: 1,
    cp,
    mate,
    nodes: 100,
    nps: 1000,
    pv
  })
  const report: ReviewReport = {
    version: 7,
    engineId: profile.id,
    engineName: 'Stockfish 19 fixture',
    rating: 1500,
    whiteRating: 1500,
    blackRating: 1500,
    depth: 14,
    completedAt: '2026-10-25T00:00:00.000Z',
    whiteAccuracy: 81.1,
    blackAccuracy: 76.9,
    moves: [
      {
        nodeId: mainline(game)[0].id,
        classification: 'excellent',
        before: line(99998, 2, ['h6e6']),
        after: line(900, null),
        bestMove: 'h6e6',
        alternatives: [],
        expectedPointsLoss: 0.002,
        accuracy: 99
      }
    ]
  }
  return { game, profile, report }
}
/** With `file`, the evidence of a bundled engine that ran from that script. */
function sidecar(
  file?: string,
  bundled = !!file
): ReturnType<typeof sample> & { value: ReviewMateEvidence } {
  const args = file ? [resolve(file)] : []
  const files = [process.execPath, ...args, ...args.map((path) => path.replace(/js$/, 'wasm'))]
  const { game, report, profile } = sample(bundled),
    frame = selectFirstEligible(game, report)!
  const root: EngineLine = {
    depth: 24,
    multipv: 1,
    cp: 99995,
    mate: 5,
    pv: ['b6c6', 'd8e7', 'h6g6', 'e7e8', 'c6d6', 'e8f8', 'd6e6', 'f8e8', 'g6g8'],
    nodes: 1000000,
    nps: 1000
  }
  const child = { ...root, cp: 99996, mate: 4, pv: root.pv.slice(1) }
  const value = createMateEvidence(
    game,
    report,
    profile,
    {
      profileSHA256: profileHash(profile),
      assets: files.map((path) => ({ path, sha256: 'a'.repeat(64) }))
    },
    {
      sourceFrame: frame,
      confirmation: {
        status: 'engine-reports-winning-mate',
        rootEvidence: { line: root },
        childEvidence: { line: child },
        actualReportedNodes: 1000000,
        engineReportedTimeMs: 10,
        rawScoreObservations: [{ depth: 24, unit: 'mate', rootRelative: 5, bound: false }],
        adverseSignals: [],
        provenance: { identity: { name: 'Stockfish 19 fixture' } },
        supervision: {
          transport: { executable: process.execPath, args },
          engineSpawnReceipt: { pid: 123 },
          engineCloseAcknowledged: true,
          cleanupVerified: true,
          groupEmptyVerified: true
        }
      },
      budget: { attempts: 1, requestedNodesCharged: 1000000, wallMs: 20 }
    }
  )
  assert(value)
  return { game, report, profile, value }
}
test('typed neutral sidecar binds exact primary/node/history and never changes rank or scores', () => {
  const { game, report, value } = sidecar(),
    hash = primaryReportSHA256(report),
    original = JSON.stringify(report)
  assert.equal(value.status, 'supported')
  assert.equal(value.matingEfficiency, 'unresolved-unequal-depths')
  assert.equal(JSON.stringify(report), original)
  report.mateEvidence = value
  assert.equal(primaryReportSHA256(report), hash)
  assert(validateMateEvidence(value, game, report))
  assert.equal(report.moves[0].classification, 'excellent')
  assert.equal(report.whiteAccuracy, 81.1)
  assert.equal(value.optimalityProven, false)
})
test('evidence of the bundled Stockfish stays with its game, and Lite cannot pass for it', () => {
  const { game, report, value } = sidecar(undefined, true)
  assert.deepEqual([value.backend.kind, value.backend.args], ['full', []])
  assert(validateMateEvidence(value, game, report))
  const lite = structuredClone(value)
  lite.backend.kind = 'lite'
  lite.backend.engineId = lite.binding.engineId = 'stockfish-lite'
  assert.equal(validateMateEvidence(lite, game, { ...report, engineId: 'stockfish-lite' }), null)
})
test('evidence from the scripts of Plyhouse 1.6 and older stays with its game', () => {
  for (const [file, kept] of [
    ['stockfish-19.js', true],
    ['stockfish-19-single.js', true],
    ['stockfish-19-lite.js', false],
    ['stockfish-18.js', false]
  ] as const) {
    const { game, report, value } = sidecar('stockfish-19.js')
    assert.equal(value.backend.kind, 'full')
    const stored = JSON.parse(
      JSON.stringify(value).replaceAll('stockfish-19.', file.replace('js', ''))
    )
    assert.equal(validateMateEvidence(stored, game, report) !== null, kept, file)
  }
})
test('load validation drops corrupted/stale/oversized evidence while preserving the entire primary', () => {
  const { game, report, value } = sidecar()
  const mutations: ((x: typeof value) => void)[] = [
    (x) => {
      x.binding.engineId = 'foreign'
    },
    (x) => {
      x.binding.nodeId = 'foreign'
    },
    (x) => {
      x.binding.ply = 2
    },
    (x) => {
      x.binding.historySHA256 = 'b'.repeat(64)
    },
    (x) => {
      x.binding.primaryReportSHA256 = 'b'.repeat(64)
    },
    (x) => {
      x.binding.reviewContextSHA256 = 'b'.repeat(64)
    },
    (x) => {
      x.binding.afterFen = x.binding.parentFen
    },
    (x) => {
      x.root!.depth = 17
    },
    (x) => {
      x.projectedChild!.mate = 1
    },
    (x) => {
      x.root!.pv[1] = 'a1a8'
    },
    (x) => {
      x.work.requestedNodes = 0
    },
    (x) => {
      x.cleanup.groupEmpty = false
    },
    (x) => {
      x.work.wallMs = 5100
    },
    (x) => {
      x.backend.assetsMatchedPrimary = false
    },
    (x) => {
      x.backend.transportObserved = false
    },
    (x) => {
      x.observations[0].rootRelative = -1
    },
    (x) => {
      x.adverse = ['draw-claim']
    },
    (x) => {
      x.observations = new Array(129).fill(x.observations[0])
    }
  ]
  mutations.push(
    (x) => {
      x.observations = []
    },
    (x) => {
      x.observations = [{ depth: 1, unit: 'cp', rootRelative: 1, bound: false }]
    },
    (x) => {
      x.observations[0].bound = true
    },
    (x) => {
      x.observations[0].depth = 1
    },
    (x) => {
      x.observations[0].rootRelative = 4
    },
    (x) => {
      x.backend.assets = []
    },
    (x) => {
      x.backend.assets[0].path = '/not-the-executable'
    },
    (x) => {
      x.backend.kind = 'full'
    },
    (x) => {
      x.backend.reportedName = ''
    },
    (x) => {
      x.backend.reportedName = 'Unrelated Engine'
    },
    (x) => {
      x.backend.args = ['foreign.js']
    }
  )
  mutations.push((x) => {
    x.root!.cp = -Math.abs(x.root!.cp)
    x.projectedChild = projectPlayedAfter(x.root!, 'w', new Chess(x.binding.afterFen))
  })
  for (const mutate of mutations) {
    const bad = structuredClone(value)
    mutate(bad)
    const primary = structuredClone(report),
      original = JSON.stringify(primary)
    const stored = { ...game, review: { ...primary, mateEvidence: bad } }
    const clean = validateStoredMateEvidence(stored)
    assert.equal(clean.review!.mateEvidence, undefined, JSON.stringify(bad))
    assert.equal(JSON.stringify(clean.review), original)
  }
  assert.equal(
    validateMateEvidence({ ...value, adverse: ['x'.repeat(140000)] }, game, report),
    null
  )
})
test('navigation/annotation changes preserve context; changed mainline or rating inputs cannot accept a stale result', () => {
  const { game, report, value } = sidecar()
  assert(sameReviewContext(game, { ...game, currentId: game.rootId, title: 'Another title' }))
  const advanced = addMove(game, 'Ke7')
  assert(!sameReviewContext(game, advanced))
  assert.equal(validateMateEvidence(value, advanced, report), null)
  const rated = { ...game, headers: { ...game.headers, WhiteElo: '1600' } }
  assert(!sameReviewContext(game, rated))
  assert.equal(validateMateEvidence(value, rated, report), null)
})
test('selection checks its own deadline and malformed/source-mismatched utility results are rejected', () => {
  const { game, report, profile } = sample(),
    frame = selectFirstEligible(game, report)!
  assert.throws(() => selectFirstEligible(game, report, performance.now() - 1), /deadline/)
  const job = {
    frame,
    profile,
    bundledPath: '',
    runtime: process.execPath,
    chargedAtUTC: '',
    abortAtEpochMs: 0,
    hardAtEpochMs: 0
  }
  assert.throws(() => wireResult(null, job))
  assert.throws(() =>
    wireResult({ frame: { parentFen: 'foreign' }, status: 'engine-reports-winning-mate' }, job)
  )
})
test('a correct forced go cannot validate evidence searched from a different position command', () => {
  const { game, report, profile } = sample(),
    frame = selectFirstEligible(game, report)!
  const job = {
    frame,
    profile,
    bundledPath: '',
    runtime: process.execPath,
    chargedAtUTC: '',
    abortAtEpochMs: 0,
    hardAtEpochMs: 0
  }
  const evidence = summarizeConfirmation(
    job,
    { id: 'frame-check', bestMove: frame.move, engineName: 'Fixture', lines: [] },
    [
      { direction: 'in', text: `position fen ${frame.afterFen}`, elapsedMs: 0, atUTC: '' },
      {
        direction: 'in',
        text: `go nodes 1000000 searchmoves ${frame.move}`,
        elapsedMs: 0,
        atUTC: ''
      },
      {
        direction: 'out',
        text: 'info depth 24 score mate 5 nodes 1000000 pv b6c6 d8e7 h6g6 e7e8 c6d6 e8f8 d6e6 f8e8 g6g8',
        elapsedMs: 1,
        atUTC: ''
      },
      {
        direction: 'out',
        text: 'info depth 25 score mate 5 lowerbound nodes 1000000 pv b6c6',
        elapsedMs: 2,
        atUTC: ''
      }
    ],
    null
  )
  assert.equal(evidence.queryCoherentPositiveMate, false)
  assert(
    (evidence.adverseSignals as { kind: string }[]).some(
      (x) => x.kind === 'result-or-node-root-command-mismatch'
    )
  )
})
test('the same engine ID with changed options cannot reuse the primary backend snapshot', async () => {
  const { game, report, profile } = sample(),
    c = new MateEvidenceController({
      utilityScript: '/not-launched',
      cwd: process.cwd(),
      snapshotRequired: true,
      snapshot: { profileSHA256: profileHash(profile), assets: [] }
    })
  const result = await c.confirm(
    game,
    report,
    { ...profile, options: { Hash: 64, Threads: 1 } },
    ''
  )
  assert.equal((result.confirmation as { status: string }).status, 'skipped-unsupported')
  assert.deepEqual(
    result.budget && {
      attempts: (result.budget as { attempts: number }).attempts,
      nodes: (result.budget as { requestedNodesCharged: number }).requestedNodesCharged
    },
    { attempts: 0, nodes: 0 }
  )
  c.dispose()
})
test(
  'unverifiable cleanup remains owned and blocks new work until a synchronous rescue is verified',
  { timeout: 8000 },
  async () => {
    const directory = fs.mkdtempSync(join(tmpdir(), 'mate-production-rescue-')),
      script = join(directory, 'resistant.cjs')
    fs.writeFileSync(script, "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)")
    const { game, report, profile } = sample(),
      originalKill = process.kill,
      leases: (number | null)[] = []
    let pid = 0
    const c = new MateEvidenceController({
      utilityScript: script,
      tsxLoader: loader,
      cwd: directory,
      onLease: (value) => {
        leases.push(value)
        if (value) pid = value
      }
    })
    try {
      // Simulate a permission-denied group probe without changing the real child's
      // identity or sending any signal to an unrelated process.
      process.kill = ((target: number, signal?: number | NodeJS.Signals) => {
        if (target === -pid && signal === 0)
          throw Object.assign(new Error('probe unavailable'), { code: 'EPERM' })
        return originalKill(target, signal)
      }) as typeof process.kill
      const result = await c.confirm(game, report, profile, '')
      assert.equal((result.confirmation as { status: string }).status, 'cleanup-unverified')
      assert.equal(c.hasRetainedCleanup, true)
      assert.equal(leases.at(-1), pid)
      assert(alive(pid))
      const blocked = new MateEvidenceController({
        utilityScript: '/not-launched',
        cwd: directory,
        blockedReason: 'Previous cleanup remains quarantined'
      })
      const skipped = await blocked.confirm(game, report, profile, '')
      assert.equal((skipped.confirmation as { status: string }).status, 'skipped-unsupported')
      assert.equal((skipped.budget as { attempts: number }).attempts, 0)
      blocked.dispose()
      process.kill = originalKill
      c.dispose()
      for (let n = 0; n < 100 && c.hasRetainedCleanup; n++) await sleep(10)
      assert.equal(c.hasRetainedCleanup, false)
      assert.equal(leases.at(-1), null)
      assert(!alive(pid))
    } finally {
      process.kill = originalKill
      c.dispose()
      if (pid && alive(pid)) {
        try {
          originalKill(-pid, 'SIGKILL')
        } catch {
          /* already closed */
        }
      }
      fs.rmSync(directory, { recursive: true, force: true })
    }
  }
)
test('malformed trace and throwing lease callback close safely; cancelled repeat retains its charged ledger', async () => {
  const directory = fs.mkdtempSync(join(tmpdir(), 'mate-production-wire-'))
  try {
    for (const throwing of [false, true]) {
      const script = join(directory, `${throwing}.cjs`)
      fs.writeFileSync(
        script,
        `const j=JSON.parse(Buffer.from(process.argv[2],'base64'));process.send({type:'trace',attemptToken:j.attemptToken,event:{direction:'out',text:null}});setInterval(()=>{},1000);`
      )
      const { game, report, profile } = sample(),
        original = JSON.stringify(report)
      const c = new MateEvidenceController({
        utilityScript: script,
        tsxLoader: loader,
        cwd: directory,
        onLease: throwing
          ? () => {
              throw new Error('lease-storage-unavailable')
            }
          : undefined
      })
      const result = await c.confirm(game, report, profile, '')
      const e = result.confirmation as {
        status: string
        supervision: { cleanupVerified: boolean; utilityPid: number }
      }
      assert.match(e.status, throwing ? /lease-callback/ : /invalid-utility-trace/)
      assert(e.supervision.cleanupVerified)
      assert(!alive(e.supervision.utilityPid))
      assert.equal(c.hasRetainedCleanup, false)
      c.dispose()
      const repeat = await c.confirm(game, report, profile, '')
      assert.deepEqual(repeat.budget, { attempts: 1, requestedNodesCharged: 1000000 })
      assert.equal(JSON.stringify(report), original)
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})
test(
  'immediate host exit after dispose synchronously kills a TERM-resistant utility and descendant',
  { timeout: 8000 },
  async () => {
    const directory = fs.mkdtempSync(join(tmpdir(), 'mate-production-shutdown-')),
      ready = join(directory, 'ready'),
      pidsFile = join(directory, 'pids.json'),
      utility = join(directory, 'resistant.cjs'),
      host = join(directory, 'host.mjs'),
      input = join(directory, 'input.json')
    const data = sample()
    fs.writeFileSync(input, JSON.stringify(data))
    const descendant = `const fs=require('node:fs');process.on('SIGTERM',()=>{});fs.writeFileSync(${JSON.stringify(ready)},'ready');setInterval(()=>{},1000)`
    fs.writeFileSync(
      utility,
      `const fs=require('node:fs'),{spawn}=require('node:child_process');process.on('SIGTERM',()=>{});const c=spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:'ignore'});const t=setInterval(()=>{if(fs.existsSync(${JSON.stringify(ready)})){clearInterval(t);fs.writeFileSync(${JSON.stringify(pidsFile)},JSON.stringify({utility:process.pid,descendant:c.pid}));}},5);setInterval(()=>{},1000);`
    )
    fs.writeFileSync(
      host,
      `import fs from 'node:fs';import {MateEvidenceController} from ${JSON.stringify(resolve('src/main/mate-evidence-controller.ts'))};const {game,report,profile}=JSON.parse(fs.readFileSync(${JSON.stringify(input)}));const c=new MateEvidenceController({utilityScript:${JSON.stringify(utility)},tsxLoader:${JSON.stringify(loader)},cwd:${JSON.stringify(directory)}});c.confirm(game,report,profile,'').catch(()=>{});const t=setInterval(()=>{if(fs.existsSync(${JSON.stringify(pidsFile)})){c.dispose();fs.writeFileSync(${JSON.stringify(join(directory, 'disposed'))},'synchronous-dispose-returned');process.exit(0)}},5);`
    )
    const child = spawn(process.execPath, ['--import', loader, host], {
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const hostDeadline = setTimeout(() => child.kill('SIGKILL'), 6000)
    let diagnostics = ''
    child.stderr.on('data', (x) => {
      diagnostics += x
    })
    let pids: { utility: number; descendant: number } | null = null
    try {
      const code = await new Promise<number | null>((resolve) => child.once('close', resolve))
      assert.equal(code, 0, diagnostics)
      assert(fs.existsSync(join(directory, 'disposed')))
      pids = JSON.parse(fs.readFileSync(pidsFile, 'utf8'))
      for (let n = 0; n < 100 && (alive(pids!.utility) || alive(pids!.descendant)); n++)
        await sleep(10)
      assert(!alive(pids!.utility))
      assert(!alive(pids!.descendant))
      assert.throws(() => process.kill(-pids!.utility, 0), { code: 'ESRCH' })
    } finally {
      clearTimeout(hostDeadline)
      if (!pids && fs.existsSync(pidsFile)) pids = JSON.parse(fs.readFileSync(pidsFile, 'utf8'))
      if (pids && alive(pids.utility)) {
        try {
          process.kill(-pids.utility, 'SIGKILL')
        } catch {
          /* already gone */
        }
      }
      child.kill('SIGKILL')
      fs.rmSync(directory, { recursive: true, force: true })
    }
  }
)

function intendedClaimCandidate(
  start: string,
  moves: string[],
  rootPV: string[]
): ReturnType<typeof sample> & { value: ReviewMateEvidence } {
  let game = createGame(start)
  for (const move of moves) game = addMove(game, move)
  const { report, profile } = sample(),
    nodes = mainline(game),
    mover = nodes.at(-1)!.fen.split(' ')[1] === 'b' ? 'w' : 'b',
    sign = mover === 'w' ? 1 : -1
  report.moves = nodes.map((node) => ({
    nodeId: node.id,
    classification: 'excellent',
    before: { depth: 17, multipv: 1, cp: 0, mate: null, pv: [], nodes: 100, nps: 1000 },
    after: { depth: 17, multipv: 1, cp: sign * 900, mate: null, pv: [], nodes: 100, nps: 1000 },
    bestMove: node.uci,
    alternatives: [],
    expectedPointsLoss: 0.002,
    accuracy: 99
  }))
  report.moves.at(-1)!.before.mate = sign * 2
  report.moves.at(-1)!.before.cp = sign * 99998
  const frame = selectFirstEligible(game, report)!,
    value = structuredClone(sidecar().value)
  const sha = (text: string): string => createHash('sha256').update(text).digest('hex')
  value.binding = {
    ...value.binding,
    gameId: game.id,
    engineId: profile.id,
    nodeId: frame.nodeId,
    ply: frame.ply,
    move: frame.move,
    initialFen: frame.history.initialFen,
    parentFen: frame.parentFen,
    afterFen: frame.afterFen,
    historyPlies: frame.history.moves.length,
    historySHA256: frame.historySHA256,
    reviewContextSHA256: sha(reviewContextSignature(game)),
    primaryReportSHA256: primaryReportSHA256(report),
    profileSHA256: profileHash(profile)
  }
  value.root = {
    depth: 24,
    multipv: 1,
    cp: sign * 99998,
    mate: sign * 2,
    pv: rootPV,
    nodes: 1000000,
    nps: 1000
  }
  const after = new Chess(frame.history.initialFen)
  for (const move of [...frame.history.moves, frame.move])
    after.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] })
  value.projectedChild = projectPlayedAfter(value.root, mover, after)
  value.observations = [{ depth: 24, unit: 'mate', rootRelative: 2, bound: false }]
  return { game, report, profile, value }
}
test('supported load validation rejects defensive fifty-move claims by intended move in both color frames', () => {
  for (const fixture of [
    { start: '3k4/8/1K5R/4N3/8/8/8/8 w - - 98 95', move: 'Re6', pv: ['h6e6', 'd8c8', 'e6e8'] },
    { start: '8/8/8/8/4n3/1k5r/8/3K4 b - - 98 95', move: 'Re3', pv: ['h3e3', 'd1c1', 'e3e1'] }
  ]) {
    const { game, report, value } = intendedClaimCandidate(
      fixture.start,
      [fixture.move],
      fixture.pv
    )
    const b = new Chess(fixture.start)
    b.move(fixture.move)
    b.move({ from: fixture.pv[1].slice(0, 2), to: fixture.pv[1].slice(2, 4) })
    assert.equal(Number(b.fen().split(' ')[4]), 100)
    assert.equal(validateMateEvidence(value, game, report), null)
  }
})
test('supported load validation rejects a defensive third repetition by intended move from full history', () => {
  const start = '2k5/8/1K2R3/4N3/8/8/8/8 w - - 0 95'
  const moves = ['Rh6', 'Kd8', 'Re6', 'Kc8', 'Rh6', 'Kd8', 'Re6']
  const { game, report, value } = intendedClaimCandidate(start, moves, ['h6e6', 'd8c8', 'e6e8'])
  const b = new Chess(start)
  for (const move of moves) b.move(move)
  assert.equal(b.isThreefoldRepetition(), false)
  b.move('Kc8')
  assert.equal(b.isThreefoldRepetition(), true)
  assert.equal(validateMateEvidence(value, game, report), null)
})

/** The rules as they were before positions were counted: from the whole game, for each question. */
function rebuiltRules(board: Chess): ReturnType<Replay['rules']> {
  const position = (fen: string): string => fen.split(' ').slice(0, 4).join(' '),
    history = board.history({ verbose: true }),
    repeated = [history[0]?.before ?? board.fen(), ...history.map((move) => move.after)].filter(
      (fen) => position(fen) === position(board.fen())
    ).length,
    halfmove = Number(board.fen().split(' ')[4])
  const automatic = board.isCheckmate()
    ? 'checkmate'
    : board.isStalemate()
      ? 'stalemate'
      : board.isInsufficientMaterial()
        ? 'insufficient-material'
        : repeated >= 5
          ? 'fivefold'
          : halfmove >= 150
            ? 'seventy-five-move'
            : null
  return { automatic, claimable: automatic !== 'checkmate' && (repeated >= 3 || halfmove >= 100) }
}
/** Plays the game both ways and returns what the rules said at each position. */
function replayed(start: string, moves: string[]): string[] {
  const board = new Chess(start),
    replay = new Replay(start, [])
  const said = [replay.rules()]
  assert.deepEqual(said[0], rebuiltRules(board), start)
  for (const move of moves) {
    board.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] })
    replay.play(move)
    said.push(replay.rules())
    assert.equal(replay.board.fen(), board.fen())
    assert.deepEqual(said.at(-1), rebuiltRules(board), `${start} ${moves.join(' ')}`)
  }
  assert.deepEqual(new Replay(start, moves).rules(), said.at(-1))
  return said.map(({ automatic, claimable }) => automatic ?? (claimable ? 'claimable' : 'none'))
}
test('counted positions give the same endings and claims as rebuilding the game', () => {
  const round = ['e1e2', 'e8e7', 'e2e1', 'e7e8'],
    rounds = (n: number): string[] => Array.from({ length: n }, () => round).flat()
  // The start counts as the first time, and the move counters do not matter.
  const kings = replayed('4k3/8/8/8/8/8/8/R3K3 w - - 7 40', rounds(4))
  assert.deepEqual(
    [kings[7], kings[8], kings[15], kings[16]],
    ['none', 'claimable', 'claimable', 'fivefold']
  )
  // The first position could still castle, or take en passant, so it does not count.
  const castling = replayed('4k3/8/8/8/8/8/8/R3K3 w Q - 0 1', rounds(3))
  assert.deepEqual([castling[8], castling[9], castling[12]], ['none', 'claimable', 'claimable'])
  const enPassant = replayed('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2', rounds(3))
  assert.deepEqual([enPassant[8], enPassant[9], enPassant[12]], ['none', 'claimable', 'claimable'])
  // The counter of the start position goes on, and a pawn move sets it back.
  assert.deepEqual(replayed('4k3/8/8/8/8/8/P7/R3K3 w - - 98 90', ['a1b1', 'e8e7', 'a2a3']), [
    'none',
    'none',
    'claimable',
    'none'
  ])
  assert.deepEqual(replayed('4k3/8/8/8/8/8/8/R3K3 w - - 148 120', ['a1b1', 'e8e7']), [
    'claimable',
    'claimable',
    'seventy-five-move'
  ])
  assert.equal(
    replayed('7k/8/5K2/8/8/8/8/6Q1 w - - 0 1', ['f6f7', 'h8h7', 'g1h1']).at(-1),
    'checkmate'
  )
  // Mate counts, whatever the counter says.
  assert.equal(replayed('6k1/8/6K1/8/8/8/8/R7 w - - 149 90', ['a1a8']).at(-1), 'checkmate')
  assert.equal(replayed('7k/8/6K1/8/8/8/8/5Q2 w - - 0 1', ['f1f7']).at(-1), 'stalemate')
  assert.equal(
    replayed('4k3/8/8/8/8/8/4p3/4K3 w - - 0 1', ['e1e2']).at(-1),
    'insufficient-material'
  )
})
test('counted positions agree with rebuilding the game in random games', () => {
  let seed = 7
  const random = (n: number): number =>
    ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) >> 8) % n
  const seen = new Set<string>()
  for (const start of [
    new Chess().fen(),
    'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1',
    '4k3/8/8/8/8/8/8/R3K2R w KQ - 120 60',
    '3k4/8/1K5R/8/8/8/8/8 w - - 80 95'
  ]) {
    const board = new Chess(start),
      moves: string[] = []
    while (moves.length < 40 && !board.isCheckmate() && !board.isStalemate()) {
      const all = board.moves({ verbose: true }),
        last = board.history({ verbose: true }).at(-2)
      // Mostly back to where the piece came from, which repeats positions.
      const back = all.find((move) => move.from === last?.to && move.to === last.from)
      const move = back && random(8) ? back : all[random(all.length)]
      board.move(move.san)
      moves.push(move.from + move.to + (move.promotion ?? ''))
    }
    for (const what of replayed(start, moves)) seen.add(what)
  }
  assert(seen.has('none') && seen.has('claimable') && seen.has('fivefold'), [...seen].join())
})
test('checking stored evidence plays the game and its line once', (t) => {
  const start = '2k5/8/1K2R3/4N3/8/8/8/8 w - - 0 95',
    moves = ['Rh6', 'Kd8', 'Re6'],
    line = ['h6e6', 'd8c8', 'e6e8']
  const { game, report, value } = intendedClaimCandidate(start, moves, line)
  const played = t.mock.method(Chess.prototype, 'move'),
    rebuilt = t.mock.method(Chess.prototype, 'history')
  assert.deepEqual(validateMateEvidence(value, game, report), value)
  // The first move of the line is the last one of the game.
  assert.equal(played.mock.callCount(), moves.length + line.length - 1)
  assert.equal(rebuilt.mock.callCount(), 0)
})
