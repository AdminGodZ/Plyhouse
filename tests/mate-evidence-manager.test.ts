import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { EngineManager } from '../src/main/engines'
import { mateEvidenceUtilityPath } from '../src/main/mate-evidence-paths'
import { Storage } from '../src/main/storage'
import { createGame, addMove, removeNode } from '../src/shared/game'
import { primaryReportSHA256 } from '../src/main/review-mate-evidence'
import type { EngineProfile } from '../src/shared/types'

async function fixture(): Promise<{
  directory: string
  log: string
  binary: string
  storage: Storage
  profile: EngineProfile
}> {
  const directory = fs.mkdtempSync(join(tmpdir(), 'mate-production-manager-')),
    log = join(directory, 'commands.jsonl'),
    binary = join(directory, 'stockfish-native.cjs')
  const body = `#!${process.execPath}
const fs=require('node:fs'),rl=require('node:readline').createInterface({input:process.stdin});let multi=1;rl.on('line',line=>{fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({pid:process.pid,line,at:Date.now()})+'\\n');if(line==='uci'){console.log('id name Stockfish 19 fixture');for(const[n,t,r]of[['Threads','spin','default 1 min 1 max 16'],['Hash','spin','default 32 min 1 max 1024'],['MultiPV','spin','default 1 min 1 max 256'],['Skill Level','spin','default 20 min 0 max 20'],['UCI_LimitStrength','check','default false'],['UCI_ShowWDL','check','default false']])console.log('option name '+n+' type '+t+' '+r);console.log('uciok')}else if(line==='isready')console.log('readyok');else if(line.startsWith('setoption name MultiPV value '))multi=Number(line.split(' ').at(-1));else if(line.startsWith('go nodes ')){console.log('info depth 24 multipv 1 score mate 5 wdl 1000 0 0 nodes 1000000 time 1 pv b6c6 d8e7 h6g6 e7e8 c6d6 e8f8 d6e6 f8e8 g6g8');console.log('info depth 25 score mate 5 lowerbound nodes 1000000 time 2 pv b6c6');console.log('bestmove b6c6')}else if(line.startsWith('go depth ')){const d=Number(line.match(/depth (\\d+)/)[1]);for(let n=1;n<=multi;n++){const score=n===1?'mate 2':'cp '+(n===2?900:800),pv=n===1?'h6e6 d8c8 e6e8':n===2?'b6c6 d8e7':'b6a6 d8c8';console.log('info depth '+d+' multipv '+n+' score '+score+' wdl 1000 0 0 nodes '+(1000+n)+' time 1 pv '+pv)}console.log('info depth '+(d+1)+' score mate 2 lowerbound nodes 1010 time 2 pv h6e6');console.log('bestmove h6e6')}else if(line==='quit')process.exit(0)});
`
  fs.writeFileSync(binary, body, { mode: 0o755 })
  const storage = new Storage(join(directory, 'library'))
  await storage.initialize()
  const profile: EngineProfile = {
    id: 'native-fixture',
    name: 'Stockfish 19 fixture',
    path: binary,
    bundled: false,
    reviewBackend: 'native-stockfish',
    options: { Hash: 32, Threads: 1 }
  }
  await storage.updateEngine(profile)
  return { directory, log, binary, storage, profile }
}
function events(log: string): { pid: number; line: string; at: number }[] {
  return fs
    .readFileSync(log, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
}
test(
  'compiled utility has no dev loader; confirmation occurs after primary work and preserves primary report',
  { timeout: 10000 },
  async () => {
    const f = await fixture(),
      utilityPath = resolve('out/main/mate-evidence-utility.js'),
      manager = new EngineManager(f.storage, '', { utilityPath })
    const control = new EngineManager(f.storage, '')
    const game = addMove(createGame('3k4/8/1K5R/4N3/8/8/8/8 w - - 15 95'), 'Kc6')
    try {
      const before = await control.review(
        { id: 'control', game, engineId: f.profile.id, depth: 14, rating: 1500 },
        () => {}
      )
      let primaryFinishedAt = 0
      const result = await manager.review(
        { id: 'candidate', game, engineId: f.profile.id, depth: 14, rating: 1500 },
        (p) => {
          if (p.completed === 1) primaryFinishedAt = Date.now()
        }
      )
      const { mateEvidence, ...primary } = result
      assert(mateEvidence, JSON.stringify(result))
      assert.equal(mateEvidence.status, 'supported')
      const { completedAt: a, ...withoutTimeA } = before,
        { completedAt: b, ...withoutTimeB } = primary
      void a
      void b
      assert.deepEqual(withoutTimeB, withoutTimeA)
      assert.equal(mateEvidence.binding.primaryReportSHA256, primaryReportSHA256(result))
      assert.equal(mateEvidence.backend.assetsMatchedPrimary, true)
      const go = events(f.log).filter((x) => x.line.startsWith('go ')),
        cold = go.filter((x) => x.line.startsWith('go nodes'))
      assert.equal(cold.length, 1)
      assert(cold[0].at >= primaryFinishedAt)
      assert.equal(go.at(-1), cold[0])
      assert.equal(mateEvidence.cleanup.groupEmpty, true)
      assert(!fs.readFileSync(utilityPath, 'utf8').includes('tsx'))
      const saved = { ...game, review: result }
      await f.storage.saveGame(saved)
      assert.deepEqual((await f.storage.loadGame(game.id)).review!.mateEvidence, mateEvidence)
      // A side line that comes and goes leaves the confirmation bound to its game and report.
      const sideLine = addMove({ ...saved, currentId: game.rootId }, 'Rh8')
      for (const study of [sideLine, removeNode(sideLine, sideLine.currentId)]) {
        await f.storage.saveGame(study)
        assert.deepEqual(
          (await f.storage.loadGame(game.id)).review,
          JSON.parse(JSON.stringify(result))
        )
      }
    } finally {
      manager.dispose()
      control.dispose()
      fs.rmSync(f.directory, { recursive: true, force: true })
    }
  }
)
test(
  'a backend asset changed after primary work causes explicit uncertainty and zero cold search',
  { timeout: 10000 },
  async () => {
    const f = await fixture(),
      manager = new EngineManager(f.storage, '', {
        utilityPath: resolve('out/main/mate-evidence-utility.js')
      })
    try {
      const game = addMove(createGame('3k4/8/1K5R/4N3/8/8/8/8 w - - 15 95'), 'Kc6')
      const result = await manager.review(
        { id: 'changed-asset', game, engineId: f.profile.id, depth: 14, rating: 1500 },
        (p) => {
          if (p.completed === 1) fs.appendFileSync(f.binary, '\n// source changed after primary\n')
        }
      )
      assert(result.mateEvidence)
      assert.equal(result.mateEvidence.status, 'failed')
      assert.equal(result.mateEvidence.backend.assetsMatchedPrimary, false)
      assert.equal(result.mateEvidence.root, null)
      assert.equal(events(f.log).filter((x) => x.line.startsWith('go nodes')).length, 0)
    } finally {
      manager.dispose()
      fs.rmSync(f.directory, { recursive: true, force: true })
    }
  }
)

test(
  'where a confirmation is impossible, the engine files are not read and the review says so',
  { timeout: 10000 },
  async () => {
    const f = await fixture(),
      manager = new EngineManager(f.storage, '', {
        utilityPath: resolve('out/main/mate-evidence-utility.js')
      })
    await f.storage.updateEngine({ ...f.profile, options: { Hash: 32, Threads: 2 } })
    try {
      const game = addMove(createGame('3k4/8/1K5R/4N3/8/8/8/8 w - - 15 95'), 'Kc6')
      const review = await manager.review(
        { id: 'two-threads', game, engineId: f.profile.id, depth: 14, rating: 1500 },
        () => {}
      )
      assert.equal(review.mateEvidence?.status, 'unsupported')
      assert.deepEqual(review.mateEvidence.backend.assets, [])
      await f.storage.saveGame({ ...game, review })
      const saved = (await f.storage.loadGame(game.id)).review
      assert.deepEqual(saved?.mateEvidence, review.mateEvidence)
    } finally {
      manager.dispose()
      fs.rmSync(f.directory, { recursive: true, force: true })
    }
  }
)

test('compiled utility resolves beside main in dev and in explicitly unpacked resources when packaged', () => {
  assert.equal(
    mateEvidenceUtilityPath(false, '/unused', '/app/out/main'),
    '/app/out/main/mate-evidence-utility.js'
  )
  assert.equal(
    mateEvidenceUtilityPath(
      true,
      '/app/Contents/Resources',
      '/app/Contents/Resources/app.asar/out/main'
    ),
    '/app/Contents/Resources/app.asar.unpacked/out/main/mate-evidence-utility.js'
  )
})
