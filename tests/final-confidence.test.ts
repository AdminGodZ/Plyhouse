import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EngineManager } from '../src/main/engines'
import { Storage } from '../src/main/storage'
import { addMove, createGame } from '../src/shared/game'

async function fixture(reset: boolean): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-final-confidence-')),
    path = join(directory, 'stockfish-19-single.js'),
    log = join(directory, 'commands.txt')
  await writeFile(
    path,
    `let multiPV=1;require('node:readline').createInterface({input:process.stdin}).on('line',line=>{require('node:fs').appendFileSync(${JSON.stringify(log)},line+'\\n');if(line==='uci'){console.log('id name Stockfish 19 fixture');console.log('option name MultiPV type spin default 1 min 1 max 256');console.log('uciok')}else if(line==='isready')console.log('readyok');else if(line.startsWith('setoption name MultiPV value '))multiPV=Number(line.split(' ').at(-1));else if(line.startsWith('go ')){const requested=Number(line.match(/depth (\\d+)/)[1]);if(line.includes('searchmoves')){for(let d=requested-2;d<=requested;d++){const cp=requested===17?[20,-40,-60][d-requested+2]:[0,100,0][d-requested+2];console.log('info depth '+d+' score cp '+cp+' pv a2a3')}console.log('bestmove a2a3')}else{const roots=${reset}&&requested===17?['e2e4','a2a3','e2e3']:['e2e4','e2e3','e1d1'];for(let d=requested-2;d<=requested;d++)roots.forEach((root,i)=>console.log('info depth '+d+' multipv '+(i+1)+' score cp '+(40-i*5)+' pv '+root));console.log('bestmove e2e4')}}else if(line==='quit')process.exit(0)})`
  )
  const storage = new Storage(directory)
  await storage.initialize()
  const manager = new EngineManager(storage, path)
  try {
    const report = await manager.review(
      {
        id: 'final-confidence',
        game: addMove(createGame('4k3/8/8/8/8/8/P3P3/4K3 w - - 0 1'), 'a3'),
        engineId: 'stockfish',
        depth: 14,
        rating: 1500
      },
      () => {}
    )
    const move = report.moves[0],
      commands = (await readFile(log, 'utf8')).split('\n').filter((line) => line.startsWith('go '))
    assert.deepEqual(
      commands,
      reset
        ? ['go depth 14', 'go depth 14 searchmoves a2a3', 'go depth 17']
        : [
            'go depth 14',
            'go depth 14 searchmoves a2a3',
            'go depth 17',
            'go depth 17 searchmoves a2a3'
          ]
    )
    assert.equal(move.before.cp, 40)
    assert.equal(move.after.cp, reset ? 35 : -60)
    assert.equal(move.verification!.unresolved, !reset)
    assert.deepEqual(move.verification!.remainingReasons, reset ? [] : ['root-instability'])
  } finally {
    manager.dispose()
    await rm(directory, { recursive: true, force: true })
  }
}
test('final forced-score drift adds uncertainty without a new query or changed score', () =>
  fixture(false))
test('a later unrestricted played candidate discards the earlier forced stability window', () =>
  fixture(true))
