import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { join, resolve, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { createGame, addMove, mainline } from '../src/shared/game'
import type { EngineProfile, ReviewReport, EngineLine, GameDocument } from '../src/shared/types'
import { MateEvidenceController } from '../src/main/mate-evidence-controller'
import {
  selectFirstEligible,
  summarizeConfirmation,
  type UtilityJob
} from '../src/main/mate-evidence-core'
import { engineTransport, type UciTraceEvent } from '../src/main/uci'
interface TestEvidence {
  status: string
  rootEvidence: { line: EngineLine; attainedDepth: number }
  childEvidence: { line: EngineLine }
  primaryAfterDepth: number
  matingEfficiency: string
  frame: { rootSideToMove: string; childSideToMove: string }
  provenance: { transport: { executable: string; args: string[] } }
  supervision: { utilityExit: unknown; cleanupDeadlineMet: boolean }
}
interface TestBudget {
  attempts: number
  hardKillIssued: boolean
  wallMs: number
}

const require = createRequire(import.meta.url),
  loader = require.resolve('tsx')
const utility = resolve('src/main/mate-evidence-utility.ts')
const line = (cp: number, mate: number | null, pv: string[]): EngineLine => ({
  depth: 17,
  multipv: 1,
  cp,
  mate,
  pv,
  nodes: 10,
  nps: 1000,
  wdl: [1000, 0, 0]
})
function primary(profile: EngineProfile): { game: GameDocument; report: ReviewReport } {
  const game = addMove(createGame('3k4/8/1K5R/4N3/8/8/8/8 w - - 15 95'), 'Kc6'),
    node = mainline(game)[0]
  const report: ReviewReport = {
    version: 7,
    engineId: profile.id,
    engineName: profile.name,
    depth: 14,
    rating: 1500,
    whiteRating: 1500,
    blackRating: 1500,
    completedAt: '2026-10-25T00:00:00.000Z',
    whiteAccuracy: 81.1,
    blackAccuracy: 76.9,
    moves: [
      {
        nodeId: node.id,
        classification: 'excellent',
        before: line(99998, 2, ['h6e6', 'd8c8', 'e6e8']),
        after: line(900, null, []),
        alternatives: [line(99998, 2, ['h6e6', 'd8c8', 'e6e8'])],
        bestMove: 'h6e6',
        expectedPointsLoss: 0.002,
        accuracy: 99,
        verification: {
          initialDepth: 14,
          finalDepth: 17,
          reasons: ['mate'],
          unresolved: true,
          remainingReasons: ['mate']
        }
      }
    ]
  }
  return { game, report }
}
function freeze(value: unknown): void {
  if (value && typeof value === 'object') {
    Object.freeze(value)
    for (const child of Object.values(value)) freeze(child)
  }
}
async function fixture(
  mode = 'normal'
): Promise<{ directory: string; log: string; full: string; native: string }> {
  const directory = await mkdtemp(join(tmpdir(), 'mate-v3-fixture-')),
    log = join(directory, 'commands.jsonl')
  const body = `const fs=require('node:fs'),mode=${JSON.stringify(mode)};if(mode==='startup-hang')process.on('SIGTERM',()=>{});require('node:readline').createInterface({input:process.stdin}).on('line',line=>{fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({pid:process.pid,line,script:process.argv[1],electron:process.env.ELECTRON_RUN_AS_NODE})+'\\n');if(line==='uci'){console.log('id name Stockfish 19 fixture');for(const[name,type,rest]of[['Threads','spin','default 1 min 1 max 16'],['Hash','spin','default 16 min 1 max 1024'],['MultiPV','spin','default 1 min 1 max 256'],['Skill Level','spin','default 20 min 0 max 20'],['UCI_LimitStrength','check','default false'],['UCI_ShowWDL','check','default false']])console.log('option name '+name+' type '+type+' '+rest);if(mode!=='startup-hang')console.log('uciok')}else if(line==='isready')console.log('readyok');else if(line.startsWith('go ')){if(mode==='search-hang')return;console.log('info depth 24 multipv 1 score mate 5 wdl 1000 0 0 nodes 123 time 1 pv b6c6 d8e7 h6g6 e7e8 c6d6 e8f8 d6e6 f8e8 g6g8');console.log('info depth 25 score mate 5 lowerbound nodes 124 time 2 pv b6c6');console.log('bestmove b6c6')}else if(line==='quit'&&mode!=='startup-hang')process.exit(0)});`
  for (const file of ['stockfish-19-single.js', 'stockfish-19-lite-single.js'])
    await writeFile(join(directory, file), body)
  const native = join(directory, 'stockfish-native.cjs')
  await writeFile(native, `#!${process.execPath}\n` + body, { mode: 0o755 })
  return { directory, log, full: join(directory, 'stockfish-19-single.js'), native }
}
const profile = (kind: string, f: { native: string }): EngineProfile =>
  kind === 'native'
    ? {
        id: 'native-fixture',
        name: 'Stockfish 19',
        path: f.native,
        bundled: false,
        reviewBackend: 'native-stockfish',
        options: { Hash: 32, Threads: 1 }
      }
    : {
        id: kind === 'full' ? 'stockfish' : 'stockfish-lite',
        name: kind,
        bundled: true,
        options: { Hash: kind === 'full' ? 32 : 16, Threads: 1 }
      }

test('Native, Full and Lite share the factory and one cold node path with no primary mutation', async () => {
  const f = await fixture()
  try {
    for (const kind of ['native', 'full', 'lite']) {
      const p = profile(kind, f),
        { game, report } = primary(p),
        original = JSON.stringify(report)
      freeze(game)
      freeze(report)
      const controller = new MateEvidenceController({
        utilityScript: utility,
        tsxLoader: loader,
        cwd: process.cwd()
      })
      const result = await controller.confirm(game, report, p, f.full),
        evidence = result.confirmation as TestEvidence
      assert.equal(evidence.status, 'engine-reports-winning-mate', JSON.stringify(evidence))
      assert.equal(JSON.stringify(result.primaryReport), original)
      assert.equal(evidence.rootEvidence.line.mate, 5)
      assert.equal(evidence.childEvidence.line.mate, 4)
      assert.equal(evidence.rootEvidence.attainedDepth, 24)
      assert.equal(evidence.primaryAfterDepth, 17)
      assert.equal(evidence.matingEfficiency, 'unresolved-unequal-attained-depths')
      const transport = evidence.provenance.transport
      assert.equal(transport.executable, kind === 'native' ? f.native : process.execPath)
      if (kind !== 'native')
        assert.equal(
          basename(transport.args[0]),
          kind === 'full' ? 'stockfish-19-single.js' : 'stockfish-19-lite-single.js'
        )
      const second = await controller.confirm(game, report, p, f.full)
      assert.equal((second.confirmation as TestEvidence).status, 'not-run-budget')
      const descriptor = engineTransport(
        p,
        kind === 'lite' ? join(f.directory, 'stockfish-19-lite-single.js') : f.full
      )
      assert.equal(
        descriptor.env.ELECTRON_RUN_AS_NODE,
        kind === 'native' ? process.env.ELECTRON_RUN_AS_NODE : '1'
      )
    }
    const events = (await readFile(f.log, 'utf8'))
      .trim()
      .split('\n')
      .map((x) => JSON.parse(x))
    assert.equal(
      events.filter((x) => x.line.startsWith('go nodes 1000000 searchmoves b6c6')).length,
      3
    )
    assert(events.some((x) => x.line === 'setoption name Hash value 16'))
  } finally {
    await rm(f.directory, { recursive: true, force: true })
  }
})
test('selection is chronological and invalid primary provenance or unsupported profile cannot fall back', async () => {
  const f = await fixture()
  try {
    const p = profile('native', f),
      { game, report } = primary(p)
    assert.equal(selectFirstEligible(game, report)!.ply, 1)
    report.moves[0].nodeId = 'tampered'
    const c = new MateEvidenceController({
      utilityScript: utility,
      tsxLoader: loader,
      cwd: process.cwd()
    })
    assert.equal(
      ((await c.confirm(game, report, p, f.full)).confirmation as TestEvidence).status,
      'invalid-primary-provenance'
    )
    const valid = primary(p)
    assert.equal(
      (
        (await c.confirm(valid.game, valid.report, { ...p, id: 'wrong' }, f.full))
          .confirmation as TestEvidence
      ).status,
      'skipped-unsupported'
    )
    assert(!fs.existsSync(f.log))
  } finally {
    await rm(f.directory, { recursive: true, force: true })
  }
})
test('first eligible is chronological rather than the strongest later score', () => {
  const p: EngineProfile = {
    id: 'native-fixture',
    name: 'Stockfish19',
    path: '/unused',
    bundled: false,
    reviewBackend: 'native-stockfish',
    options: { Hash: 32, Threads: 1 }
  }
  let game = addMove(createGame('3k4/8/1K5R/4N3/8/8/8/8 w - - 15 95'), 'Kc6')
  game = addMove(game, 'Ke7')
  game = addMove(game, 'Rg6')
  const report = primary(p).report
  report.moves = mainline(game).map((node) => {
    const sign = game.nodes[node.parentId!].fen.split(' ')[1] === 'w' ? 1 : -1
    return {
      nodeId: node.id,
      classification: 'excellent',
      before: line(sign * 99998, sign * 2, [node.uci]),
      after: line(sign * 900, null, []),
      alternatives: [],
      bestMove: node.uci,
      expectedPointsLoss: 0.001,
      accuracy: 99
    }
  })
  assert.equal(selectFirstEligible(game, report)!.ply, 1)
  report.moves[0].after.mate = 3
  assert.equal(selectFirstEligible(game, report)!.ply, 2)
})
test('Black mover confirmation uses the same factory and preserves White-normalized child evidence', async () => {
  const f = await fixture()
  try {
    const mirror = (uci: string): string => uci.replace(/[1-8]/g, (n) => String(9 - Number(n)))
    let script = await readFile(f.native, 'utf8')
    script = script.replace(/[a-h][1-8][a-h][1-8]/g, mirror)
    await writeFile(f.native, script, { mode: 0o755 })
    const p = profile('native', f),
      game = addMove(createGame('8/8/8/8/4n3/1k5r/8/3K4 b - - 15 95'), 'Kc3'),
      report = primary(p).report
    report.moves[0].nodeId = mainline(game)[0].id
    report.moves[0].before = line(-99998, -2, ['h3e3', 'd1c1', 'e3e1'])
    report.moves[0].after = line(-900, null, [])
    const before = JSON.stringify(report),
      c = new MateEvidenceController({
        utilityScript: utility,
        tsxLoader: loader,
        cwd: process.cwd()
      })
    const result = await c.confirm(game, report, p, f.full),
      evidence = result.confirmation as TestEvidence
    assert.equal(evidence.status, 'engine-reports-winning-mate')
    assert.equal(evidence.rootEvidence.line.mate, -5)
    assert.equal(evidence.childEvidence.line.mate, -4)
    assert.equal(evidence.frame.rootSideToMove, 'b')
    assert.equal(evidence.frame.childSideToMove, 'w')
    assert.equal(JSON.stringify(result.primaryReport), before)
  } finally {
    await rm(f.directory, { recursive: true, force: true })
  }
})
test('cancellation closes the scoped utility/engine and consumes the sole attempt', async () => {
  const f = await fixture('search-hang')
  try {
    const p = profile('native', f),
      { game, report } = primary(p),
      before = JSON.stringify(report),
      abort = new AbortController()
    const c = new MateEvidenceController({
      utilityScript: utility,
      tsxLoader: loader,
      cwd: process.cwd()
    })
    const pending = c.confirm(game, report, p, f.full, abort.signal)
    for (let i = 0; i < 200; i++) {
      if (fs.existsSync(f.log) && (await readFile(f.log, 'utf8')).includes('go nodes')) break
      await new Promise((r) => setTimeout(r, 10))
    }
    abort.abort()
    const result = await pending
    assert.equal((result.confirmation as TestEvidence).status, 'cancelled')
    assert.equal((result.budget as TestBudget).attempts, 1)
    assert.equal(JSON.stringify(result.primaryReport), before)
    assert((result.confirmation as TestEvidence).supervision.utilityExit)
    assert.equal(
      ((await c.confirm(game, report, p, f.full)).confirmation as TestEvidence).status,
      'cancelled-before-launch'
    )
  } finally {
    await rm(f.directory, { recursive: true, force: true })
  }
})
test('startup and ignored cleanup are inside the4s abort/5s scoped hard deadline', async () => {
  const f = await fixture('startup-hang')
  try {
    const p = profile('native', f),
      { game, report } = primary(p),
      before = JSON.stringify(report),
      leases: (number | null)[] = []
    const c = new MateEvidenceController({
      utilityScript: utility,
      tsxLoader: loader,
      cwd: process.cwd(),
      onLease: (pid) => leases.push(pid)
    })
    const started = performance.now(),
      result = await c.confirm(game, report, p, f.full)
    assert.equal((result.confirmation as TestEvidence).status, 'timeout')
    assert.equal((result.budget as TestBudget).hardKillIssued, true)
    assert.equal((result.confirmation as TestEvidence).supervision.cleanupDeadlineMet, true)
    assert(performance.now() - started < 5500)
    assert((result.budget as TestBudget).wallMs >= 3900)
    assert.equal(JSON.stringify(result.primaryReport), before)
    assert.equal(leases.at(-1), null)
    assert.equal(
      ((await c.confirm(game, report, p, f.full)).confirmation as TestEvidence).status,
      'not-run-budget'
    )
  } finally {
    await rm(f.directory, { recursive: true, force: true })
  }
})
test('later negative mate and draw contradictions remain adverse secondary evidence', () => {
  const p: EngineProfile = {
      id: 'native-fixture',
      name: 'Stockfish19',
      path: '/unused',
      bundled: false,
      reviewBackend: 'native-stockfish',
      options: { Hash: 32, Threads: 1 }
    },
    { game, report } = primary(p)
  const frame = selectFirstEligible(game, report)!
  const job: UtilityJob = {
    frame,
    profile: p,
    bundledPath: '/unused',
    runtime: process.execPath,
    chargedAtUTC: '',
    abortAtEpochMs: 0,
    hardAtEpochMs: 0
  }
  for (const score of ['mate -2', 'cp 0 wdl 0 1000 0']) {
    const trace = [
      { direction: 'in', text: 'go nodes 1000000 searchmoves b6c6', elapsedMs: 0, atUTC: '' },
      {
        direction: 'out',
        text: 'info depth 24 score mate 5 nodes 100 pv b6c6 d8e7 h6g6 e7e8 c6d6 e8f8 d6e6 f8e8 g6g8',
        elapsedMs: 1,
        atUTC: ''
      },
      {
        direction: 'out',
        text: `info depth 25 score ${score} lowerbound nodes 124 pv b6c6`,
        elapsedMs: 2,
        atUTC: ''
      }
    ] as UciTraceEvent[]
    const result = summarizeConfirmation(
      job,
      { id: '', bestMove: 'b6c6', lines: [], engineName: '', searchedNodes: 124, elapsedMs: 2 },
      trace,
      null
    )
    assert.equal(result.queryCoherentPositiveMate, false)
    assert((result.adverseSignals as unknown[]).length > 0)
    assert.equal(result.primaryGradeUnchanged, true)
  }
})
