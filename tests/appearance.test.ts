import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BOARD_FOLDER, drawBoards, STONE } from '../scripts/draw-boards'
import { ASSETS, drawPieces } from '../scripts/draw-pieces'
import { Storage } from '../src/main/storage'
import { CHECKERS_STYLES } from '../src/shared/appearance'
import type { Preferences } from '../src/shared/types'
import { defaultPreferences, validatePreferences } from '../src/shared/validation'

test('older preferences gain Cburnett and Translucent without resetting existing settings', () => {
  const legacy: Partial<Preferences> = {
    ...defaultPreferences,
    depth: 9,
    theme: 'light',
    orientation: 'b'
  }
  delete legacy.pieceStyle
  delete legacy.checkersStyle
  delete legacy.boardStyle
  delete legacy.appColor
  delete legacy.soundStyle
  delete legacy.soundVolume
  const restored = validatePreferences(legacy as Preferences)
  assert.equal(restored.pieceStyle, 'cburnett')
  assert.equal(restored.checkersStyle, 'plain')
  assert.equal(restored.boardStyle, 'translucent')
  assert.equal(restored.appColor, '#858585')
  assert.equal(restored.soundStyle, 'auto')
  assert.equal(restored.soundVolume, 75)
  assert.equal(restored.depth, 9)
  assert.equal(restored.theme, 'light')
  assert.equal(restored.orientation, 'b')
})

test('unknown style identifiers and asset paths fall back to defaults, keeping other settings', () => {
  for (const patch of [
    { pieceStyle: '../../outside' },
    { boardStyle: 'https://example.com/board.png' },
    { pieceStyle: null },
    { boardStyle: 'unknown-board' },
    { boardStyle: 'constructor' },
    { pieceStyle: 'constructor' },
    { pieceStyle: 'alpha' },
    { checkersStyle: '../plain' },
    { checkersStyle: 'constructor' },
    { checkersStyle: 'cburnett' }
  ]) {
    const restored = validatePreferences({
      ...defaultPreferences,
      depth: 7,
      ...patch
    } as Preferences)
    assert.equal(restored.pieceStyle, 'cburnett')
    assert.equal(restored.checkersStyle, 'plain')
    assert.equal(restored.boardStyle, 'translucent')
    assert.equal(restored.depth, 7)
  }
})

test('boards from earlier builds map to their closest current board', () => {
  for (const [old, current] of [
    ['icy-sea', 'facet'],
    ['walnut', 'ply'],
    ['green', 'linen'],
    ['ink', 'translucent'],
    ['terracotta', 'terracotta'],
    ['lolz', 'translucent']
  ]) {
    const restored = validatePreferences({
      ...defaultPreferences,
      boardStyle: old
    } as unknown as Preferences)
    assert.equal(restored.boardStyle, current)
  }
})

test('piece sets from earlier builds map to their closest current set', () => {
  for (const [old, current] of [
    ['chessnut', 'cburnett'],
    ['celtic', 'club'],
    ['papercut', 'folded'],
    ['boxwood', 'boxwood'],
    ['blindfold', 'blindfold']
  ]) {
    const restored = validatePreferences({
      ...defaultPreferences,
      pieceStyle: old
    } as unknown as Preferences)
    assert.equal(restored.pieceStyle, current)
  }
})

test('the piece pictures are the ones scripts/draw-pieces.ts draws', async () => {
  const pieces = drawPieces()
  const files: string[] = []
  for (const folder of ['pieces', 'checkers'])
    for (const file of await readdir(join(ASSETS, folder), { recursive: true }))
      if (/\.\w+$/.test(file)) files.push(`${folder}/${file.replaceAll('\\', '/')}`)
  const pictures = ['wm', 'wk', 'bm', 'bk'].map((piece) => `checkers/regent/${piece}.avif`)
  assert.deepEqual(
    files.filter((file) => !file.startsWith('pieces/cburnett/')).sort(),
    [...pieces.keys(), ...pictures].sort()
  )
  for (const [file, picture] of pieces)
    assert.equal(await readFile(join(ASSETS, file), 'utf8'), picture, file)
})

test('every checkers set has a man and a king of both colors', () => {
  const pieces = drawPieces()
  for (const { id } of CHECKERS_STYLES.filter(({ id }) => id !== 'regent')) {
    const set = ['wm', 'wk', 'bm', 'bk'].map((piece) => pieces.get(`checkers/${id}/${piece}.svg`))
    assert.equal(new Set(set).size, 4, id)
    for (const picture of set) assert.match(picture!, /^<svg .*<\/svg>$/, id)
  }
})

test('the board pictures are the ones scripts/draw-boards.ts draws', async () => {
  const boards = drawBoards()
  assert.deepEqual(
    (await readdir(BOARD_FOLDER)).sort(),
    [...boards.keys(), ...STONE.map((id) => `${id}.avif`)].sort()
  )
  for (const [file, picture] of boards)
    assert.equal(await readFile(join(BOARD_FOLDER, file), 'utf8'), picture, file)
})

