import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Storage } from '../src/main/storage'
import { createGame, importPgn } from '../src/shared/game'
import { GAMES } from '../src/shared/games'
import { defaultPreferences } from '../src/shared/validation'

test('startup validates every branch and keeps valid neighbors of damaged files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-mixed-'))
  try {
    const games = join(directory, 'games')
    await mkdir(games)
    const invalid = importPgn('1. e4 (1. d4) e5')
    invalid.nodes[invalid.nodes[invalid.rootId].children[1]].fen = '8/8/8/8/8/8/8/8 w - - 0 1'
    const invalidText = JSON.stringify(invalid)
    const damagedFile = join(games, invalid.id + '.json')
    await writeFile(damagedFile, invalidText)
    await writeFile(join(games, 'broken.json'), '{')
    const shorthand = createGame()
    shorthand.nodes[shorthand.rootId].fen = '8/8/8/8/8/8/8/K6k w'
    const valid = [
      shorthand,
      GAMES.checkers.createGame(),
      ...Array.from({ length: 5 }, () => createGame())
    ]
    for (const game of valid) await writeFile(join(games, game.id + '.json'), JSON.stringify(game))
    await writeFile(join(directory, 'state.json'), JSON.stringify({ lastId: invalid.id }))
    const storage = new Storage(directory)
    await storage.initialize()
    const data = await storage.bootstrap()
    assert.equal(data.current, null)
    assert.deepEqual(data.games.map((item) => item.id).sort(), valid.map((game) => game.id).sort())
    assert.deepEqual(await storage.loadGame(shorthand.id), shorthand)
    await assert.rejects(storage.loadGame(invalid.id), /missing white king/)
    assert.equal(await readFile(damagedFile, 'utf8'), invalidText)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('invalid saved preferences do not discard engines, engine options or the last study', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-state-recovery-'))
  try {
    const game = createGame()
    await mkdir(join(directory, 'games'), { recursive: true })
    await writeFile(join(directory, 'games', `${game.id}.json`), JSON.stringify(game))
    const engine = { id: 'custom-engine', name: 'Custom', bundled: false, path: '/x', options: {} }
    await writeFile(
      join(directory, 'state.json'),
      JSON.stringify({
        lastId: game.id,
        // A theme this build does not know, for example.
        preferences: { ...defaultPreferences, theme: 'retired-theme' },
        engines: [engine],
        bundledOptions: { Hash: 96 },
        bundledLiteOptions: { Hash: 24 }
      })
    )
    const storage = new Storage(directory)
    await storage.initialize()
    assert.equal(storage.engine('custom-engine').path, '/x')
    assert.equal(storage.engine('stockfish').options.Hash, 96)
    assert.equal(storage.engine('stockfish-lite').options.Hash, 24)
    const data = await storage.bootstrap()
    assert.equal(data.current?.id, game.id)
    assert.deepEqual(data.preferences, defaultPreferences)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('settings from a build that bundled Cake move its users to Regicide', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-cake-retired-'))
  try {
    await writeFile(
      join(directory, 'state.json'),
      JSON.stringify({
        lastId: null,
        preferences: { ...defaultPreferences, checkersEngineId: 'cake' },
        engines: [],
        bundledOptions: { Hash: 32 },
        bundledLiteOptions: { Hash: 16 },
        regicideOptions: { Threads: 2, Hash: 128 },
        cakeOptions: { Hash: 256 }
      })
    )
    const storage = new Storage(directory)
    await storage.initialize()
    const data = await storage.bootstrap()
    assert.equal(data.preferences.checkersEngineId, 'regicide')
    assert.ok(!data.engines.some((engine) => engine.id === 'cake'))
    assert.deepEqual(storage.engine('regicide').options, { Threads: 2, Hash: 128 })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
