import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Chess } from 'chess.js'
import { Storage } from '../src/main/storage'
import { EngineManager } from '../src/main/engines'
import { defaultPreferences } from '../src/shared/validation'
import { importPgn } from '../src/shared/game'

const enginePath = resolve('node_modules/stockfish/bin/stockfish-19-single.js')

test('Full and Lite have stable names, separate options and persistent selection', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-bundled-options-'))
  try {
    const storage = new Storage(directory)
    await storage.initialize()
    assert.deepEqual(
      storage.engines().map((engine) => engine.name),
      ['Stockfish 19 Full', 'Stockfish 19 Lite', 'Regicide']
    )
    await storage.updateEngine({ ...storage.engine('stockfish'), options: { Hash: 64 } })
    await storage.updateEngine({ ...storage.engine('stockfish-lite'), options: { Hash: 24 } })
    await storage.savePreferences({ ...defaultPreferences, engineId: 'stockfish-lite' })
    const restarted = new Storage(directory)
    await restarted.initialize()
    assert.equal(restarted.engine('stockfish').options.Hash, 64)
    assert.equal(restarted.engine('stockfish-lite').options.Hash, 24)
    assert.equal((await restarted.bootstrap()).preferences.engineId, 'stockfish-lite')
    for (const id of ['stockfish', 'stockfish-lite'])
      assert.throws(() => restarted.removeEngine(id), /Bundled engines cannot be removed/)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('older single-engine settings retain Full options and gain a fresh Lite profile', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-bundled-migration-'))
  try {
    await writeFile(
      join(directory, 'state.json'),
      JSON.stringify({
        lastId: null,
        preferences: defaultPreferences,
        bundledOptions: { Hash: 96 },
        engines: [
          {
            id: 'stockfish-lite',
            name: 'Shadow profile',
            bundled: false,
            path: '/invalid',
            options: {}
          }
        ]
      })
    )
    const storage = new Storage(directory)
    await storage.initialize()
    assert.equal(storage.engines().length, 3)
    assert.equal(storage.engine('stockfish').name, 'Stockfish 19 Full')
    assert.equal(storage.engine('stockfish').options.Hash, 96)
    assert.equal(storage.engine('stockfish-lite').options.Hash, 16)
    assert.equal(storage.engine('stockfish-lite').bundled, true)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test(
  'Full and Lite launch distinct real networks, analyze, switch and review with the right names',
  { timeout: 30000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plyhouse-bundled-runtime-'))
    const storage = new Storage(directory)
    await storage.initialize()
    const manager = new EngineManager(storage, enginePath)
    try {
      const full = await manager.inspect(storage.engine('stockfish'))
      const lite = await manager.inspect(storage.engine('stockfish-lite'))
      assert.equal(full.name, 'Stockfish 19 Full')
      assert.equal(lite.name, 'Stockfish 19 Lite')
      const fullNet = full.availableOptions?.find((option) => option.name === 'EvalFile')?.default
      const liteNet = lite.availableOptions?.find((option) => option.name === 'EvalFile')?.default
      assert.ok(fullNet)
      assert.ok(liteNet)
      assert.notEqual(fullNet, liteNet, 'Lite must execute its smaller network, not relabel Full')

      const fen = new Chess().fen()
      const legalMoves = new Chess().moves({ verbose: true }).map((move) => move.from + move.to)
      for (const profile of [full, lite]) {
        const updates: number[] = []
        const result = await manager.search(
          { id: profile.id, engineId: profile.id, channel: 'live', fen, depth: 6, multiPV: 2 },
          (update) => updates.push(update.line.depth)
        )
        assert.equal(result.engineName, profile.name)
        assert.ok(legalMoves.includes(result.bestMove))
        assert.equal(result.lines.length, 2)
        assert.ok(result.lines.every((line) => line.depth >= 6))
        assert.ok(updates.length)
      }
      const oldSearch = manager
        .search(
          { id: 'old-full', engineId: 'stockfish', channel: 'live', fen, depth: 30, multiPV: 1 },
          () => {}
        )
        .then(
          () => 'unexpected',
          (error) => error.message
        )
      const switched = await manager.search(
        { id: 'new-lite', engineId: 'stockfish-lite', channel: 'live', fen, depth: 4, multiPV: 1 },
        () => {}
      )
      assert.equal(switched.engineName, 'Stockfish 19 Lite')
      assert.match(await oldSearch, /cancel/i)

      const report = await manager.review(
        {
          id: 'lite-review',
          engineId: 'stockfish-lite',
          game: importPgn('1. f3 e5 2. g4 Qh4# 0-1'),
          depth: 6,
          rating: 1500
        },
        () => {}
      )
      assert.equal(report.engineId, 'stockfish-lite')
      assert.equal(report.engineName, 'Stockfish 19 Lite')
      assert.equal(report.moves.length, 4)
      assert.equal(report.moves.at(-1)!.after.mate, 0)
      assert.deepEqual(report.moves.at(-1)!.after.wdl, [0, 0, 1000])
    } finally {
      manager.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  }
)
