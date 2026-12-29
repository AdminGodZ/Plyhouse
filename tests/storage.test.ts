import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  truncate,
  utimes,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Storage } from '../src/main/storage'
import { createGame, importPgn, toLibraryEntry } from '../src/shared/game'
import { GAMES } from '../src/shared/games'
import { execFileSync } from 'node:child_process'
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
    // The names of two engines have to fit into the title of a study.
    const name = 'Custom'.repeat(40)
    const engine = { id: 'custom-engine', name, bundled: false, path: '/x', options: {} }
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
    assert.equal(storage.engine('custom-engine').name, name.slice(0, 79) + '…')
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

test('startup reads only the games that changed since the last start', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-index-'))
  const file = (id: string): string => join(directory, 'games', id + '.json')
  const titles = async (): Promise<string[]> => {
    const storage = new Storage(directory)
    await storage.initialize()
    return (await storage.bootstrap()).games.map((entry) => entry.title).sort()
  }
  try {
    await mkdir(join(directory, 'games'), { recursive: true })
    const [kept, edited, removed] = ['Kept', 'Edited', 'Removed'].map((title) =>
      createGame(undefined, title)
    )
    for (const game of [kept, edited, removed]) await writeFile(file(game.id), JSON.stringify(game))
    assert.deepEqual(await titles(), ['Edited', 'Kept', 'Removed'])

    // Unreadable now, but with the size and time it had: nobody opened it if it is still listed.
    const { size, atime, mtime } = await stat(file(kept.id))
    await utimes(file(kept.id), atime, mtime)
    await titles()
    await writeFile(file(kept.id), ' '.repeat(size))
    await utimes(file(kept.id), atime, mtime)
    await writeFile(file(edited.id), JSON.stringify({ ...edited, title: 'Edited later' }))
    await rm(file(removed.id))
    assert.deepEqual(await titles(), ['Edited later', 'Kept'])

    await writeFile(join(directory, 'index.json'), '{')
    assert.deepEqual(await titles(), ['Edited later'])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

const isWindows = process.platform === 'win32'

/** Runs `check` with a library that holds `studies`. */
async function withLibrary(
  studies: ReturnType<typeof createGame>[],
  check: (directory: string, open: () => Promise<Storage>) => Promise<void>
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-library-'))
  try {
    await mkdir(join(directory, 'games'), { recursive: true })
    for (const game of studies)
      await writeFile(join(directory, 'games', `${game.id}.json`), JSON.stringify(game))
    await check(directory, async () => {
      const storage = new Storage(directory)
      await storage.initialize()
      return storage
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

test('nothing in the folder of the studies hides the other studies', async () => {
  const good = createGame(undefined, 'Good')
  const undated = { ...createGame(undefined, 'Without a date'), updatedAt: 5 as unknown as string }
  await withLibrary([good, undated], async (directory, open) => {
    const games = join(directory, 'games')
    await mkdir(join(games, 'folder.json'))
    await writeFile(join(games, 'huge.json'), '')
    await truncate(join(games, 'huge.json'), 31_000_000)
    if (!isWindows) {
      await symlink(join(directory, 'nowhere'), join(games, 'link.json'))
      execFileSync('mkfifo', [join(games, 'pipe.json')])
    }
    for (let start = 0; start < 2; start++) {
      const { games } = await (await open()).bootstrap()
      assert.deepEqual(
        games.map(({ title }) => title),
        ['Good', 'Without a date']
      )
    }
  })
})

test('wrong entries of the index are read again from the study', async () => {
  const game = createGame(undefined, 'From the study')
  await withLibrary([game], async (directory, open) => {
    await open()
    const index = JSON.parse(await readFile(join(directory, 'index.json'), 'utf8'))
    const known = index.games[`${game.id}.json`]
    assert.equal(known.entry.title, 'From the study')
    for (const wrong of [
      null,
      { ...known, entry: null },
      { ...known, entry: { ...known.entry, title: 'Wrong', updatedAt: 5 } },
      { ...known, entry: { ...known.entry, title: 'Wrong', fen: '8/'.repeat(1000) } },
      { ...known, entry: { ...known.entry, title: 'Wrong', id: 'another' } }
    ]) {
      index.games[`${game.id}.json`] = wrong
      await writeFile(join(directory, 'index.json'), JSON.stringify(index))
      const { games } = await (await open()).bootstrap()
      assert.deepEqual(
        games.map(({ id, title }) => [id, title]),
        [[game.id, 'From the study']]
      )
    }
  })
})

test('the index of a huge library is still used', async () => {
  const game = createGame(undefined, 'Only in the index')
  await withLibrary([game], async (directory, open) => {
    await open()
    // Nobody can read the study now, so it is only listed when the index is.
    const file = join(directory, 'games', `${game.id}.json`)
    const { size, atime, mtime } = await stat(file)
    await utimes(file, atime, mtime)
    await open()
    await writeFile(file, ' '.repeat(size))
    await utimes(file, atime, mtime)
    const index = join(directory, 'index.json')
    await writeFile(index, (await readFile(index, 'utf8')) + ' '.repeat(31_000_000))
    const { games } = await (await open()).bootstrap()
    assert.deepEqual(
      games.map(({ title }) => title),
      ['Only in the index']
    )
  })
})

/** More studies than a start reads when the index is only unsure about them. Study 0 is the oldest. */
const MANY = 130
const manyStudies = (): ReturnType<typeof createGame>[] =>
  Array.from({ length: MANY }, (_, i) => ({
    ...createGame(undefined, `Study ${String(i).padStart(3, '0')}`),
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString()
  }))
const titlesOf = (games: { title: string }[] | null): string[] | undefined =>
  games?.map(({ title }) => title)
const fileOf = (directory: string, id: string): string => join(directory, 'games', `${id}.json`)
/** Writes a study again, `minutes` after 2027 began. A start reads the last ones at once. */
async function writeAt(file: string, text: string, minutes: number): Promise<void> {
  await writeFile(file, text)
  const time = new Date(Date.UTC(2027, 0, 1, 0, minutes))
  await utimes(file, time, time)
}
/** What index.json says, checked against the files: it may know less, but nothing wrong. */
async function readTrueIndex(directory: string): Promise<{ version: number; titles: string[] }> {
  const index = JSON.parse(await readFile(join(directory, 'index.json'), 'utf8'))
  const titles: string[] = []
  for (const [name, known] of Object.entries<{
    modified: number
    size: number
    entry: { title: string }
  }>(index.games)) {
    titles.push(known.entry.title)
    const file = join(directory, 'games', name)
    const { mtimeMs, size } = await stat(file)
    if (mtimeMs !== known.modified || size !== known.size) continue
    assert.deepEqual(known.entry, toLibraryEntry(JSON.parse(await readFile(file, 'utf8'))))
  }
  return { version: index.version, titles: titles.sort() }
}

test('a copied library is listed at once and read afterwards', async () => {
  const studies = manyStudies()
  await withLibrary(studies, async (directory, open) => {
    await open()
    const [renamed, damaged, foreign, moved] = studies
    for (const [i, game] of studies.entries())
      await writeAt(fileOf(directory, game.id), JSON.stringify(game), i)
    const change = (i: number, game: object): Promise<void> =>
      writeAt(fileOf(directory, studies[i].id), JSON.stringify(game), i)
    await change(0, { ...renamed, title: 'Study new' })
    await writeAt(fileOf(directory, damaged.id), ' '.repeat(JSON.stringify(damaged).length), 1)
    await change(2, { ...foreign, id: studies[9].id })
    await change(3, { ...moved, updatedAt: '2030-01-01T00:00:00.000Z' })

    const storage = await open()
    const known = studies.map(({ title }) => title).reverse()
    assert.deepEqual(titlesOf((await storage.bootstrap()).games), known)
    const right = ['Study 003', ...known.slice(0, -4), 'Study new']
    // Whoever asks again, as a new window does, gets the same.
    const answers = await Promise.all([storage.checkLibrary(), storage.checkLibrary()])
    for (const answer of [...answers, await storage.checkLibrary()])
      assert.deepEqual(titlesOf(answer), right)
    assert.deepEqual(titlesOf((await storage.bootstrap()).games), right)
    assert.deepEqual((await readTrueIndex(directory)).titles, [...right].sort())

    // Now the index is sure about all. The study in the wrong file gets an own name.
    const next = await open()
    assert.equal((await next.bootstrap()).games.length, MANY - 1)
    assert.equal(await next.checkLibrary(), null)
  })
})

test('a copied library without a difference changes nothing in the window', async () => {
  const studies = manyStudies()
  await withLibrary(studies, async (directory, open) => {
    await open()
    for (const [i, game] of studies.entries())
      await writeAt(fileOf(directory, game.id), JSON.stringify(game), i)
    const before = await readFile(join(directory, 'index.json'), 'utf8')
    assert.equal(await (await open()).checkLibrary(), null)
    assert.notEqual(await readFile(join(directory, 'index.json'), 'utf8'), before)
    assert.equal((await readTrueIndex(directory)).titles.length, MANY)
  })
})

test('an index of another version stays that until every study is read', async () => {
  const studies = manyStudies()
  await withLibrary(studies, async (directory, open) => {
    await open()
    const file = join(directory, 'index.json')
    const index = JSON.parse(await readFile(file, 'utf8'))
    index.version = 1
    for (const { entry } of Object.values<{ entry: { title: string } }>(index.games))
      entry.title = entry.title.replace('Study', 'Early')
    await writeFile(file, JSON.stringify(index))
    // Plyhouse ends before it has read them, but the deleted one is out of the index.
    const storage = await open()
    await storage.deleteGame(studies[5].id)
    for (let i = 0; i < 100 && (await readFile(file, 'utf8')).includes('Early 005'); i++)
      await new Promise((done) => setTimeout(done, 50))
    const left = JSON.parse(await readFile(file, 'utf8'))
    assert.deepEqual([left.version, Object.keys(left.games).length], [1, MANY - 1])

    const next = await open()
    const early = titlesOf((await next.bootstrap()).games)!.filter((title) => /Early/.test(title))
    assert.ok(early.length > 0 && early.length < MANY - 1)
    const right = studies.map(({ title }) => title).filter((title) => title !== 'Study 005')
    assert.deepEqual(titlesOf(await next.checkLibrary()), right.reverse())
    const { version, titles } = await readTrueIndex(directory)
    assert.deepEqual([version, titles], [2, [...right].sort()])
  })
})

test('what is saved or deleted while the library is read stays that way', async () => {
  const studies = manyStudies()
  await withLibrary(studies, async (directory, open) => {
    await open()
    for (const [i, game] of studies.entries())
      await writeAt(
        fileOf(directory, game.id),
        // Every tenth one has changed, so that the window gets a new list.
        JSON.stringify(i % 10 ? game : { ...game, title: game.title.replace('Study', 'Other') }),
        i
      )
    const storage = await open()
    // The window does this with the answers, in the order in which they come.
    let shown = (await storage.bootstrap()).games
    const save = async (game: ReturnType<typeof createGame>): Promise<void> => {
      const entry = await storage.saveGame(game)
      shown = [entry, ...shown.filter(({ id }) => id !== entry.id)]
    }
    const rename = (i: number): Promise<void> => save({ ...studies[i], title: `Named ${i}` })
    const remove = async (i: number): Promise<void> => {
      await storage.deleteGame(studies[i].id)
      shown = shown.filter(({ id }) => id !== studies[i].id)
    }
    // Two were read before Home, and two were not.
    for (const change of [rename(1), remove(2), remove(MANY - 1), rename(MANY - 2)]) await change
    const checked = storage.checkLibrary().then((list) => {
      // No date is different, so everything keeps its place in the window.
      assert.deepEqual(
        list?.map(({ id }) => id),
        shown.map(({ id }) => id)
      )
      shown = list!
    })
    const work = [rename(29), remove(28), save(createGame(undefined, 'Added'))]
    await new Promise((done) => setTimeout(done, 1))
    work.push(rename(10), remove(20), rename(27))
    await Promise.all([checked, ...work])
    const { games } = await (await open()).bootstrap()
    const titles = titlesOf(games)!
    for (const title of ['Added', 'Other 000', ...[1, 10, 27, 29, 128].map((i) => `Named ${i}`)])
      assert.ok(titles.includes(title), title)
    assert.equal(titles.length, MANY + 1 - 4)
    const byId = (entries: typeof games): object =>
      Object.fromEntries(entries.map((entry) => [entry.id, entry]))
    assert.deepEqual(byId(shown), byId(games))
  })
})

test('a study that is deleted while the library is read is not in the new index', async () => {
  const studies = manyStudies()
  await withLibrary(studies, async (directory, open) => {
    await open()
    for (const [i, game] of studies.entries())
      await writeAt(fileOf(directory, game.id), JSON.stringify(game), i)
    const storage = await open()
    // One that was read before Home, and one that was not.
    await Promise.all([MANY - 1, 0].map((i) => storage.deleteGame(studies[i].id)))
    await storage.checkLibrary()
    const { titles } = await readTrueIndex(directory)
    assert.deepEqual(
      titles,
      studies.slice(1, -1).map(({ title }) => title)
    )
  })
})

test('a study that is newer than the index knows is not undone by an old checkpoint', async () => {
  const studies = manyStudies()
  await withLibrary(studies, async (directory, open) => {
    const [game] = studies
    ;(await open()).checkpoint({
      ...game,
      title: 'Study old',
      updatedAt: '2026-06-01T00:00:00.000Z'
    })
    const later = { ...game, title: 'Study new', updatedAt: '2026-07-01T00:00:00.000Z' }
    for (const [i, study] of studies.entries())
      await writeAt(fileOf(directory, study.id), JSON.stringify(i ? study : later), i)
    const storage = await open()
    await storage.bootstrap()
    assert.equal((await storage.loadGame(game.id)).title, 'Study new')
    assert.ok(!(await readdir(directory)).includes('checkpoint.json'))
  })
})

test('a copied study file becomes a study of its own', async () => {
  const game = createGame(undefined, 'Opening notes')
  await withLibrary([game], async (directory, open) => {
    const games = join(directory, 'games')
    await copyFile(join(games, `${game.id}.json`), join(games, `${game.id} copy.json`))
    const listed = (await (await open()).bootstrap()).games
    assert.deepEqual(
      listed.map(({ title }) => title),
      ['Opening notes', 'Opening notes']
    )
    const copy = listed.find(({ id }) => id !== game.id)!
    const storage = await open()
    assert.equal((await storage.loadGame(copy.id)).id, copy.id)
    await storage.deleteGame(copy.id)
    assert.equal((await storage.loadGame(game.id)).title, 'Opening notes')
    assert.deepEqual(await readdir(games), [`${game.id}.json`])
    assert.equal((await (await open()).bootstrap()).games.length, 1)
  })
})

test('deleting a study also removes its title and players from the index', async () => {
  const [kept, deleted] = ['Kept', 'Deleted'].map((title) => createGame(undefined, title))
  await withLibrary([kept, deleted], async (directory, open) => {
    const storage = await open()
    const index = (): Promise<string> => readFile(join(directory, 'index.json'), 'utf8')
    assert.match(await index(), /Deleted/)
    await storage.deleteGame(deleted.id)
    // Not at once, so that deleting many studies in a row writes the index once.
    for (let i = 0; i < 100 && (await index()).includes('Deleted'); i++)
      await new Promise((done) => setTimeout(done, 50))
    assert.doesNotMatch(await index(), /Deleted/)
    assert.match(await index(), /Kept/)
  })
})

test(
  'a link under the name of a temporary file is not followed',
  { skip: isWindows && 'Links need extra rights on Windows.' },
  async () => {
    const game = createGame()
    await withLibrary([game], async (directory, open) => {
      const victim = join(directory, 'victim.txt')
      await writeFile(victim, 'untouched')
      const files = ['index', 'state', 'checkpoint', join('games', game.id)]
      for (const file of files) await symlink(victim, join(directory, `${file}.json.tmp`))
      const storage = await open()
      await storage.saveGame({ ...game, title: 'Saved' })
      storage.checkpoint({ ...game, title: 'Unsaved' })
      assert.equal(await readFile(victim, 'utf8'), 'untouched')
      for (const file of files)
        assert.ok((await lstat(join(directory, `${file}.json`))).isFile(), `${file} is a link`)
      assert.equal((await (await open()).bootstrap()).current?.title, 'Unsaved')
    })
  }
)

test(
  'a last change that cannot be restored waits for the next start',
  { skip: (isWindows || process.getuid?.() === 0) && 'Folders cannot be made read-only here.' },
  async () => {
    const game = createGame(undefined, 'Saved')
    await withLibrary([game], async (directory, open) => {
      const games = join(directory, 'games')
      const checkpoint = { ...game, title: 'Changed', updatedAt: '2030-01-01T00:00:00.000Z' }
      ;(await open()).checkpoint(checkpoint)
      await chmod(games, 0o500)
      const titles = async (): Promise<string[]> =>
        (await (await open()).bootstrap()).games.map(({ title }) => title)
      assert.deepEqual(await titles(), ['Saved'])
      await chmod(games, 0o700)
      assert.deepEqual(await titles(), ['Changed'])

      // One that is older than the study was left over, and must not undo later changes.
      const storage = await open()
      storage.checkpoint(checkpoint)
      await storage.saveGame({ ...game, title: 'Later', updatedAt: '2031-01-01T00:00:00.000Z' })
      assert.deepEqual(await titles(), ['Later'])
      assert.deepEqual((await readdir(directory)).sort(), ['games', 'index.json', 'state.json'])
    })
  }
)

test('one unusable engine does not discard the others, and damaged settings are kept', async () => {
  await withLibrary([createGame()], async (directory, open) => {
    const file = join(directory, 'state.json')
    const mine = {
      id: 'mine',
      name: 'Mine',
      path: '/x',
      bundled: false,
      options: { Hash: 64, Wrong: {} },
      availableOptions: [{ name: 'Hash', type: 'spin', default: '16', min: 1, max: 64 }, null],
      games: ['chess', 'go']
    }
    const preferences = { ...defaultPreferences, theme: 'light' }
    const engines = [null, 'x', { ...mine, id: {} }, { ...mine, name: 5 }, mine]
    await writeFile(file, JSON.stringify({ lastId: null, preferences, engines }))
    const data = await (await open()).bootstrap()
    assert.equal(data.preferences.theme, 'light')
    assert.deepEqual(
      data.engines.filter(({ bundled }) => !bundled),
      [
        {
          ...mine,
          options: { Hash: 64 },
          availableOptions: [mine.availableOptions[0]],
          games: undefined,
          scoreSide: undefined
        }
      ]
    )
    await writeFile(file, '{"engines":[')
    assert.equal((await (await open()).bootstrap()).preferences.theme, defaultPreferences.theme)
    assert.equal(await readFile(`${file}.damaged`, 'utf8'), '{"engines":[')
  })
})
