import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  reviewEngineCount,
  reviewMoves,
  reviewStretches,
  type Stretch
} from '../src/main/chess-review'
import { EngineManager } from '../src/main/engines'
import { Storage } from '../src/main/storage'
import { UciEngine } from '../src/main/uci'
import { importPgn, mainline } from '../src/shared/game'
import type { EngineProfile, MoveReview, ReviewReport } from '../src/shared/types'

const GB = 1024 ** 3
const profile: EngineProfile = {
  id: 'stockfish',
  name: 'Stockfish 19 Full',
  bundled: true,
  options: { Hash: 32, Threads: 1 }
}
/** The start of Kasparov against Topalov, Wijk aan Zee 1999. */
const game =
  importPgn(`1. e4 d6 2. d4 Nf6 3. Nc3 g6 4. Be3 Bg7 5. Qd2 c6 6. f3 b5 7. Nge2 Nbd7 8. Bh6 Bxh6
9. Qxh6 Bb7 10. a3 e5 11. O-O-O Qe7 12. Kb1 a6 13. Nc1 O-O-O 14. Nb3 exd4 15. Rxd4 c5 16. Rd1 Nb6
17. g3 Kb8 18. Na5 Ba8 *`)
const nodes = mainline(game)

/**
 * An engine whose scores depend on the position, the move, the depth and, with `remembers`, on how
 * many searches it did since it last forgot everything. With `stops`, the first process that reaches
 * that many moves ends.
 */
async function fixture(options: { remembers?: boolean; stops?: number }): Promise<{
  directory: string
  path: string
  stopped: () => boolean
  dispose: () => Promise<void>
}> {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-shared-review-'))
  const path = join(directory, 'stockfish-19-single.js')
  const flag = join(directory, 'stopped')
  await writeFile(
    path,
    `const { Chess } = require(${JSON.stringify(resolve('node_modules/chess.js'))})
    const { createHash } = require('node:crypto')
    let multiPV = 1, searches = 0, position = ''
    require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
      if (line === 'uci') {
        console.log('id name Stockfish 19 fixture')
        console.log('option name MultiPV type spin default 1 min 1 max 256')
        console.log('uciok')
      } else if (line === 'isready') console.log('readyok')
      else if (line === 'ucinewgame') searches = 0
      else if (line.startsWith('setoption name MultiPV value ')) multiPV = Number(line.split(' ').at(-1))
      else if (line.startsWith('position fen ')) position = line.slice(13)
      else if (line.startsWith('go ')) {
        const [fen, history] = position.split(' moves ')
        const moves = history ? history.split(' ') : []
        if (moves.length === ${options.stops ?? -1})
          try {
            require('node:fs').openSync(${JSON.stringify(flag)}, 'wx')
            process.exit(1)
          } catch {}
        const board = new Chess(fen)
        for (const m of moves) board.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] })
        const depth = line.match(/depth (\\d+)/)[1]
        const only = line.match(/searchmoves (.+)/)?.[1].split(' ')
        const memory = ${options.remembers ? 'searches++' : '0'}
        const lines = board.moves({ verbose: true })
          .map((m) => m.from + m.to + (m.promotion || ''))
          .filter((m) => !only || only.includes(m))
          .map((m) => ({
            m,
            cp: createHash('sha256').update([position, m, depth, memory].join()).digest().readInt16LE() % 400
          }))
          .sort((a, b) => b.cp - a.cp)
          .slice(0, multiPV)
        lines.forEach(({ m, cp }, i) =>
          console.log('info depth ' + depth + ' multipv ' + (i + 1) + ' score cp ' + cp + ' nodes 1 pv ' + m)
        )
        console.log('bestmove ' + lines[0].m)
      } else if (line === 'quit') process.exit(0)
    })`
  )
  return {
    directory,
    path,
    stopped: () => existsSync(flag),
    dispose: () => rm(directory, { recursive: true, force: true })
  }
}

async function review(path: string, stretches: Stretch[], engines: number): Promise<MoveReview[]> {
  const running = Array.from({ length: engines }, () => new UciEngine(profile, path))
  try {
    return await reviewMoves(
      { game, nodes, engineId: 'stockfish', depth: 6, ratings: { w: 1500, b: 1500 } },
      profile,
      running,
      stretches,
      () => {},
      () => {}
    )
  } finally {
    for (const engine of running) engine.dispose()
  }
}

