import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readPieceFolder } from '../src/main/piece-folder'
import { Storage } from '../src/main/storage'
import type { OwnPiecesId } from '../src/shared/appearance'
import { PIECE_CODES, pieceOfFile, type OwnPieces } from '../src/shared/own-pieces'

const PICTURE = `data:image/webp;base64,UklGR${'A'.repeat(40)}==`
const set = (name: string): Omit<OwnPieces, 'id'> => ({
  name,
  pictures: Object.fromEntries(PIECE_CODES.map((code) => [code, PICTURE])) as OwnPieces['pictures']
})

async function inFolder(run: (folder: string) => Promise<void>): Promise<void> {
  const folder = await mkdtemp(join(tmpdir(), 'plyhouse-own-pieces-'))
  try {
    await run(folder)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

test('a file name says which piece it shows', () => {
  for (const [name, piece] of [
    ['wk.png', 'wk'],
    ['wK.svg', 'wk'],
    ['bB.svg', 'bb'],
    ['w_n.webp', 'wn'],
    ['white-king.png', 'wk'],
    ['White Knight.PNG', 'wn'],
    ['blackBishop.svg', 'bb'],
    ['king_white.png', 'wk'],
    ['knight-black.png', 'bn'],
    ['pawnw.png', 'wp']
  ])
    assert.equal(pieceOfFile(name), piece, name)
  for (const name of ['board.png', 'wx.png', 'white.png', 'king.png', 'wking2.png', '.png', 'wk'])
    assert.equal(pieceOfFile(name), name === 'wk' ? 'wk' : undefined, name)
})

test('a folder gives its twelve pictures or says which are missing', async () => {
  await inFolder(async (parent) => {
    const folder = join(parent, 'Night owls')
    await mkdir(folder)
    await assert.rejects(readPieceFolder(folder), /no pictures of chess pieces/)
    for (const code of PIECE_CODES) await writeFile(join(folder, `${code}.png`), code)
    await writeFile(join(folder, 'white-king.svg'), 'drawing')
    await writeFile(join(folder, 'wk.txt'), 'notes')
    const { name, files } = await readPieceFolder(folder)
    assert.equal(name, 'Night owls')
    const inner = join(folder, 'Pieces')
    await mkdir(inner)
    for (const code of PIECE_CODES) await writeFile(join(inner, `${code}.png`), code)
    assert.equal((await readPieceFolder(inner)).name, 'Night owls')
    assert.deepEqual(Object.keys(files).sort(), [...PIECE_CODES].sort())
    // A drawing is sharper than a picture.
    assert.equal(files.wk.file, 'white-king.svg')
    assert.equal(files.wk.type, 'image/svg+xml')
    assert.equal(Buffer.from(files.bp.bytes).toString(), 'bp')
    await rm(join(folder, 'bn.png'))
    await rm(join(folder, 'wq.png'))
    await assert.rejects(readPieceFolder(folder), {
      message:
        'This folder has no picture of the white queen and black knight. Name it like wq.png or white-queen.png.'
    })
    await mkdir(join(folder, 'bn.png'))
    await writeFile(join(folder, 'wq.png'), 'wq')
    await assert.rejects(readPieceFolder(folder), /bn\.png is not a file/)
    await rm(join(folder, 'bn.png'), { recursive: true })
    await writeFile(join(folder, 'bn.png'), '')
    await truncate(join(folder, 'bn.png'), 11_000_000)
    await assert.rejects(readPieceFolder(folder), /bn\.png is too large/)
  })
})

test('own pieces stay in the library until they are removed', async () => {
  await inFolder(async (directory) => {
    const storage = new Storage(directory)
    await storage.initialize()
    assert.deepEqual((await storage.bootstrap()).ownPieces, [])
    const owls = await storage.addPieces(set('  Night owls '))
    const cats = await storage.addPieces(set('Cats'))
    assert.match(owls.id, /^own-[0-9a-f-]{36}$/)
    assert.equal(owls.name, 'Night owls')
    const { preferences } = await storage.bootstrap()
    await storage.savePreferences({ ...preferences, pieceStyle: owls.id })
    await writeFile(join(directory, 'pieces', 'own-broken.json'), '{')
    await writeFile(
      join(directory, 'pieces', 'own-outside.json'),
      JSON.stringify({
        ...set('Outside'),
        pictures: { ...set('').pictures, wk: 'https://example.com/wk.png' }
      })
    )

    const restarted = new Storage(directory)
    await restarted.initialize()
    const data = await restarted.bootstrap()
    assert.equal(data.preferences.pieceStyle, owls.id)
    assert.deepEqual(data.ownPieces, [cats, owls])
    await restarted.removePieces(cats.id)
    assert.equal((await restarted.bootstrap()).preferences.pieceStyle, owls.id)
    await restarted.removePieces(owls.id)
    const after = await restarted.bootstrap()
    assert.equal(after.preferences.pieceStyle, 'cburnett')
    assert.deepEqual(after.ownPieces, [])
    const state = JSON.parse(await readFile(join(directory, 'state.json'), 'utf8'))
    assert.equal(state.preferences.pieceStyle, 'cburnett')
  })
})

test('only finished pictures are stored, and nothing outside of the library is removed', async () => {
  await inFolder(async (directory) => {
    const storage = new Storage(directory)
    await storage.initialize()
    const { pictures } = set('')
    for (const bn of [undefined, 'data:image/svg+xml;base64,UklGRAAA', 'x.webp', PICTURE + '"'])
      await assert.rejects(
        storage.addPieces({
          name: 'Cats',
          pictures: { ...pictures, bn } as OwnPieces['pictures']
        }),
        /Invalid chess pieces/
      )
    await assert.rejects(storage.addPieces(set(' ')), /Invalid chess pieces/)
    for (const id of ['own-../state', 'state', '../own-state'])
      await assert.rejects(storage.removePieces(id as OwnPiecesId), /Invalid identifier/)
    assert.deepEqual(await readdir(join(directory, 'pieces')).catch(() => []), [])
  })
})
