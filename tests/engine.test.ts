import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAX_THREADS, engineLimit } from '../src/main/engine-limits'
import { EngineManager, defaultStockfishPath } from '../src/main/engines'
import { Storage } from '../src/main/storage'
import { UciEngine } from '../src/main/uci'
import { createGame, importPgn } from '../src/shared/game'
import { addMove } from '../src/shared/game'
import type { SearchRequest, SearchResult } from '../src/shared/types'

const enginePath = defaultStockfishPath()

test(
  'real Stockfish review identifies a missed equalizing rook capture for both colors',
  { timeout: 30000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plyhouse-missed-recovery-'))
    const storage = new Storage(directory)
    await storage.initialize()
    const manager = new EngineManager(storage, enginePath)
    try {
      for (const [index, position] of [
        { fen: 'r5k1/4pppp/8/3r4/4P3/8/5PPP/4R1K1 w - - 0 1', played: 'h3', best: 'e4d5' },
        { fen: '4r1k1/5ppp/8/4p3/3R4/8/4PPPP/R5K1 b - - 0 1', played: 'h6', best: 'e5d4' }
      ].entries()) {
        const report = await manager.review(
          {
            id: `missed-recovery-${index}`,
            game: addMove(createGame(position.fen), position.played),
            engineId: 'stockfish',
            depth: 14,
            rating: 1500
          },
          () => {}
        )
        const move = report.moves[0]
        assert.equal(move.bestMove, position.best)
        assert.ok(
          Math.abs(move.before.cp) < 100,
          'The material recovery is approximately equal, not winning.'
        )
        assert.equal(
          move.classification,
          'miss',
          JSON.stringify({
            before: move.before,
            after: move.after,
            verification: move.verification
          })
        )
      }
    } finally {
      manager.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  }
)

async function reviewFixture(
  search: string,
  stop = ''
): Promise<{
  manager: EngineManager
  storage: Storage
  directory: string
  dispose: () => Promise<void>
}> {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-review-protocol-'))
  const path = join(directory, 'stockfish-19.js')
  await writeFile(
    path,
    `
    let multiPV = 1, searches = 0, position = '';
    const fs = require('node:fs');
    require('node:readline').createInterface({input:process.stdin}).on('line', line => {
      fs.appendFileSync(${JSON.stringify(join(directory, 'commands.txt'))}, line + '\\n');
      if (line === 'uci') {
        console.log('id name Stockfish 19 protocol fixture');
        console.log('option name MultiPV type spin default 1 min 1 max 256');
        console.log('option name Hash type spin default 16 min 1 max 2048');
        console.log('option name Threads type spin default 1 min 1 max 1024');
        console.log('uciok');
      } else if (line === 'isready') console.log('readyok');
      else if (line.startsWith('setoption name MultiPV value ')) multiPV = Number(line.split(' ').at(-1));
      else if (line.startsWith('position ')) position = line;
      else if (line.startsWith('go ')) { searches++; ${search} }
      else if (line === 'stop') { ${stop} }
      else if (line === 'quit') process.exit(0);
    });
    `
  )
  const storage = new Storage(directory)
  await storage.initialize()
  const manager = new EngineManager(storage, path)
  return {
    manager,
    storage,
    directory,
    dispose: async () => {
      manager.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  }
}

test(
  'your own chess engine keeps running through a game at full strength',
  { skip: process.platform === 'win32' },
  async () => {
    const f = await reviewFixture(`
    console.log('info depth 1 score cp 1 nodes ' + process.pid + ' pv e2e4');
    console.log('bestmove e2e4');
  `)
    try {
      const path = join(f.directory, 'own-engine')
      const script = await readFile(join(f.directory, 'stockfish-19.js'), 'utf8')
      await writeFile(path, `#!${process.execPath}\n${script}`, { mode: 0o755 })
      await f.storage.updateEngine({ id: 'own', name: 'Own', bundled: false, path, options: {} })
      const { fen } = Object.values(createGame().nodes)[0]
      const clock = { w: { left: 60_000, increment: 0 }, b: { left: 5000, increment: 1000 } }
      const search = async (elo?: number): Promise<number | undefined> => {
        const request = { id: 'move', engineId: 'own', channel: 'play', fen, depth: 1, multiPV: 1 }
        const result = await f.manager.search({ ...request, clock, elo } as SearchRequest, () => {})
        return result.lines[0].nodes
      }
      const first = await search()
      assert.equal(await search(), first)
      // A weaker player must not know what a stronger search found.
      assert.notEqual(await search(1500), first)
      const commands = await readFile(join(f.directory, 'commands.txt'), 'utf8')
      // Nobody knows how it weakens itself, so it also gets its whole time at a level.
      assert.deepEqual(
        commands.match(/^go .*$/gm),
        Array(3).fill('go wtime 60000 btime 5000 winc 0 binc 1000')
      )
    } finally {
      await f.dispose()
    }
  }
)

test('bundled searches reuse only their channel, and only a weaker player loses its memory', async (t) => {
  const f = await reviewFixture(`
    console.log('info depth 1 score cp ' + searches + ' nodes ' + process.pid + ' pv e2e4');
    console.log('bestmove e2e4');
  `)
  try {
    const fen = Object.values(createGame().nodes)[0].fen
    const search = (channel: 'live' | 'play', elo?: number): Promise<SearchResult> =>
      f.manager.search(
        {
          id: channel,
          channel,
          elo,
          fen,
          history: { initialFen: fen, moves: [] },
          engineId: 'stockfish',
          depth: 1,
          multiPV: 1
        },
        () => {}
      )
    const live = await search('live')
    const play = await search('play')
    assert.notEqual(live.lines[0].nodes, play.lines[0].nodes)
    assert.equal((await search('live')).lines[0].cp, 2)
    assert.equal((await search('play')).lines[0].cp, 2)
    const newGames = async (): Promise<number | undefined> => {
      const commands = await readFile(join(f.directory, 'commands.txt'), 'utf8')
      assert.equal(commands.match(/^uci$/gm)?.length, 2)
      return commands.match(/^ucinewgame$/gm)?.length
    }
    assert.equal(await newGames(), 2)
    // A weaker player must not know what a stronger search found.
    await search('play', 1500)
    await search('play', 1500)
    assert.equal(await newGames(), 4)
    f.manager.restartInteractiveSearches()
    t.mock.timers.enable({ apis: ['setTimeout'] })
    assert.equal((await search('live')).lines[0].cp, 1)
    assert.equal((await search('play')).lines[0].cp, 1)
    t.mock.timers.tick(10_000)
    assert.equal((await search('live')).lines[0].cp, 2)
    t.mock.timers.tick(5_000)
    assert.equal((await search('live')).lines[0].cp, 3, 'Reuse renews the idle deadline.')
    assert.equal((await search('play')).lines[0].cp, 1, 'Idle workers are released.')
  } finally {
    t.mock.timers.reset()
    await f.dispose()
  }
})

test(
  'rapid navigation stops once, ignores late lines and skips superseded queued searches',
  { timeout: 10_000 },
  async () => {
    const f = await reviewFixture(
      `
      if (line === 'go infinite') console.log('info depth 1 score cp 1 pv e2e4');
      else {
        console.log('info depth 1 score cp 2 pv d2d4');
        console.log('bestmove d2d4');
      }
    `,
      `
      console.log('info depth 2 score cp 99 pv g1f3');
      console.log('bestmove e2e4');
    `
    )
    try {
      const fen = Object.values(createGame().nodes)[0].fen
      const seen: string[] = []
      let started!: () => void
      const ready = new Promise<void>((resolve) => {
        started = resolve
      })
      const search = (id: string, depth = 0): Promise<SearchResult> =>
        f.manager.search(
          { id, channel: 'live', fen, engineId: 'stockfish', depth, multiPV: 1 },
          (update) => {
            seen.push(`${update.id} ${update.line.cp}`)
            started()
          }
        )
      const skipped = assert.rejects(search('starting'), /cancel/i)
      const cancelled = assert.rejects(search('running'), /cancel/i)
      await ready
      const queued = assert.rejects(search('queued'), /cancel/i)
      const latest = await search('latest', 1)
      await Promise.all([skipped, cancelled, queued])
      assert.equal(latest.bestMove, 'd2d4')
      assert.deepEqual(seen, ['running 1', 'latest 2'])
      const commands = await readFile(join(f.directory, 'commands.txt'), 'utf8')
      assert.deepEqual(commands.match(/^(?:uci|stop|go .*)$/gm), [
        'uci',
        'go infinite',
        'stop',
        'go depth 1'
      ])
    } finally {
      await f.dispose()
    }
  }
)

test('the cores and memory you give the engine speed up live analysis and leave the review alone', async () => {
  const f = await reviewFixture(`
    console.log('info depth ' + line.match(/depth (\\d+)/)[1] + ' score cp 20 pv a2a3');
    console.log('bestmove a2a3');
  `)
  try {
    const game = importPgn('1. a3 *')
    const { fen } = game.nodes[game.rootId]
    const settings = async (): Promise<string[]> => {
      const path = join(f.directory, 'commands.txt')
      const commands = (await readFile(path, 'utf8')).split('\n')
      await writeFile(path, '')
      return commands.filter((line) => /^setoption name (Hash|Threads) /.test(line))
    }
    await f.storage.updateEngine({
      ...f.storage.engine('stockfish'),
      options: { Hash: 4096, Threads: 4096 }
    })
    await f.manager.search(
      {
        id: 'live',
        channel: 'live',
        fen,
        history: { initialFen: fen, moves: [] },
        engineId: 'stockfish',
        depth: 1,
        multiPV: 1
      },
      () => {}
    )
    assert.deepEqual(await settings(), [
      `setoption name Threads value ${MAX_THREADS}`,
      `setoption name Hash value ${engineLimit('Hash', true)}`
    ])
    await f.manager.review(
      { id: 'review', game, engineId: 'stockfish', depth: 6, rating: 1500 },
      () => {}
    )
    assert.deepEqual(await settings(), [
      'setoption name Threads value 1',
      'setoption name Hash value 32'
    ])
  } finally {
    await f.dispose()
  }
})

test('review searches only the played root from the same parent at the attained candidate depth', async () => {
  const f = await reviewFixture(`
    const requested = Number(line.match(/depth (\\d+)/)[1]);
    if (line.includes('searchmoves')) {
      console.log('info depth ' + requested + ' score cp 20 pv a2a3');
      console.log('bestmove a2a3');
    } else {
      ['e2e4', 'd2d4', 'g1f3'].forEach((root, index) => console.log('info depth ' + (requested - 1) + ' multipv ' + (index + 1) + ' score cp ' + (40 - index * 5) + ' pv ' + root));
      console.log('bestmove e2e4');
    }
  `)
  try {
    const report = await f.manager.review(
      {
        id: 'played-root',
        game: importPgn('1. a3 *'),
        engineId: 'stockfish',
        depth: 6,
        rating: 1500
      },
      () => {}
    )
    const move = report.moves[0]
    assert.equal(move.before.cp, 40, 'The unrestricted root score is retained.')
    assert.equal(move.after.cp, 20)
    assert.equal(move.before.depth, 8)
    assert.equal(move.after.depth, 8)
    assert.deepEqual(
      move.alternatives!.map((line) => line.cp),
      [40, 35, 30]
    )
    const commands = (await readFile(join(f.directory, 'commands.txt'), 'utf8')).split('\n')
    assert.deepEqual(
      commands.filter((line) => line.startsWith('go ')),
      ['go depth 6', 'go depth 5 searchmoves a2a3', 'go depth 9', 'go depth 8 searchmoves a2a3']
    )
    assert.equal(new Set(commands.filter((line) => line.startsWith('position '))).size, 1)
    assert.ok(commands.includes('setoption name MultiPV value 1'))
    assert.ok(!commands.includes('setoption name MultiPV value 4'))
  } finally {
    await f.dispose()
  }
})

test('a Good move near a loss boundary gets one verification and records the attained depths', async () => {
  const f = await reviewFixture(`
    const depth = Number(line.match(/depth (\\d+)/)[1]);
    console.log('info depth ' + depth + ' multipv 1 score cp ' + (depth < 11 ? 47 : 200) + ' pv e2e4');
    console.log('info depth ' + depth + ' multipv 2 score cp 0 pv e2e3');
    console.log('info depth ' + depth + ' multipv 3 score cp -10 pv e1d1');
    console.log('bestmove e2e4');
  `)
  try {
    const report = await f.manager.review(
      {
        id: 'boundary-verification',
        game: addMove(createGame('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1'), 'e3'),
        engineId: 'stockfish',
        depth: 8,
        rating: 1500
      },
      () => {}
    )
    assert.equal(report.moves[0].classification, 'mistake')
    assert.deepEqual(report.moves[0].verification, {
      initialDepth: 8,
      finalDepth: 11,
      reasons: ['classification-boundary'],
      unresolved: false,
      remainingReasons: []
    })
    const commands = await readFile(join(f.directory, 'commands.txt'), 'utf8')
    assert.deepEqual(
      commands.split('\n').filter((line) => line.startsWith('go ')),
      ['go depth 8', 'go depth 11']
    )
  } finally {
    await f.dispose()
  }
})

test('history-confirmed draw continuations do not get shallow-depth warnings or extra verification', async () => {
  const f = await reviewFixture(`
    const requested = Number(line.match(/depth (\\d+)/)[1]);
    const moves = position.includes(' moves ') ? position.split(' moves ')[1].split(' ') : [];
    const roots = [
      ['g1f3', 'b1c3', 'e2e4'],
      ['g8f6', 'b8c6', 'e7e5'],
      ['f3g1', 'b1c3', 'e2e4'],
      ['f6g8', 'b8c6', 'e7e5']
    ][moves.length % 4];
    if (moves.length >= 8) roots[0] = moves.length % 2 === 0 ? 'h2h3' : 'h7h6';
    const depth = moves.length >= 7 ? 1 : requested;
    const cp = moves.length >= 7 ? 80 : 0;
    roots.forEach((root, index) => console.log('info depth ' + depth + ' multipv ' + (index + 1) + ' score cp ' + cp + ' pv ' + root));
    console.log('bestmove ' + roots[0]);
  `)
  try {
    const report = await f.manager.review(
      {
        id: 'draw-tail',
        game: importPgn('1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8 5. Nf3 Nf6 6. Ng1 Ng8 *'),
        engineId: 'stockfish',
        depth: 4,
        rating: 1500
      },
      () => {}
    )
    const enteringDraw = report.moves[7]
    assert.equal(
      enteringDraw.before.cp,
      -80,
      'The parent is not yet drawn and its searched score is retained.'
    )
    assert.equal(enteringDraw.after.cp, 0)
    assert.ok(enteringDraw.verification?.reasons.includes('incomplete-search'))
    for (const move of report.moves.slice(8)) {
      assert.equal(move.before.cp, 0)
      assert.equal(move.after.cp, 0)
      assert.equal(move.expectedPointsLoss, 0)
      assert.deepEqual(move.verification, {
        initialDepth: 1,
        finalDepth: 1,
        reasons: [],
        unresolved: false,
        remainingReasons: []
      })
    }
    const commands = await readFile(join(f.directory, 'commands.txt'), 'utf8')
    assert.equal(commands.match(/go /g)?.length, 13, 'Only entering the draw gets an extra search.')
  } finally {
    await f.dispose()
  }
})

test('persistent root instability remains provisional after one verification without adding a third search', async () => {
  const f = await reviewFixture(`
    const depth = Number(line.match(/depth (\\d+)/)[1]);
    for (const d of [depth - 1, depth]) {
      const roots = d === depth ? ['e2e4', 'e2e3', 'e1d1'] : ['e2e3', 'e2e4', 'e1d1'];
      roots.forEach((root, index) => console.log('info depth ' + d + ' multipv ' + (index + 1) + ' score cp ' + (20 - index) + ' pv ' + root));
    }
    console.log('bestmove e2e4');
  `)
  try {
    for (const depth of [8, 30]) {
      const report = await f.manager.review(
        {
          id: 'unstable-verification-' + depth,
          game: addMove(createGame('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1'), 'e4'),
          engineId: 'stockfish',
          depth,
          rating: 1500
        },
        () => {}
      )
      const verification = report.moves[0].verification!
      assert.deepEqual(verification.reasons, ['root-instability'])
      assert.equal(verification.unresolved, true)
      assert.deepEqual(verification.remainingReasons, ['root-instability'])
      assert.equal(verification.finalDepth, Math.min(30, depth + 3))
    }
    const commands = await readFile(join(f.directory, 'commands.txt'), 'utf8')
    assert.deepEqual(
      commands.split('\n').filter((line) => line.startsWith('go ')),
      ['go depth 8', 'go depth 11', 'go depth 30']
    )
  } finally {
    await f.dispose()
  }
})

test('root volatility verifies an initially Excellent move before discovering that it allows mate', async () => {
  const f = await reviewFixture(`
    const depth = Number(line.match(/depth (\\d+)/)[1]);
    for (const d of [depth - 1, depth]) {
      console.log('info depth ' + d + ' multipv 1 score cp ' + (d === depth ? 20 : 150) + ' pv e2e4');
      console.log('info depth ' + d + ' multipv 2 score ' + (depth < 11 ? 'cp 19' : 'mate -3') + ' pv e2e3');
      console.log('info depth ' + d + ' multipv 3 score cp -10 pv e1d1');
    }
    console.log('bestmove e2e4');
  `)
  try {
    const report = await f.manager.review(
      {
        id: 'hidden-mate',
        game: addMove(createGame('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1'), 'e3'),
        engineId: 'stockfish',
        depth: 8,
        rating: 1500
      },
      () => {}
    )
    assert.equal(report.moves[0].classification, 'blunder')
    assert.deepEqual(report.moves[0].verification?.reasons, ['root-instability'])
    assert.equal(report.moves[0].verification?.finalDepth, 11)
    assert.equal(report.moves[0].after.mate, -3)
    const commands = await readFile(join(f.directory, 'commands.txt'), 'utf8')
    assert.deepEqual(
      commands.split('\n').filter((line) => line.startsWith('go ')),
      ['go depth 8', 'go depth 11']
    )
  } finally {
    await f.dispose()
  }
})

test('review rejects a forced result whose root is not the legal played move', async () => {
  const f = await reviewFixture(`
    ['e2e4', 'd2d4', 'g1f3'].forEach((root, index) => console.log('info depth 6 multipv ' + (index + 1) + ' score cp 30 pv ' + root));
    console.log('bestmove e2e4');
  `)
  try {
    await assert.rejects(
      f.manager.review(
        {
          id: 'invalid-played-root',
          game: importPgn('1. a3 *'),
          engineId: 'stockfish',
          depth: 6,
          rating: 1500
        },
        () => {}
      ),
      /could not evaluate the played move/
    )
  } finally {
    await f.dispose()
  }
})

test('a played move already in the candidates does not start a restricted search', async () => {
  const f = await reviewFixture(`
    ['e2e4', 'd2d4', 'g1f3'].forEach((root, index) => console.log('info depth 6 multipv ' + (index + 1) + ' score cp ' + (40 - index * 10) + ' pv ' + root));
    console.log('bestmove e2e4');
  `)
  try {
    const report = await f.manager.review(
      {
        id: 'ranked-played-root',
        game: importPgn('1. Nf3 *'),
        engineId: 'stockfish',
        depth: 6,
        rating: 1500
      },
      () => {}
    )
    assert.equal(report.moves[0].after.cp, 20)
    const commands = await readFile(join(f.directory, 'commands.txt'), 'utf8')
    assert.doesNotMatch(commands, /searchmoves/)
    assert.equal(commands.match(/go /g)?.length, 1)
  } finally {
    await f.dispose()
  }
})

test('restarting interactive searches for new engine settings leaves a running review alone', async () => {
  const f = await reviewFixture(`
    setTimeout(() => {
      ['e2e4', 'd2d4', 'g1f3'].forEach((root, index) => console.log('info depth 6 multipv ' + (index + 1) + ' score cp ' + (40 - index * 10) + ' pv ' + root));
      console.log('bestmove e2e4');
    }, 200);
  `)
  try {
    const review = f.manager.review(
      {
        id: 'review-during-settings-change',
        game: importPgn('1. Nf3 *'),
        engineId: 'stockfish',
        depth: 6,
        rating: 1500
      },
      () => {}
    )
    await new Promise((resolve) => setTimeout(resolve, 50))
    f.manager.restartInteractiveSearches()
    const report = await review
    assert.equal(report.moves.length, 1)
  } finally {
    await f.dispose()
  }
})

test('changing a setting does not start the engine again, unless its file is another one', async () => {
  const f = await reviewFixture('')
  try {
    const starts = async (): Promise<number | undefined> =>
      (await readFile(join(f.directory, 'commands.txt'), 'utf8')).match(/^uci$/gm)?.length
    const first = await f.manager.describe(f.storage.engine('stockfish'))
    const options = { Hash: 64 }
    const again = await f.manager.describe({ ...f.storage.engine('stockfish'), options })
    assert.deepEqual(again, { ...first, options })
    assert.equal(await starts(), 1)
    await f.manager.inspect(f.storage.engine('stockfish'))
    assert.equal(await starts(), 2, 'Opening the settings still asks the engine itself.')

    // Someone's own engine can be replaced by a newer version.
    const path = join(f.directory, 'own-engine')
    const script = (name: string): string =>
      `#!${process.execPath}\nrequire('node:readline').createInterface({input:process.stdin}).on('line', line => {
        if (line === 'uci') console.log('id name ${name}\\nuciok');
        else if (line === 'isready') console.log('readyok');
        else if (line === 'quit') process.exit(0);
      })`
    await writeFile(path, script('Own 1'), { mode: 0o755 })
    const own = { id: 'own', name: 'own', bundled: false, path, options: {} }
    if (process.platform === 'win32') return
    assert.equal((await f.manager.describe(own)).name, 'Own 1')
    await writeFile(path, script('Own 20'))
    assert.equal((await f.manager.describe(own)).name, 'Own 20')
  } finally {
    await f.dispose()
  }
})

test('a review can be cancelled while its engines still start', async () => {
  const f = await reviewFixture('')
  const manager = new EngineManager(
    f.storage,
    join(f.directory, 'stockfish-19.js'),
    undefined,
    undefined,
    () => 3
  )
  try {
    const review = manager.review(
      {
        id: 'review',
        game: importPgn('1. a4 h5 2. a5 h4 3. a6 h3 4. axb7 hxg2 5. bxa8=Q gxh1=Q *'),
        engineId: 'stockfish',
        depth: 1,
        rating: 1500
      },
      () => {}
    )
    manager.cancelReview('review')
    await assert.rejects(review, /cancelled/i)
  } finally {
    manager.dispose()
    await f.dispose()
  }
})

test('a forced played score overtaking the root gets one unrestricted verification', async () => {
  const f = await reviewFixture(`
    const depth = Number(line.match(/depth (\\d+)/)[1]);
    if (line.includes('searchmoves')) {
      console.log('info depth ' + depth + ' score cp 100 pv a2a3');
      console.log('bestmove a2a3');
    } else {
      const roots = depth >= 17 ? ['a2a3', 'e2e4', 'd2d4'] : ['e2e4', 'd2d4', 'g1f3'];
      roots.forEach((root, index) => console.log('info depth ' + depth + ' multipv ' + (index + 1) + ' score cp ' + (depth >= 17 ? [100, 20, 10][index] : [20, 10, 0][index]) + ' pv ' + root));
      console.log('bestmove ' + roots[0]);
    }
  `)
  try {
    const report = await f.manager.review(
      {
        id: 'forced-disagreement',
        game: importPgn('1. a3 *'),
        engineId: 'stockfish',
        depth: 14,
        rating: 1500
      },
      () => {}
    )
    const move = report.moves[0]
    assert.equal(move.before.depth, 17)
    assert.equal(move.bestMove, 'a2a3')
    assert.equal(move.expectedPointsLoss, 0)
    assert.ok(move.verification?.reasons.includes('score-disagreement'))
    assert.equal(move.verification?.unresolved, false)
    const commands = await readFile(join(f.directory, 'commands.txt'), 'utf8')
    assert.deepEqual(
      commands.split('\n').filter((line) => line.startsWith('go ')),
      ['go depth 14', 'go depth 14 searchmoves a2a3', 'go depth 17']
    )
  } finally {
    await f.dispose()
  }
})

test('persistent forced-score disagreement remains provisional without a third unrestricted pass', async () => {
  const f = await reviewFixture(`
    const depth = Number(line.match(/depth (\\d+)/)[1]);
    if (line.includes('searchmoves')) {
      console.log('info depth ' + depth + ' score cp 100 pv a2a3');
      console.log('bestmove a2a3');
    } else {
      ['e2e4', 'd2d4', 'g1f3'].forEach((root, index) => console.log('info depth ' + depth + ' multipv ' + (index + 1) + ' score cp ' + (20 - index * 10) + ' pv ' + root));
      console.log('bestmove e2e4');
    }
  `)
  try {
    const report = await f.manager.review(
      {
        id: 'bounded-forced-disagreement',
        game: importPgn('1. a3 *'),
        engineId: 'stockfish',
        depth: 14,
        rating: 1500
      },
      () => {}
    )
    const verification = report.moves[0].verification!
    assert.equal(verification.finalDepth, 17)
    assert.equal(verification.unresolved, true)
    assert.deepEqual(verification.remainingReasons, ['score-disagreement'])
    const commands = await readFile(join(f.directory, 'commands.txt'), 'utf8')
    assert.deepEqual(
      commands.split('\n').filter((line) => line.startsWith('go ')),
      ['go depth 14', 'go depth 14 searchmoves a2a3', 'go depth 17', 'go depth 17 searchmoves a2a3']
    )
  } finally {
    await f.dispose()
  }
})

test('advancing a winning mate line keeps its distance and white-relative cp consistent', async () => {
  for (const side of ['w', 'b']) {
    const root = side === 'w' ? 'e2e4' : 'e7e5'
    const f = await reviewFixture(`
      const depth = Number(line.match(/depth (\\d+)/)[1]);
      console.log('info depth ' + depth + ' score mate 2 wdl 1000 0 0 pv ${root}');
      console.log('bestmove ${root}');
    `)
    try {
      const fen = `rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR ${side} KQkq - 0 1`
      const game = addMove(createGame(fen), side === 'w' ? 'e4' : 'e5')
      const report = await f.manager.review(
        { id: 'mate-review', game, engineId: 'stockfish', depth: 6, rating: 1500 },
        () => {}
      )
      const sign = side === 'w' ? 1 : -1
      assert.equal(report.moves[0].before.mate, 2 * sign)
      assert.equal(report.moves[0].before.cp, 99998 * sign)
      assert.equal(report.moves[0].after.mate, sign)
      assert.equal(report.moves[0].after.cp, 99999 * sign)
      assert.deepEqual(report.moves[0].after.pv, [])
    } finally {
      await f.dispose()
    }
  }
})

test('a declined piece offer searches legal acceptance replies without replacing the played evaluation', async () => {
  const f = await reviewFixture(`
    const depth = Number(line.match(/depth (\\d+)/)[1]);
    if (line.includes('searchmoves')) {
      console.log('info depth ' + depth + ' score cp -50 pv g8h7 f3g5 h7g8 d1h5');
      console.log('bestmove g8h7');
    } else {
      console.log('info depth ' + depth + ' score cp 0 pv d3h7 g8h8');
      console.log('bestmove d3h7');
    }
  `)
  try {
    const fen = 'r1bq1rk1/pppnbppp/4p3/3pP3/3P4/2NB1N2/PPP2PPP/R1BQ1RK1 w - - 0 1'
    const game = addMove(createGame(fen), 'Bxh7+')
    const report = await f.manager.review(
      { id: 'accepted-sacrifice', game, engineId: 'stockfish', depth: 6, rating: 1500 },
      () => {}
    )
    const move = report.moves[0]
    assert.equal(move.classification, 'brilliant')
    assert.equal(move.after.cp, 0)
    assert.deepEqual(move.after.pv, ['g8h8'])
    assert.equal(
      move.sacrificeLine?.cp,
      50,
      'The acceptance score is normalized from the reply side to white.'
    )
    assert.deepEqual(move.sacrificeLine?.pv, ['g8h7', 'f3g5', 'h7g8', 'd1h5'])
    const commands = await readFile(join(f.directory, 'commands.txt'), 'utf8')
    assert.match(commands, /go depth 5 searchmoves g8h7/)
    assert.match(commands, /go depth 8 searchmoves g8h7/)
    assert.match(commands, /position fen .* moves d3h7/)
    assert.doesNotMatch(commands, /searchmoves g8h8/)
  } finally {
    await f.dispose()
  }
})

test('accepting a knight fork that wins the queen is searched but is not Brilliant', async () => {
  const f = await reviewFixture(`
    const depth = Number(line.match(/depth (\\d+)/)[1]);
    if (line.includes('searchmoves')) {
      console.log('info depth ' + depth + ' score cp -500 pv f6d5 d2a5 b7b6 a5d2');
      console.log('bestmove f6d5');
    } else {
      console.log('info depth ' + depth + ' score cp 0 pv c3d5 a5c5');
      console.log('bestmove c3d5');
    }
  `)
  try {
    const fen = 'r1b2rk1/pp2bppp/2p2n2/q3n3/8/P1N3P1/1PPBNPBP/R2Q1RK1 w - - 1 12'
    const game = addMove(createGame(fen), 'Nd5')
    const report = await f.manager.review(
      { id: 'fork-acceptance', game, engineId: 'stockfish', depth: 6, rating: 1500 },
      () => {}
    )
    assert.notEqual(report.moves[0].classification, 'brilliant')
    assert.deepEqual(report.moves[0].sacrificeLine?.pv, ['f6d5', 'd2a5', 'b7b6', 'a5d2'])
    const commands = await readFile(join(f.directory, 'commands.txt'), 'utf8')
    const accepting = commands
      .split('\n')
      .find((line) => line.startsWith('go depth 5 searchmoves '))!
    assert.deepEqual(
      new Set(accepting.split('searchmoves ')[1].split(' ')),
      new Set(['c6d5', 'f6d5', 'a5d5'])
    )
  } finally {
    await f.dispose()
  }
})

test('a repeated effective review depth reuses the same acceptance search', async () => {
  const f = await reviewFixture(`
    if (line.includes('searchmoves')) {
      console.log('info depth 5 score cp -50 pv g8h7 f3g5 h7g8 d1h5');
      console.log('bestmove g8h7');
    } else {
      console.log('info depth 6 score cp 0 pv d3h7 g8h8');
      console.log('bestmove d3h7');
    }
  `)
  try {
    const fen = 'r1bq1rk1/pppnbppp/4p3/3pP3/3P4/2NB1N2/PPP2PPP/R1BQ1RK1 w - - 0 1'
    const game = addMove(createGame(fen), 'Bxh7+')
    const report = await f.manager.review(
      { id: 'cached-acceptance', game, engineId: 'stockfish', depth: 6, rating: 1500 },
      () => {}
    )
    assert.equal(report.moves[0].classification, 'brilliant')
    const commands = await readFile(join(f.directory, 'commands.txt'), 'utf8')
    assert.equal(commands.match(/go depth 5 searchmoves /g)?.length, 1)
    assert.match(commands, /go depth 9\n/)
  } finally {
    await f.dispose()
  }
})

test('a losing piece offer does not spend an extra search on acceptance evidence', async () => {
  const f = await reviewFixture(`
    const depth = Number(line.match(/depth (\\d+)/)[1]);
    console.log('info depth ' + depth + ' multipv 1 score cp 100 pv d3e2');
    console.log('info depth ' + depth + ' multipv 2 score cp 90 pv d1e2');
    console.log('info depth ' + depth + ' multipv 3 score cp -700 pv d3h7 g8h8');
    console.log('bestmove d3e2');
  `)
  try {
    const fen = 'r1bq1rk1/pppnbppp/4p3/3pP3/3P4/2NB1N2/PPP2PPP/R1BQ1RK1 w - - 0 1'
    const game = addMove(createGame(fen), 'Bxh7+')
    const report = await f.manager.review(
      { id: 'losing-offer', game, engineId: 'stockfish', depth: 6, rating: 1500 },
      () => {}
    )
    assert.notEqual(report.moves[0].classification, 'brilliant')
    assert.equal(report.moves[0].sacrificeLine, undefined)
    const commands = await readFile(join(f.directory, 'commands.txt'), 'utf8')
    assert.doesNotMatch(commands, /searchmoves/)
  } finally {
    await f.dispose()
  }
})

test('native strength clears a previous Elo limit and restores the advertised maximum skill', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-native-strength-'))
  const path = join(directory, 'engine.js')
  await writeFile(
    path,
    `
    const readline = require('node:readline');
    const options = {};
    readline.createInterface({input: process.stdin}).on('line', line => {
      if (line === 'uci') {
        console.log('id name Protocol test engine');
        console.log('option name UCI_LimitStrength type check default false');
        console.log('option name UCI_Elo type spin default 3000 min 1320 max 3500');
        console.log('option name Skill Level type spin default 42 min 0 max 42');
        console.log('uciok');
      } else if (line === 'isready') console.log('readyok');
      else if (line.startsWith('setoption name ')) {
        const parts = line.slice(15).split(' value ');
        options[parts[0]] = parts[1];
      } else if (line.startsWith('go ')) {
        const cp = options.UCI_LimitStrength === 'true' ? options.UCI_Elo : 0;
        console.log('info depth 1 score cp ' + cp + ' nodes ' + options['Skill Level'] + ' pv e2e4');
        console.log('bestmove e2e4');
      } else if (line === 'quit') process.exit(0);
    });
  `
  )
  const profile = {
    id: 'protocol',
    name: 'Protocol test engine',
    bundled: true,
    options: { UCI_LimitStrength: true, UCI_Elo: 900, 'Skill Level': 1 }
  }
  const engine = new UciEngine(profile, path)
  try {
    const request: SearchRequest = {
      id: 'limited',
      engineId: profile.id,
      channel: 'play',
      fen: Object.values(createGame().nodes)[0].fen,
      depth: 1,
      multiPV: 1
    }
    const limited = await engine.search({ ...request, elo: 1800 }, profile, () => {})
    assert.equal(limited.lines[0].cp, 1800)
    assert.equal(limited.lines[0].nodes, 14)
    const native = await engine.search({ ...request, id: 'native' }, profile, () => {})
    assert.equal(native.lines[0].cp, 0, 'Native mode disables the Elo limiter.')
    assert.equal(
      native.lines[0].nodes,
      42,
      'Use the engine maximum, including non-Stockfish ranges.'
    )
  } finally {
    engine.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})
test(
  'real Stockfish handshake, streamed MultiPV, superseded searches and game review',
  { timeout: 90000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plyhouse-engine-'))
    const storage = new Storage(directory)
    await storage.initialize()
    const manager = new EngineManager(storage, enginePath)
    try {
      const profile = await manager.inspect(storage.engine('stockfish'))
      assert.match(profile.name, /Stockfish/)
      assert.ok(profile.availableOptions?.find((option) => option.name === 'MultiPV'))
      const request: SearchRequest = {
        id: 'first',
        engineId: 'stockfish',
        channel: 'live',
        fen: Object.values(createGame().nodes)[0].fen,
        depth: 7,
        multiPV: 3
      }
      const updates: number[] = []
      const result = await manager.search(request, (update) => updates.push(update.line.depth))
      assert.equal(result.lines.length, 3)
      assert.ok(result.lines.every((line) => line.depth >= 7))
      assert.match(result.bestMove, /^[a-h][1-8][a-h][1-8]/)
      assert.ok(updates.length > 0)
      const old = manager
        .search({ ...request, id: 'cancel-me', depth: 30 }, () => {})
        .then(
          () => 'unexpected',
          (error) => error.message
        )
      const latest = await manager.search({ ...request, id: 'latest', depth: 4 }, () => {})
      assert.equal(latest.id, 'latest')
      assert.match(await old, /cancel/i)
      const progress: number[] = []
      await storage.updateEngine({
        id: 'custom-review-choice',
        name: 'Must not run',
        bundled: false,
        path: join(directory, 'not-an-engine'),
        options: {}
      })
      const review = await manager.review(
        {
          id: 'review-test',
          game: importPgn('1. f3 e5 2. g4 Qh4# 0-1'),
          engineId: 'custom-review-choice',
          depth: 10,
          rating: 1500
        },
        (value) => progress.push(value.completed)
      )
      assert.equal(review.moves.length, 4)
      assert.equal(review.engineId, 'stockfish')
      assert.match(review.engineName, /^Stockfish 19\b/)
      assert.equal(review.version, 8)
      assert.equal(progress.at(-1), 4)
      assert.ok(review.blackAccuracy! > review.whiteAccuracy!)
      assert.ok(review.moves.some((move) => move.classification === 'blunder'))
      assert.notEqual(
        review.moves[0].classification,
        'miss',
        'An ordinary opening error is not a missed tactical win.'
      )
      assert.ok(review.moves.at(-1)!.after.cp < -99000)
      assert.deepEqual(review.moves.at(-1)!.after.wdl, [0, 0, 1000])
      const repetition = await manager.review(
        {
          id: 'repetition-review',
          game: importPgn('1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8 1/2-1/2'),
          engineId: 'stockfish',
          depth: 4,
          rating: 1500
        },
        () => {}
      )
      assert.equal(repetition.moves.at(-1)!.after.cp, 0)
      assert.equal(repetition.moves.at(-1)!.after.mate, null)
      assert.deepEqual(repetition.moves.at(-1)!.after.wdl, [0, 1000, 0])
    } finally {
      manager.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  }
)
test('atomic study/settings storage restores independently from damaged settings', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-storage-'))
  try {
    const storage = new Storage(directory)
    await storage.initialize()
    const game = importPgn('1. e4 e5 (1... c5) *')
    await storage.saveGame(game)
    await storage.updateEngine({ ...storage.engine('stockfish'), options: { Hash: 64 } })
    const restored = new Storage(directory)
    await restored.initialize()
    const data = await restored.bootstrap()
    assert.equal(data.current!.id, game.id)
    assert.equal(data.games.length, 1)
    assert.equal(data.engines[0].options.Hash, 64)
    assert.equal(Object.keys((await restored.loadGame(game.id)).nodes).length, 4)
    await assert.rejects(() => restored.loadGame('../state'))
    await writeFile(join(directory, 'state.json'), 'broken')
    const recovered = new Storage(directory)
    await recovered.initialize()
    assert.equal((await recovered.bootstrap()).games.length, 1)
    await recovered.deleteGame(game.id)
    assert.equal((await recovered.bootstrap()).games.length, 0)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
test('an unload checkpoint restores a newer unsaved move on reopen', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-checkpoint-'))
  try {
    const storage = new Storage(directory)
    await storage.initialize()
    const initial = createGame()
    await storage.saveGame(initial)
    const latest = addMove(initial, 'd4')
    storage.checkpoint(latest)
    const reopened = new Storage(directory)
    await reopened.initialize()
    const [data, concurrent] = await Promise.all([reopened.bootstrap(), reopened.bootstrap()])
    assert.equal(data.current!.nodes[data.current!.currentId].san, 'd4')
    assert.equal(concurrent.current!.nodes[concurrent.current!.currentId].san, 'd4')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