test('the number of review engines follows the cores, the memory and the hash size', () => {
  const count = (cores: number, memory: number, options = {}, id = 'stockfish'): number =>
    reviewEngineCount(
      { ...profile, id, options: { ...profile.options, ...options } },
      cores,
      memory * GB
    )
  assert.equal(count(16, 32), 6)
  assert.equal(count(8, 16), 4)
  // Computers report a little less memory than they are sold with.
  assert.equal(count(8, 7.7), 2)
  assert.equal(count(8, 4), 1)
  assert.equal(count(2, 16), 1)
  assert.equal(count(1, 1), 1)
  assert.equal(count(16, 16, { Hash: 1024 }), 1)
  assert.equal(count(16, 32, { Threads: 4 }), 2)
  assert.equal(count(16, 8, {}, 'stockfish-lite'), 6)
})

test('stretches cover the main line once and keep the opening book together', () => {
  const stretches = reviewStretches(game, nodes)
  assert.equal(stretches[0].start, 0)
  assert.equal(stretches.at(-1)!.end, nodes.length)
  for (const [i, { start, end }] of stretches.entries()) {
    assert.ok(end > start)
    if (i) assert.equal(start, stretches[i - 1].end)
  }
  const book = importPgn(
    '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Na5 *'
  )
  assert.ok(reviewStretches(book, mainline(book))[0].end >= 16)
})

test('a review in parts is the review of the game in one piece', async () => {
  const f = await fixture({})
  try {
    const whole = await review(f.path, [{ start: 0, end: nodes.length }], 1)
    // Parts of one move: every move is graded without knowing the one before it at first.
    const single = nodes.map((_, start) => ({ start, end: start + 1 }))
    const [parts, moves] = await Promise.all([
      review(f.path, reviewStretches(game, nodes), 3),
      review(f.path, single, 3)
    ])
    assert.deepEqual(parts, whole)
    assert.deepEqual(moves, whole)
    const slips = whole.filter((move) => move.expectedPointsLoss >= 0.1).length
    assert.ok(slips > 5, `Only ${slips} moves change how the next one is graded.`)
  } finally {
    await f.dispose()
  }
})

test('a review is the same for any number of engines, also when one of them stops', async () => {
  const [steady, failing] = await Promise.all([
    fixture({ remembers: true }),
    fixture({ remembers: true, stops: 20 })
  ])
  const report = async (path: string, directory: string, engines: number): Promise<unknown> => {
    const storage = new Storage(directory)
    await storage.initialize()
    const manager = new EngineManager(storage, path, undefined, undefined, () => engines)
    const seen = new Set<string>()
    const completed: number[] = []
    try {
      const result: ReviewReport = await manager.review(
        { id: 'review', game, engineId: 'stockfish', depth: 6, rating: 1500 },
        (progress) => {
          completed.push(progress.completed)
          if (progress.move) seen.add(progress.move.nodeId)
        }
      )
      assert.equal(seen.size, nodes.length)
      assert.deepEqual(
        completed,
        [...completed].sort((a, b) => a - b)
      )
      assert.equal(completed.at(-1), nodes.length)
      return { ...result, completedAt: '' }
    } finally {
      manager.dispose()
    }
  }
  try {
    const one = await report(steady.path, steady.directory, 1)
    assert.deepEqual(await report(steady.path, steady.directory, 4), one)
    assert.equal(failing.stopped(), false)
    assert.deepEqual(await report(failing.path, failing.directory, 3), one)
    assert.equal(failing.stopped(), true)
  } finally {
    await Promise.all([steady.dispose(), failing.dispose()])
  }
})

test('a review whose only engine stops says so, and cancelling ends every engine', async () => {
  const f = await fixture({ stops: 20 })
  const storage = new Storage(f.directory)
  await storage.initialize()
  const request = { id: 'review', game, engineId: 'stockfish', depth: 6, rating: 1500 }
  const alone = new EngineManager(storage, f.path, undefined, undefined, () => 1)
  const shared = new EngineManager(storage, f.path, undefined, undefined, () => 3)
  try {
    await assert.rejects(
      alone.review(request, () => {}),
      /Engine stopped unexpectedly/
    )
    const cancelled = shared.review(request, ({ completed }) => {
      if (completed === 3) shared.cancelReview('review')
    })
    await assert.rejects(cancelled, /cancelled/)
  } finally {
    alone.dispose()
    shared.dispose()
    await f.dispose()
  }
})
