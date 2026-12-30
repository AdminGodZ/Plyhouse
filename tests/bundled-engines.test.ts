import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Chess } from 'chess.js'
import { bundledEnginePath } from '../src/main/bundled-engines'
import { Storage } from '../src/main/storage'
import { UciEngine, engineTransport, levelDepth } from '../src/main/uci'
import { EngineManager, defaultStockfishPath } from '../src/main/engines'
import { defaultPreferences } from '../src/shared/validation'
import { importPgn, mainline } from '../src/shared/game'
import type { EngineProfile, SearchResult } from '../src/shared/types'

const enginePath = defaultStockfishPath()
const START = new Chess().fen()

test('Full and Lite have stable names, separate options and persistent selection', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-bundled-options-'))
  try {
    const storage = new Storage(directory)
    await storage.initialize()
    assert.deepEqual(
      storage.engines().map((engine) => engine.name),
      ['Stockfish 19', 'Stockfish 19 Lite', 'Regicide']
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
    assert.equal(storage.engine('stockfish').name, 'Stockfish 19')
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
      assert.equal(full.name, 'Stockfish 19')
      assert.equal(lite.name, 'Stockfish 19 Lite')
      const [settings, liteSettings] = [full, lite].map(({ availableOptions = [] }) =>
        availableOptions.map(({ name }) => name)
      )
      assert.deepEqual(settings, liteSettings, 'Both offer the same settings')
      assert.ok(settings.includes('Threads') && settings.includes('Hash'))
      assert.ok(!settings.some((name) => /file|path/i.test(name)), 'They open no files')

      const fen = new Chess().fen()
      const legalMoves = new Chess().moves({ verbose: true }).map((move) => move.from + move.to)
      const found: SearchResult[] = []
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
        found.push(result)
      }
      assert.notEqual(
        found[0].searchedNodes,
        found[1].searchedNodes,
        'Lite must use its smaller network, not relabel the full one'
      )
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

for (const id of ['stockfish', 'stockfish-lite'])
  // If this fails with a newer Stockfish, see `Skill` in its src/search.h and correct `levelDepth`.
  test(`${id} picks its move at the depth that the app expects of each level`, async () => {
    const quiet = importPgn(`1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6
      8. c3 O-O 9. h3 Na5 *`)
    const positions = mainline(quiet).map(({ fen }) => fen)
    const pickAt = async (elo: number): Promise<void> => {
      const player: EngineProfile = { id, name: id, bundled: true, options: {} }
      const engine = new UciEngine(player, bundledEnginePath(enginePath, player))
      try {
        const { options } = await engine.inspect()
        const scale = options.find(({ name }) => name === 'UCI_Elo')
        assert.deepEqual([scale?.min, scale?.max], [1320, 3190])
        const picked = levelDepth(elo)
        for (const fen of positions.slice(0, picked > 8 ? 3 : undefined)) {
          // At a level, Stockfish chooses between its four best moves of that depth.
          const candidates = new Map<number, string>()
          const search = { id, engineId: id, channel: 'play' as const, fen, elo }
          const { bestMove } = await engine.search(
            { ...search, depth: picked + 1, multiPV: 4 },
            player,
            ({ depth, multipv, pv }) => {
              if (depth === picked && !candidates.has(multipv)) candidates.set(multipv, pv[0])
            }
          )
          assert.ok([...candidates.values()].includes(bestMove), `${elo}: ${bestMove} in ${fen}`)
        }
      } finally {
        engine.dispose()
      }
    }
    await Promise.all([1500, 1800, 2000, 2200, 2600, 3000].map(pickAt))
  })

/** The same luck in every run. */
function sameLuck(t: TestContext, seed = 1): void {
  t.mock.method(Math, 'random', () => (seed = (seed * 48271) % 2147483647) / 2147483647)
}

for (const id of ['stockfish', 'stockfish-lite'])
  test(`${id} below its lowest level plays the best move that it notices`, async (t) => {
    sameLuck(t)
    const player: EngineProfile = { id, name: id, bundled: true, options: {} }
    let noticed: string[] = []
    const engine = new UciEngine(
      player,
      bundledEnginePath(enginePath, player),
      undefined,
      ({ direction, text }) => {
        if (direction === 'in' && text.startsWith('go '))
          noticed = text.split(' searchmoves ')[1].split(' ')
      }
    )
    // The queen hangs, and there is a mate in one.
    const hanging = 'rnb1kbnr/pppp1ppp/8/4p1q1/4P3/3P4/PPP2PPP/RNBQKBNR w KQkq - 1 3'
    const mate = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4'
    try {
      for (const [fen, best] of [
        [hanging, 'c1g5'],
        [mate, 'h5f7']
      ]) {
        const counts: number[] = []
        for (const elo of [1200, 1000, 800, 600]) {
          let count = 0
          for (let turn = 0; turn < 30; turn++) {
            const { bestMove } = await engine.search(
              { id, engineId: id, channel: 'play', fen, depth: 30, multiPV: 1, moveTime: 800, elo },
              player,
              () => {}
            )
            assert.ok(noticed.includes(bestMove), `${bestMove} of ${noticed}`)
            assert.equal(bestMove === best, noticed.includes(best), `${elo}: ${noticed}`)
            if (bestMove === best) count++
          }
          counts.push(count)
        }
        assert.equal(counts[0], 30, 'Level 1200 overlooks no capture.')
        assert.ok(counts.every((count) => count > 0) && counts[3] < 30, `${counts}`)
      }
    } finally {
      engine.dispose()
    }
  })

test('a higher level wins, also across the lowest Elo of Stockfish', async (t) => {
  sameLuck(t)
  const player: EngineProfile = { id: 'stockfish', name: 'x', bundled: true, options: {} }
  /** The share of the points that the first of two levels gets. */
  const play = async (levels: [number, number], games: number): Promise<number> => {
    const engine = new UciEngine(player, enginePath)
    let points = 0
    try {
      for (let round = 0; round < games; round++) {
        const game = new Chess()
        while (!game.isGameOver()) {
          const first = (game.turn() === 'w') === (round % 2 === 0)
          const { bestMove } = await engine.search(
            {
              id: 'game',
              engineId: player.id,
              channel: 'play',
              fen: game.fen(),
              depth: 30,
              multiPV: 1,
              moveTime: 800,
              elo: levels[first ? 0 : 1]
            },
            player,
            () => {}
          )
          game.move(bestMove)
        }
        const lost = game.isCheckmate() && (game.turn() === 'w') === (round % 2 === 0)
        points += lost ? 0 : game.isCheckmate() ? 1 : 0.5
      }
    } finally {
      engine.dispose()
    }
    return points / games
  }
  // These games are the same in every run. Stockfish's own levels draw their luck from the clock,
  // so that match is one that the higher level cannot really lose.
  const below = await play([1200, 600], 4)
  const across = await play([1500, 800], 10)
  assert.ok(below > 0.5 && across > 0.5, `${below} and ${across}`)
})

/** Answers every search with e4, under the name of Stockfish 19. */
const FAKE_LITE = `
  require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
    if (line === 'uci') console.log('id name Stockfish 19\\nuciok')
    else if (line === 'isready') console.log('readyok')
    else if (line.startsWith('go ')) {
      console.log('info depth 9 multipv 1 score cp 10 nodes 5 pv e2e4')
      console.log('bestmove e2e4')
    }
  })`

for (const [reason, program] of [
  ['is gone', undefined],
  ['ends at once', '#!/bin/sh\necho blocked >&2\nexit 1\n']
])
  test(
    `Lite stands in for a Stockfish that ${reason}, until the next start`,
    { skip: !!program && process.platform === 'win32' },
    async () => {
      const directory = await mkdtemp(join(tmpdir(), 'plyhouse-stand-in-'))
      const path = join(directory, 'stockfish')
      if (program) await writeFile(path, program, { mode: 0o755 })
      await writeFile(join(directory, 'stockfish-19-lite.js'), FAKE_LITE)
      let told = 0
      const storage: Storage = new Storage(directory, (profile) => manager.availability(profile))
      const manager: EngineManager = new EngineManager(
        storage,
        path,
        undefined,
        undefined,
        () => 2,
        undefined,
        () => told++
      )
      await storage.initialize()
      const search = (channel: 'live' | 'play'): Promise<SearchResult> =>
        manager.search(
          { id: channel, engineId: 'stockfish', channel, fen: START, depth: 9, multiPV: 1 },
          () => {}
        )
      try {
        assert.equal(storage.engine('stockfish').unavailable, undefined)
        const results = await Promise.all([search('live'), search('play')])
        for (const { engineName, bestMove } of results)
          assert.deepEqual([engineName, bestMove], ['Stockfish 19 Lite', 'e2e4'])
        const report = await manager.review(
          { id: 'r', engineId: 'stockfish', game: importPgn('1. e4 *'), depth: 9, rating: 1500 },
          () => {}
        )
        assert.equal(report.engineId, 'stockfish-lite')
        assert.equal(report.engineName, 'Stockfish 19 Lite')
        assert.equal(told, 1)
        assert.match(storage.engine('stockfish').unavailable!, /start/)
        assert.equal(storage.engine('stockfish-lite').unavailable, undefined)
        // Without Lite, too, nothing is left, and that ends in an error.
        await rm(join(directory, 'stockfish-19-lite.js'))
        manager.cancel('live')
        await assert.rejects(search('live'), /Engine/)
      } finally {
        manager.dispose()
        await rm(directory, { recursive: true, force: true })
      }
    }
  )

test('Lite runs as a script of Electron, the other engines as they are', () => {
  const engine = (id: string, path?: string): EngineProfile => ({
    id,
    name: id,
    bundled: !path,
    path,
    options: {}
  })
  const start = (profile: EngineProfile, path: string): unknown[] => {
    const { executable, args, electronRunAsNode } = engineTransport(profile, path, '/electron')
    return [executable, args, electronRunAsNode]
  }
  assert.deepEqual(start(engine('stockfish'), '/a/stockfish'), ['/a/stockfish', [], false])
  const lite = bundledEnginePath('/a/stockfish', engine('stockfish-lite'))
  assert.equal(lite, join('/a', 'stockfish-19-lite.js'))
  assert.deepEqual(start(engine('stockfish-lite'), lite), ['/electron', [lite], true])
  assert.deepEqual(start(engine('own', '/b/own.js'), '/a/stockfish'), ['/b/own.js', [], false])
})
