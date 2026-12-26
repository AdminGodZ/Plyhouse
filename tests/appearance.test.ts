import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Storage } from '../src/main/storage'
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
  delete legacy.boardStyle
  const restored = validatePreferences(legacy as Preferences)
  assert.equal(restored.pieceStyle, 'cburnett')
  assert.equal(restored.boardStyle, 'translucent')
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
    { pieceStyle: 'alpha' }
  ]) {
    const restored = validatePreferences({
      ...defaultPreferences,
      depth: 7,
      ...patch
    } as Preferences)
    assert.equal(restored.pieceStyle, 'cburnett')
    assert.equal(restored.boardStyle, 'translucent')
    assert.equal(restored.depth, 7)
  }
})

test('boards from earlier builds map to their closest current board', () => {
  for (const [old, current] of [
    ['icy-sea', 'blue'],
    ['walnut', 'wood'],
    ['green', 'green'],
    ['lolz', 'translucent']
  ]) {
    const restored = validatePreferences({
      ...defaultPreferences,
      boardStyle: old
    } as unknown as Preferences)
    assert.equal(restored.boardStyle, current)
  }
})

test('board and piece selections persist across storage restarts, including legacy settings', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-appearance-'))
  try {
    const storage = new Storage(directory)
    await storage.initialize()
    const original = (await storage.bootstrap()).preferences
    await storage.savePreferences({ ...original, pieceStyle: 'fantasy', boardStyle: 'slate' })

    const restarted = new Storage(directory)
    await restarted.initialize()
    const saved = (await restarted.bootstrap()).preferences
    assert.equal(saved.pieceStyle, 'fantasy')
    assert.equal(saved.boardStyle, 'slate')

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