test('board and piece selections persist across storage restarts, including legacy settings', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-appearance-'))
  try {
    const storage = new Storage(directory)
    await storage.initialize()
    const original = (await storage.bootstrap()).preferences
    await storage.savePreferences({
      ...original,
      pieceStyle: 'boxwood',
      checkersStyle: 'regent',
      boardStyle: 'midnight',
      appColor: '#f680a0',
      soundStyle: 'disc',
      soundVolume: 26,
      gameSounds: false
    })

    const restarted = new Storage(directory)
    await restarted.initialize()
    const saved = (await restarted.bootstrap()).preferences
    assert.equal(saved.pieceStyle, 'boxwood')
    assert.equal(saved.checkersStyle, 'regent')
    assert.equal(saved.boardStyle, 'midnight')
    assert.equal(saved.appColor, '#f680a0')
    assert.equal(saved.soundStyle, 'disc')
    assert.equal(saved.soundVolume, 26)
    assert.equal(saved.gameSounds, false)

    const legacy: Partial<Preferences> = { ...saved, depth: 11 }
    delete legacy.pieceStyle
    delete legacy.boardStyle
    await writeFile(
      join(directory, 'state.json'),
      JSON.stringify({
        lastId: null,
        preferences: legacy,
        engines: [],
        bundledOptions: { Hash: 32 }
      })
    )
    const upgraded = new Storage(directory)
    await upgraded.initialize()
    const preferences = (await upgraded.bootstrap()).preferences
    assert.equal(preferences.boardStyle, 'translucent')
    assert.equal(preferences.pieceStyle, 'cburnett')
    assert.equal(preferences.depth, 11)
    assert.equal(preferences.reviewDepth, 14)
    assert.throws(
      () => upgraded.savePreferences({ ...preferences, reviewDepth: 31 }),
      /Invalid analysis settings/
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('game sounds start enabled for old libraries and honor an explicit mute', () => {
  const legacy: Partial<Preferences> & { sound: boolean } = { ...defaultPreferences, sound: false }
  delete legacy.gameSounds
  const upgraded = validatePreferences(legacy as Preferences)
  assert.equal(upgraded.gameSounds, true)
  assert.equal(validatePreferences({ ...upgraded, gameSounds: false }).gameSounds, false)
})

test('invalid colors and audio settings fall back independently of the selected board', () => {
  const prefs = validatePreferences({
    ...defaultPreferences,
    appColor: 'url(bad)',
    soundStyle: 'invalid',
    soundVolume: 105,
    boardStyle: 'ply'
  } as unknown as Preferences)
  assert.equal(prefs.appColor, defaultPreferences.appColor)
  assert.equal(prefs.soundStyle, 'auto')
  assert.equal(prefs.soundVolume, defaultPreferences.soundVolume)
  assert.equal(prefs.boardStyle, 'ply')
  assert.equal(validatePreferences({ ...prefs, appColor: '#AA00CC' }).appColor, '#aa00cc')
})

test('the last game’s level and time come back, unless they make no sense', () => {
  const restore = (newGame: unknown): unknown =>
    validatePreferences({ ...defaultPreferences, newGame } as Preferences).newGame
  const custom = { elo: null, minutes: 25, increment: 1 }
  assert.deepEqual(restore(custom), custom)
  assert.equal(restore(undefined), undefined)
  assert.equal(restore({ ...custom, minutes: 181 }), undefined)
  assert.equal(restore({ ...custom, increment: 0.5 }), undefined)
  assert.equal(restore({ ...custom, elo: '1500' }), undefined)
  // The other player may have a clock of its own.
  const uneven = { ...custom, opponent: { minutes: 0, increment: 5 } }
  assert.deepEqual(restore(uneven), uneven)
  assert.equal(restore({ ...custom, opponent: { minutes: 181, increment: 0 } }), undefined)
  assert.equal(restore({ ...custom, opponent: { minutes: 5 } }), undefined)
})

test('each game’s last engine match comes back, unless it makes no sense', () => {
  const restore = (matches: unknown): unknown =>
    validatePreferences({ ...defaultPreferences, matches } as Preferences).matches
  const match = {
    a: { engineId: 'regicide', elo: null, moveTime: 100 },
    b: { engineId: 'custom-1', elo: 2200, moveTime: 600_000 },
    games: 50,
    swapColors: false
  }
  assert.deepEqual(restore(undefined), { chess: undefined, checkers: undefined })
  assert.deepEqual(restore({ checkers: match }), { chess: undefined, checkers: match })
  const onTime = { ...match, a: { ...match.a, clock: { minutes: 3, increment: 2 } } }
  assert.deepEqual(restore({ checkers: onTime }), { chess: undefined, checkers: onTime })
  for (const broken of [
    { a: { ...match.a, moveTime: 99 } },
    { b: { ...match.b, moveTime: 600_001 } },
    { a: { ...match.a, clock: { minutes: 0, increment: 5 } } },
    { a: { ...match.a, clock: { minutes: 5 } } },
    { b: { ...match.b, clock: { minutes: 5, increment: 61 } } },
    { games: 0 },
    { games: 1001 },
    { games: 2.5 },
    { swapColors: 'yes' },
    { a: undefined },
    { b: { ...match.b, engineId: '../engine' } },
    { b: { ...match.b, elo: 99 } }
  ])
    assert.deepEqual(restore({ chess: { ...match, ...broken }, checkers: match }), {
      chess: undefined,
      checkers: match
    })
})
