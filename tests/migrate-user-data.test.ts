import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrateUserData } from '../src/main/migrate-user-data'

async function appData(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'plyhouse-migrate-'))
}

test('the old Chessium folder moves to Plyhouse on first launch', async () => {
  const root = await appData()
  try {
    await mkdir(join(root, 'chessium', 'library', 'games'), { recursive: true })
    await writeFile(join(root, 'chessium', 'library', 'state.json'), '{"lastId":"a"}')
    assert.equal(migrateUserData(root, join(root, 'plyhouse')), 'moved-folder')
    assert.equal(
      await readFile(join(root, 'plyhouse', 'library', 'state.json'), 'utf8'),
      '{"lastId":"a"}'
    )
    assert.equal(existsSync(join(root, 'chessium')), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('only the library moves when the new folder already exists', async () => {
  const root = await appData()
  try {
    await mkdir(join(root, 'chessium', 'library'), { recursive: true })
    await mkdir(join(root, 'plyhouse', 'Cache'), { recursive: true })
    assert.equal(migrateUserData(root, join(root, 'plyhouse')), 'moved-library')
    assert.equal(existsSync(join(root, 'plyhouse', 'library')), true)
    assert.equal(existsSync(join(root, 'plyhouse', 'Cache')), true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('an existing Plyhouse library is never overwritten', async () => {
  const root = await appData()
  try {
    await mkdir(join(root, 'chessium', 'library'), { recursive: true })
    await mkdir(join(root, 'plyhouse', 'library'), { recursive: true })
    await writeFile(join(root, 'plyhouse', 'library', 'state.json'), 'new')
    assert.equal(migrateUserData(root, join(root, 'plyhouse')), 'none')
    assert.equal(await readFile(join(root, 'plyhouse', 'library', 'state.json'), 'utf8'), 'new')
    assert.equal(existsSync(join(root, 'chessium', 'library')), true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a failed move is tried again while the new library holds nothing', async () => {
  const root = await appData()
  try {
    const [old, library] = ['chessium', 'plyhouse'].map((name) => join(root, name, 'library'))
    await mkdir(join(old, 'games'), { recursive: true })
    await writeFile(join(old, 'games', 'a.json'), '{}')
    await mkdir(join(library, 'games'), { recursive: true })
    await writeFile(join(library, 'games', 'b.json'), '{}')
    assert.equal(migrateUserData(root, join(root, 'plyhouse')), 'none')
    await rm(join(library, 'games', 'b.json'))
    assert.equal(migrateUserData(root, join(root, 'plyhouse')), 'moved-library')
    assert.equal(existsSync(join(library, 'games', 'a.json')), true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('nothing happens without an old library', async () => {
  const root = await appData()
  try {
    assert.equal(migrateUserData(root, join(root, 'plyhouse')), 'none')
    assert.equal(existsSync(join(root, 'plyhouse')), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
