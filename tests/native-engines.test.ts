import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { EngineManager } from '../src/main/engines'
import { nativeReviewBackend } from '../src/main/bundled-engines'
import { Storage } from '../src/main/storage'
import { importPgn } from '../src/shared/game'
import type { EngineOption, EngineProfile } from '../src/shared/types'

const capabilities: EngineOption[] = [
  { name: 'Threads', type: 'spin', min: 1, max: 16 },
  { name: 'Hash', type: 'spin', min: 1, max: 1024 },
  { name: 'MultiPV', type: 'spin', min: 1, max: 256 },
  { name: 'UCI_ShowWDL', type: 'check' }
]
const bundledPath = resolve('node_modules/stockfish/bin/stockfish-19-single.js')
const nativeProfile: EngineProfile = {
  id: 'native-review',
  name: 'Native fixture',
  bundled: false,
  path: '/unused',
  options: { Hash: 64, Threads: 2 }
}

test('native review compatibility requires the inspected version and necessary UCI capabilities', () => {
  const identity = { name: 'Stockfish 19', options: capabilities }
  assert.equal(nativeReviewBackend(nativeProfile, identity), 'native-stockfish')
  assert.equal(
    nativeReviewBackend(nativeProfile, { ...identity, name: 'Stockfish 20' }),
    'native-stockfish'
  )
  assert.equal(nativeReviewBackend({ ...nativeProfile, bundled: true }, identity), undefined)
  for (const name of ['Stockfish 18', 'Another engine 19', 'Stockfish development'])
    assert.equal(nativeReviewBackend(nativeProfile, { ...identity, name }), undefined)
  for (const missing of capabilities)
    assert.equal(
      nativeReviewBackend(nativeProfile, {
        ...identity,
        options: capabilities.filter((option) => option !== missing)
      }),
      undefined
    )
})

function fixtureSource(name: string, commands: string): string {
  return `#!${process.execPath}
  const fs = require('node:fs');
  const options = {};
  require('node:readline').createInterface({input:process.stdin}).on('line', line => {
    fs.appendFileSync(${JSON.stringify(commands)}, line + '\\n');
    if (line === 'uci') {
      console.log('id name ${name}');
      console.log('option name Threads type spin default 1 min 1 max 16');
      console.log('option name Hash type spin default 16 min 1 max 1024');
      console.log('option name MultiPV type spin default 1 min 1 max 256');
      console.log('option name UCI_ShowWDL type check default false');
      console.log('option name UCI_LimitStrength type check default false');
      console.log('option name Skill Level type spin default 20 min 0 max 20');
      console.log('uciok');
    } else if (line === 'isready') console.log('readyok');
    else if (line.startsWith('setoption name ')) {
      const [key, value] = line.slice(15).split(' value '); options[key] = value;
    } else if (line.startsWith('go ')) {
      const depth = Number(line.match(/depth (\\d+)/)?.[1] || 6);
      ['e2e4', 'd2d4', 'g1f3'].slice(0, Number(options.MultiPV || 1)).forEach((root, index) => {
        console.log('info depth ' + depth + ' multipv ' + (index + 1) + ' score cp 0 wdl 0 1000 0 nodes ' + (Number(options.Threads) * 100 + Number(options.Hash)) + ' pv ' + root);
      });
      console.log('bestmove e2e4');
    } else if (line === 'quit') process.exit(0);
  });
  `
}

test(
  'an inspected native Stockfish profile persists and is actually selected for review',
  { skip: process.platform === 'win32' },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plyhouse-native-review-'))
    const path = join(directory, 'native.cjs')
    const commandsPath = join(directory, 'commands.txt')
    await writeFile(path, fixtureSource('Stockfish 19', commandsPath), { mode: 0o755 })
    const storage = new Storage(directory)
    await storage.initialize()
    const manager = new EngineManager(storage, bundledPath)
    try {
      const inspected = await manager.inspect({ ...nativeProfile, path })
      assert.equal(inspected.reviewBackend, 'native-stockfish')
      await storage.updateEngine(inspected)
      const reopened = new Storage(directory)
      await reopened.initialize()
      assert.equal(reopened.engine(inspected.id).reviewBackend, 'native-stockfish')
      const report = await manager.review(
        {
          id: 'native-selected',
          engineId: inspected.id,
          game: importPgn('1. e4 *'),
          depth: 6,
          rating: 1500
        },
        () => {}
      )
      assert.equal(report.engineId, inspected.id)
      // Not the Stockfish 19 that comes with Plyhouse.
      assert.equal(report.engineName, 'Your Stockfish 19')
      assert.equal(
        report.moves[0].before.nodes,
        264,
        'Native Hash and Threads settings reach the process.'
      )
      const commands = await readFile(commandsPath, 'utf8')
      assert.ok(
        commands.indexOf('setoption name Threads value 2') <
          commands.indexOf('setoption name Hash value 64')
      )
      assert.match(commands, /setoption name UCI_LimitStrength value false/)
      assert.match(commands, /setoption name Skill Level value 20/)
      // Capability tags describe a prior handshake. Recheck a changed executable.
      await writeFile(path, fixtureSource('Stockfish 18', commandsPath), { mode: 0o755 })
      await assert.rejects(
        manager.review(
          {
            id: 'native-changed',
            engineId: inspected.id,
            game: importPgn('1. e4 *'),
            depth: 6,
            rating: 1500
          },
          () => {}
        ),
        /requires Stockfish 19/
      )
    } finally {
      manager.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  }
)

test(
  'verified local Stockfish 19 native executable reviews through the selected backend',
  { skip: !process.env.PLYHOUSE_NATIVE_STOCKFISH_PATH, timeout: 30000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plyhouse-native-real-'))
    const storage = new Storage(directory)
    await storage.initialize()
    const manager = new EngineManager(storage, bundledPath)
    try {
      const profile = await manager.inspect({
        ...nativeProfile,
        path: process.env.PLYHOUSE_NATIVE_STOCKFISH_PATH!,
        options: { Hash: 32, Threads: 1 }
      })
      assert.equal(profile.reviewBackend, 'native-stockfish')
      await storage.updateEngine(profile)
      const report = await manager.review(
        {
          id: 'native-real-review',
          engineId: profile.id,
          game: importPgn('1. f3 e5 2. g4 Qh4# 0-1'),
          depth: 8,
          rating: 1500
        },
        () => {}
      )
      assert.equal(report.engineId, profile.id)
      assert.match(report.engineName, /^Stockfish 19\b/)
      assert.equal(report.moves.length, 4)
      assert.equal(report.moves.at(-1)!.after.mate, 0)
      assert.deepEqual(report.moves.at(-1)!.after.wdl, [0, 0, 1000])
    } finally {
      manager.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  }
)
