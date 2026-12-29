import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  reviewEngineCount,
  reviewMoves,
  reviewStretches,
  type Stretch
} from '../src/main/chess-review'
import { EngineManager } from '../src/main/engines'
import { GameMemory, ReviewMemory } from '../src/main/review-memory'
import { Storage } from '../src/main/storage'
import { UciEngine } from '../src/main/uci'
import { addMove, importPgn, mainline, removeNode } from '../src/shared/game'
import { withRating } from '../src/shared/players'
import type {
  EngineProfile,
  GameDocument,
  MoveReview,
  ReviewReport,
  ReviewRequest
} from '../src/shared/types'

const GB = 1024 ** 3
const profile: EngineProfile = {
  id: 'stockfish',
  name: 'Stockfish 19',
  bundled: true,
  options: { Hash: 32, Threads: 1 }
}
/** The start of Kasparov against Topalov, Wijk aan Zee 1999. */
const pgn = `1. e4 d6 2. d4 Nf6 3. Nc3 g6 4. Be3 Bg7 5. Qd2 c6 6. f3 b5 7. Nge2 Nbd7 8. Bh6 Bxh6
9. Qxh6 Bb7 10. a3 e5 11. O-O-O Qe7 12. Kb1 a6 13. Nc1 O-O-O 14. Nb3 exd4 15. Rxd4 c5 16. Rd1 Nb6
17. g3 Kb8 18. Na5 Ba8 *`
const game = importPgn(pgn)
const nodes = mainline(game)

/**
 * An engine whose scores depend on the position, the move, the depth and, with `remembers`, on how
 * many searches it did since it last forgot everything. With `stops`, the first process that reaches
 * that many moves ends. With `stalls`, the first search there only ends when it is told to.
 */
