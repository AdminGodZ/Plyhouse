import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Storage } from '../src/main/storage'
import {
  parseReviewBenchmarkOptions,
  selectReviewBenchmarkEngine
} from '../scripts/review-benchmark-options'
import type { EngineProfile } from '../src/shared/types'

test('review CLI preserves default positionals and replay while making native selection explicit', () => {
  const root = process.cwd()
  assert.deepEqual(parseReviewBenchmarkOptions(['reviews.json', 'output.json'], root), {
    referencePath: resolve(root, 'reviews.json'),
    outputPath: resolve(root, 'output.json')
  })
  assert.equal(
    parseReviewBenchmarkOptions(['reviews.json', '--replay', 'snapshot.json']).replayPath,
    resolve('snapshot.json')
  )
  const native = resolve('an engine with spaces')
  assert.deepEqual(
    parseReviewBenchmarkOptions(['reviews.json', '--native-engine', native, '--depth=17']),
    {
      referencePath: resolve('reviews.json'),
      nativeEngine: native,
      depth: 17
    }
  )
  for (const args of [
    ['reviews.json', '--native-engine', 'relative-engine'],
    ['reviews.json', '--native-engine', native, '--replay', 'snapshot.json'],
    ['reviews.json', '--depth', '31'],
    ['reviews.json', '--depth', '1.5'],
    ['reviews.json', '--depth'],
    ['reviews.json', '--unknown', 'value'],
    ['reviews.json', '--depth', '14', '--depth', '17']
  ])
    assert.throws(() => parseReviewBenchmarkOptions(args))
})

test('native selection must inspect and persist compatibility and never substitutes Full', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-benchmark-selection-'))
  const path = join(directory, 'engine')
  await writeFile(path, '', { mode: 0o755 })
  const storage = new Storage(directory)
  await storage.initialize()
  try {
    await assert.rejects(
      selectReviewBenchmarkEngine(
        storage,
        { inspect: async (profile) => ({ ...profile, name: 'Other engine' }) },
        path
      ),
      /will not fall back to Full/
    )
    await assert.rejects(
      selectReviewBenchmarkEngine(
        storage,
        {
          inspect: async (profile: EngineProfile): Promise<EngineProfile> => ({
            ...profile,
            name: 'Stockfish 19',
            reviewBackend: 'native-stockfish',
            availableOptions: [
              { name: 'Hash', type: 'spin', min: 1, max: 16 },
              { name: 'Threads', type: 'spin', min: 1, max: 16 }
            ]
          })
        },
        path
      ),
      /without clamping/
    )
    const profile = await selectReviewBenchmarkEngine(
      storage,
      {
        inspect: async (profile: EngineProfile): Promise<EngineProfile> => ({
          ...profile,
          name: 'Stockfish 19',
          reviewBackend: 'native-stockfish',
          availableOptions: [
            { name: 'Hash', type: 'spin', min: 1, max: 1024 },
            { name: 'Threads', type: 'spin', min: 1, max: 16 }
          ]
        })
      },
      path
    )
    assert.equal(profile.id, 'benchmark-native')
    assert.equal(profile.reviewBackend, 'native-stockfish')
    assert.equal(profile.path, await realpath(path))
    assert.deepEqual(profile.options, { Hash: 32, Threads: 1 })
    const reopened = new Storage(directory)
    await reopened.initialize()
    assert.equal(reopened.engine(profile.id).reviewBackend, 'native-stockfish')
    assert.equal(reopened.engine(profile.id).path, await realpath(path))
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test(
  'CLI native path runs the selected executable and counts each MultiPV search only once',
  { skip: process.platform === 'win32' },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plyhouse-benchmark-native-cli-'))
    const nativePath = join(directory, 'native.cjs')
    const references = join(directory, 'references.json')
    const output = join(directory, 'output.json')
    const commands = join(directory, 'commands.txt')
    await writeFile(
      nativePath,
      `#!${process.execPath}
    const fs=require('node:fs'),options={};
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      fs.appendFileSync(${JSON.stringify(commands)},line+'\\n');
      if(line==='uci'){
        console.log('id name Stockfish 19');
        console.log('option name Hash type spin default 16 min 1 max 1024');
        console.log('option name Threads type spin default 1 min 1 max 16');
        console.log('option name MultiPV type spin default 1 min 1 max 256');
        console.log('option name UCI_ShowWDL type check default false');
        console.log('option name EvalFile type string default fixture.nnue');
        console.log('uciok');
      }else if(line==='isready')console.log('readyok');
      else if(line.startsWith('setoption name ')){const [key,value]=line.slice(15).split(' value ');options[key]=value}
      else if(line.startsWith('go ')){
        const depth=Number(line.match(/depth (\\d+)/)[1]);
        ['e2e4','d2d4','g1f3'].forEach((root,index)=>console.log('info depth '+depth+' multipv '+(index+1)+' score cp 0 wdl 0 1000 0 nodes '+(Number(options.Hash)*10+Number(options.Threads))+' pv '+root));
        console.log('bestmove e2e4');
      }else if(line==='quit')process.exit(0);
    });
  `,
      { mode: 0o755 }
    )
    await writeFile(
      references,
      JSON.stringify([
        {
          name: 'Native protocol review',
          pgn: '1. e4 *',
          source: 'protocol-native-review',
          capturedAt: '2026-10-24',
          depth: 14,
          rating: 1500,
          classifications: ['book'],
          displayedWhiteEvaluations: [0]
        }
      ])
    )
    try {
      const result = spawnSync(
        process.execPath,
        [
          '--import',
          'tsx',
          resolve('scripts/compare-reviews.ts'),
          references,
          output,
          '--native-engine',
          nativePath,
          '--depth',
          '4'
        ],
        { encoding: 'utf8' }
      )
      assert.equal(result.status, 0, result.stderr)
      const report = JSON.parse(await readFile(output, 'utf8'))
      assert.equal(report.provenance.backend, 'native-stockfish')
      assert.equal(report.provenance.inspectedProfile.id, 'benchmark-native')
      assert.equal(report.provenance.hashMB, 32)
      assert.equal(report.provenance.threads, 1)
      assert.equal(report.provenance.evalFile, 'fixture.nnue')
      assert.equal(report.provenance.artifacts[0].path, await realpath(nativePath))
      assert.match(report.provenance.artifacts[0].sha256, /^[0-9a-f]{64}$/)
      assert.equal(report.games[0].report.engineId, 'benchmark-native')
      assert.equal(report.games[0].report.depth, 4)
      assert.equal(report.games[0].work.searchCount, 1)
      assert.equal(
        report.games[0].work.searchedNodes,
        321,
        'Three MultiPV lines share one cumulative node count.'
      )
      assert.deepEqual(report.games[0].work.rawEngineIdentities, ['Stockfish 19'])
      assert.match(await readFile(commands, 'utf8'), /go depth 4/)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
)
