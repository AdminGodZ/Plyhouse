import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { MateEvidenceController } from '../src/main/mate-evidence-controller'
import { createGame, addMove, mainline } from '../src/shared/game'
import type { EngineProfile, EngineLine, ReviewReport } from '../src/shared/types'
const require = createRequire(import.meta.url)
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const groupAlive = (pid: number): boolean => {
  try {
    process.kill(-pid, 0)
    return true
  } catch {
    return false
  }
}
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
function primary(): {
  game: ReturnType<typeof createGame>
  report: ReviewReport
  profile: EngineProfile
} {
  const game = addMove(createGame('3k4/8/1K5R/4N3/8/8/8/8 w - - 15 95'), 'Kc6')
  const profile: EngineProfile = {
    id: 'native-fixture',
    name: 'No engine launched',
    path: process.execPath,
    bundled: false,
    reviewBackend: 'native-stockfish',
    options: { Hash: 32, Threads: 1 }
  }
  const line = (cp: number, mate: number | null): EngineLine => ({
    depth: 17,
    multipv: 1,
    cp,
    mate,
    pv: [],
    nodes: 10,
    nps: 1000
  })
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
        nodeId: mainline(game)[0].id,
        classification: 'excellent',
        before: line(99998, 2),
        after: line(900, null),
        alternatives: [],
        bestMove: 'h6e6',
        expectedPointsLoss: 0.002,
        accuracy: 99
      }
    ]
  }
  return { game, report, profile }
}
for (const afterReceipt of [false, true])
  for (const resistant of [false, true]) {
    test(`utility crash ${afterReceipt ? 'after' : 'before'} spawn receipt; descendant resistant=${resistant}`, async () => {
      const directory = fs.mkdtempSync(join(tmpdir(), 'mate-v4-crash-')),
        ready = join(directory, 'ready'),
        pidsFile = join(directory, 'pids.json'),
        script = join(directory, 'crash.cjs')
      const descendant = `const fs=require('node:fs');${resistant ? "process.on('SIGTERM',()=>{fs.appendFileSync(" + JSON.stringify(ready) + ",'term\\n')});" : ''}fs.writeFileSync(${JSON.stringify(ready)},'ready\\n');setInterval(()=>{},1000);`
      fs.writeFileSync(
        script,
        `const fs=require('node:fs'),{spawn}=require('node:child_process');const job=JSON.parse(Buffer.from(process.argv[2],'base64'));const c=spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:'ignore'});const t=setInterval(()=>{if(!fs.existsSync(${JSON.stringify(ready)}))return;clearInterval(t);fs.writeFileSync(${JSON.stringify(pidsFile)},JSON.stringify({utilityPid:process.pid,descendantPid:c.pid}));${afterReceipt ? "process.send({type:'engine-spawn',attemptToken:job.attemptToken,utilityPid:process.pid,enginePid:c.pid},()=>process.exit(23));" : 'process.exit(23);'}},5);`
      )
      const { game, report, profile } = primary(),
        original = JSON.stringify(report),
        leases: (number | null)[] = []
      const controller = new MateEvidenceController({
        utilityScript: script,
        tsxLoader: require.resolve('tsx'),
        cwd: directory,
        onLease: (pid) => leases.push(pid)
      })
      let pids: { utilityPid: number; descendantPid: number } | null = null
      try {
        const result = await controller.confirm(game, report, profile, join(directory, 'unused.js'))
        pids = JSON.parse(fs.readFileSync(pidsFile, 'utf8'))
        const evidence = result.confirmation as {
            status: string
            supervision: Record<string, unknown>
          },
          budget = result.budget as { attempts: number; wallMs: number }
        assert.notEqual(evidence.status, 'engine-reports-winning-mate')
        assert.equal(evidence.supervision.cleanupVerified, true)
        assert.equal(evidence.supervision.groupEmptyVerified, true)
        assert.equal(evidence.supervision.cleanupDeadlineMet, true)
        assert.equal(alive(pids!.descendantPid), false)
        assert.equal(groupAlive(pids!.utilityPid), false)
        assert.equal(leases.at(-1), null)
        assert.equal(budget.attempts, 1)
        assert(budget.wallMs < 5000)
        assert.equal(JSON.stringify(result.primaryReport), original)
        if (resistant) assert(fs.readFileSync(ready, 'utf8').includes('term'))
      } finally {
        if (pids && groupAlive(pids.utilityPid)) {
          try {
            process.kill(-pids.utilityPid, 'SIGKILL')
          } catch {
            /* already gone */
          }
        }
        controller.dispose()
        fs.rmSync(directory, { recursive: true, force: true })
      }
    })
  }
test('late/forged acknowledgments cannot change ownership, undo cancellation or kill a sentinel', async () => {
  const directory = fs.mkdtempSync(join(tmpdir(), 'mate-v4-late-')),
    script = join(directory, 'late.cjs')
  const sentinel = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], {
    stdio: 'ignore',
    detached: true
  })
  const sentinelClosed = new Promise<void>((resolve) => sentinel.once('close', () => resolve()))
  fs.writeFileSync(
    script,
    `const job=JSON.parse(Buffer.from(process.argv[2],'base64'));process.send({type:'engine-spawn',attemptToken:'wrong',utilityPid:process.pid,enginePid:${sentinel.pid}});process.send({type:'engine-spawn',attemptToken:job.attemptToken,utilityPid:1,enginePid:${sentinel.pid}});process.on('SIGTERM',()=>{process.send({type:'engine-close',attemptToken:job.attemptToken,utilityPid:process.pid,closed:{pid:${sentinel.pid},code:0,signal:null}});process.send({type:'result',attemptToken:job.attemptToken,evidence:{status:'engine-reports-winning-mate'}},()=>process.exit(0));});setInterval(()=>{},1000);`
  )
  const { game, report, profile } = primary(),
    original = JSON.stringify(report),
    abort = new AbortController(),
    leases: (number | null)[] = []
  const controller = new MateEvidenceController({
    utilityScript: script,
    tsxLoader: require.resolve('tsx'),
    cwd: directory,
    onLease: (pid) => leases.push(pid)
  })
  const timer = setTimeout(() => abort.abort(), 250)
  try {
    const result = await controller.confirm(
      game,
      report,
      profile,
      join(directory, 'unused.js'),
      abort.signal
    )
    const evidence = result.confirmation as {
      status: string
      supervision: Record<string, unknown>
    }
    assert.equal(evidence.status, 'cancelled')
    assert.equal(evidence.supervision.cleanupVerified, true)
    assert.equal(evidence.supervision.engineCloseAcknowledged, false)
    assert(Number(evidence.supervision.rejectedTokenMessages) >= 1)
    assert(Number(evidence.supervision.rejectedSpawnReceipts) >= 1)
    assert.equal(alive(sentinel.pid!), true)
    for (const event of evidence.supervision.groupEvents as {
      kind: string
      group: number
    }[])
      if (event.kind === 'signal') {
        assert.equal(event.group, evidence.supervision.utilityPid)
        assert.notEqual(event.group, sentinel.pid)
      }
    assert.equal(JSON.stringify(result.primaryReport), original)
    assert.equal(leases.at(-1), null)
  } finally {
    clearTimeout(timer)
    controller.dispose()
    sentinel.kill('SIGKILL')
    await sentinelClosed
    await sleep(10)
    fs.rmSync(directory, { recursive: true, force: true })
  }
})