async function fixture(options: { remembers?: boolean; stops?: number; stalls?: number }): Promise<{
  directory: string
  path: string
  stopped: () => boolean
  dispose: () => Promise<void>
}> {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-shared-review-'))
  const path = join(directory, 'stockfish-19.js')
  const flag = join(directory, 'stopped')
  await writeFile(
    path,
    `#!${process.execPath}
    const { Chess } = require(${JSON.stringify(resolve('node_modules/chess.js'))})
    const { createHash } = require('node:crypto')
    let multiPV = 1, searches = 0, position = '', stalled = ''
    const answer = (line) => {
      if (line === 'stop' && stalled) answer(stalled.replace(/depth .+/, 'depth 2'))
      else if (line === 'uci') {
        console.log('id name Stockfish 19 fixture')
        console.log('option name MultiPV type spin default 1 min 1 max 256')
        console.log('option name Threads type spin default 1 min 1 max 16')
        console.log('option name Hash type spin default 16 min 1 max 1024')
        console.log('option name UCI_ShowWDL type check default false')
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
        if (moves.length === ${options.stalls ?? -1} && !stalled)
          try {
            require('node:fs').openSync(${JSON.stringify(flag)}, 'wx')
            stalled = line
            return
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
    }
    require('node:readline').createInterface({ input: process.stdin }).on('line', answer)`,
    { mode: 0o755 }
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
  assert.equal(count(8, 7.7), 4)
  assert.equal(count(8, 4), 2)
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

test('a review stays what a new one would say when side lines come and go', async (t) => {
  const f = await fixture({ remembers: true })
  t.after(() => f.dispose())
  const storage = new Storage(f.directory)
  await storage.initialize()
  const search = t.mock.method(UciEngine.prototype, 'search')
  const review = async (study: GameDocument): Promise<ReviewReport> => {
    // One that knows no moves yet, or it would only repeat what it said before.
    const manager = new EngineManager(storage, f.path, undefined, undefined, () => 3)
    search.mock.resetCalls()
    try {
      const report = await manager.review(
        { id: 'review', game: study, engineId: 'stockfish', depth: 6, rating: 1500 },
        () => {}
      )
      assert.ok(search.mock.callCount() >= nodes.length)
      return { ...report, completedAt: '' }
    } finally {
      manager.dispose()
    }
  }
  const report = await review(game)
  let study: GameDocument = { ...game, review: report }
  // At the first move, in the opening book, after it and at the last move.
  const branches = [
    [game.rootId, 'd4', 'd5'],
    [nodes[1].id, 'Nf3', 'Nf6'],
    [nodes[20].id, 'Qc7'],
    [nodes[34].id, 'Bc8']
  ]
  for (const [from, ...moves] of branches)
    study = moves.reduce((last, move) => addMove(last, move), { ...study, currentId: from })
  assert.deepEqual(study.review, report)
  assert.deepEqual(await review(study), report)
  for (const [from] of branches) {
    study = removeNode(study, study.nodes[from].children[1])
    assert.deepEqual(study.review, report)
  }
  assert.deepEqual(await review(study), report)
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

/** Reviews with one manager, as in one session of Plyhouse, and counts the searches. */
async function session(
  t: TestContext,
  f: { path: string; directory: string },
  engines = 3
): Promise<{
  manager: EngineManager
  storage: Storage
  review: (
    study?: GameDocument,
    options?: Partial<ReviewRequest>,
    cancelAt?: number
  ) => Promise<{
    moves: unknown[]
    rest: unknown
    searches: number
    known: number
    /** The first move of the game that an engine looked at. */
    from: number
  }>
}> {
  const storage = new Storage(f.directory)
  await storage.initialize()
  const manager = new EngineManager(storage, f.path, undefined, undefined, () => engines)
  t.after(() => manager.dispose())
  return {
    manager,
    storage,
    review: async (study = importPgn(pgn), options, cancelAt) => {
      const search = t.mock.method(UciEngine.prototype, 'search')
      const request = { id: 'review', game: study, engineId: 'stockfish', depth: 6, rating: 1500 }
      let known = 0
      try {
        const { moves, ...rest } = await manager.review({ ...request, ...options }, (progress) => {
          known += progress.known?.length ?? 0
          if (progress.completed === cancelAt) manager.cancelReview('review')
        })
        // Every study has its own moves, and the review has to be about those.
        assert.deepEqual(
          moves.map((move) => move.nodeId),
          mainline(study).map((node) => node.id)
        )
        return {
          moves: moves.map((move) => ({ ...move, nodeId: '' })),
          rest: { ...rest, completedAt: '' },
          searches: search.mock.callCount(),
          known,
          from: Math.min(
            ...search.mock.calls.map((call) => call.arguments[0].history!.moves.length)
          )
        }
      } finally {
        search.mock.restore()
      }
    }
  }
}

test('what was graded before needs no search, and the review is the one from scratch', async (t) => {
  const f = await fixture({ remembers: true })
  t.after(() => f.dispose())
  const { review } = await session(t, f)
  const [longer, shorter, changed] = [
    pgn.replace('*', '19. Bh3 *'),
    pgn.replace(' Ba8 *', ' *'),
    pgn.replace(' a6 ', ' a5 ').replace('18. Na5', '18. Nxa5')
  ]
  const enPassant =
    '[FEN "rnbqkbnr/ppp1pppp/8/8/3pP3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 3"]\n\n3... e5 *'
  assert.equal((await review()).known, 0)
  // The book ends after nine moves, so the stretches start at 0, 9, 17, 25 and 33.
  for (const [text, known, options] of [
    [pgn, 36],
    // The last stretch had three moves and has four now: the engine has to start it again.
    [longer, 33],
    [shorter, 35],
    [changed, 17],
    [changed, 36],
    [pgn, 0, { depth: 7 }],
    [pgn, 0, { rating: 1100 }],
    // A rating in the game counts instead of the one in the settings.
    [`[WhiteElo "1500"]\n[BlackElo "1500"]\n\n${pgn}`, 36, { rating: 900 }],
    [`[BlackElo "1900"]\n\n${pgn}`, 0],
    // The same position after the first move, but not before it.
    [enPassant, 0],
    [enPassant.replace('e3', '-'), 0],
    [pgn, 36]
  ] as [string, number, Partial<ReviewRequest>?][]) {
    const scratch = await (await session(t, f, 1)).review(importPgn(text), options)
    const again = await review(importPgn(text), options)
    const about = `${text.slice(0, 20)} … ${text.slice(-20)} ${JSON.stringify(options)}`
    assert.deepEqual(again.moves, scratch.moves, about)
    assert.deepEqual(again.rest, scratch.rest, about)
    assert.equal(again.known, known, about)
    if (known === again.moves.length) assert.equal(again.searches, 0, about)
    else assert.ok(again.searches && again.from >= known, about)
  }
})

test('with another rating of a player every move is graded anew, as from scratch', async (t) => {
  const f = await fixture({ remembers: true })
  t.after(() => f.dispose())
  const { review } = await session(t, f)
  const study = importPgn(pgn)
  const first = await review(study)
  const labels = ({ moves }: { moves: unknown[] }): unknown[] =>
    (moves as MoveReview[]).map((move) => move.classification)
  const seen = [labels(first)]
  // White gets a rating, then Black one too, then White another one.
  let rated = study
  for (const [side, rating] of [
    ['w', 2700],
    ['b', 600],
    ['w', 600]
  ] as const) {
    rated = withRating(rated, side, rating)
    const scratch = await (await session(t, f, 1)).review(rated)
    const again = await review(rated)
    assert.deepEqual(again.moves, scratch.moves)
    assert.deepEqual(again.rest, scratch.rest)
    assert.equal(again.known, 0)
    for (const other of seen) assert.notDeepEqual(labels(again), other)
    seen.push(labels(again))
    assert.equal((await review(rated)).searches, 0)
  }
  // Without the ratings it is the first review once more.
  const back = await review(withRating(withRating(rated, 'w', undefined), 'b', undefined))
  assert.deepEqual([back.moves, back.rest, back.searches], [first.moves, first.rest, 0])
})

test('a review goes on after it was cancelled or its engine stopped, and stays the same', async (t) => {
  const [steady, failing] = await Promise.all([
    fixture({ remembers: true }),
    fixture({ remembers: true, stops: 20 })
  ])
  t.after(() => Promise.all([steady.dispose(), failing.dispose()]))
  const scratch = await (await session(t, steady)).review()
  for (const [cancelAt, known] of [
    [4, 0],
    [18, 17],
    [32, 25]
  ]) {
    const { review } = await session(t, steady, 1)
    await assert.rejects(review(undefined, {}, cancelAt), /cancelled/)
    const next = await review()
    assert.deepEqual(next.moves, scratch.moves)
    // Only whole stretches count.
    assert.equal(next.known, known)
    assert.ok(next.from >= known, 'What is known is not searched again.')
    assert.equal((await review()).searches, 0)
  }
  const { review } = await session(t, failing, 1)
  await assert.rejects(review(), /stopped unexpectedly/)
  const next = await review()
  assert.equal(next.known, 17)
  assert.deepEqual(next.moves, scratch.moves)
})

test('a search that ran out of time is not remembered', async (t) => {
  const [steady, slow] = await Promise.all([
    fixture({ remembers: true }),
    fixture({ remembers: true, stalls: 20 })
  ])
  t.after(() => Promise.all([steady.dispose(), slow.dispose()]))
  const scratch = await (await session(t, steady)).review()
  const { review } = await session(t, slow, 1)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const cutOff = review()
  while (!slow.stopped()) await new Promise((resolve) => setImmediate(resolve))
  t.mock.timers.tick(120_000)
  assert.notDeepEqual((await cutOff).moves, scratch.moves)
  t.mock.timers.reset()
  const next = await review()
  assert.equal(next.known, 28)
  assert.deepEqual(next.moves, scratch.moves)
})

test(
  'your own engine is remembered with one thread, as long as its file stays the same',
  { skip: process.platform === 'win32' },
  async (t) => {
    const f = await fixture({ remembers: true })
    t.after(() => f.dispose())
    const { manager, storage, review } = await session(t, f)
    const own = { id: 'own', name: 'Own', path: f.path, bundled: false, options: { Threads: 1 } }
    await storage.updateEngine(await manager.inspect(own))
    const short = importPgn('1. e4 d6 2. d4 *')
    const known = async (): Promise<number> => (await review(short, { engineId: 'own' })).known
    const all = 3
    // What Stockfish found is not what this one would.
    await review(short)
    assert.deepEqual([await known(), await known()], [0, all])
    await utimes(f.path, new Date(), new Date(2020, 1, 1))
    assert.deepEqual([await known(), await known()], [0, all])
    await storage.updateEngine({ ...storage.engine('own'), options: { Threads: 1, Hash: 32 } })
    assert.deepEqual([await known(), await known()], [0, all])
    await storage.updateEngine({ ...storage.engine('own'), options: { Threads: 2, Hash: 32 } })
    assert.deepEqual([await known(), await known()], [0, 0])
  }
)

test('the review memory forgets what was not used for longest, and gives exact copies', () => {
  const move = (nodeId: string, cp = 0): MoveReview => ({
    nodeId,
    classification: 'best',
    before: { depth: 1, multipv: 1, cp, mate: null, nodes: 1, nps: 1, pv: ['e2e4'] },
    after: { depth: 1, multipv: 1, cp, mate: null, nodes: 1, nps: 1, pv: [] },
    sacrificeLine: undefined,
    bestMove: 'e2e4',
    expectedPointsLoss: 0.1 + 0.2,
    accuracy: 100
  })
  const few = new ReviewMemory(3)
  for (const name of ['a', 'b', 'c']) few.keep(name, { move: move(name, -0) })
  const copy = few.recall('a')!
  // Not only equal: a score of -0 and a missing sacrifice are still that.
  assert.deepStrictEqual(copy, { move: move('a', -0) })
  copy.move.nodeId = 'changed'
  few.keep('d', { move: move('d') })
  assert.equal(few.recall('b'), undefined)
  assert.equal(few.recall('a')!.move.nodeId, 'a')
  assert.equal(few.size().moves, 3)

  const small = new ReviewMemory(1000, 10_000)
  for (let i = 0; i < 100; i++) {
    small.keep(`${i}`, { move: move(`${i}`) })
    small.keep('0', { move: move('0') })
    assert.ok(small.size().bytes <= 10_000)
  }
  assert.ok(small.recall('0') && small.recall('99') && !small.recall('1'))
  assert.ok(small.size().moves > 2)

  // The engine has seen other moves before this one when its stretch starts somewhere else.
  const memory = new ReviewMemory()
  const context = { game, nodes, engineId: 'x', depth: 6, ratings: { w: 1500, b: 1500 } }
  const known = (start: number): number =>
    new GameMemory(memory, ['x'], context, [{ start, end: 11 }]).known.size
  new GameMemory(memory, ['x'], context, []).keep(10, 10, { move: move('') })
  assert.deepEqual([known(10), known(9)], [1, 0])
  new GameMemory(memory, ['x'], context, []).keep(9, 9, { move: move('') })
  assert.equal(known(9), 0)
})
