import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Chess } from 'chess.js'
import { UciEngine, clockLimit, levelDepth, noticedMoves } from '../src/main/uci'
import { validateSearch } from '../src/shared/validation'
import type { SearchRequest } from '../src/shared/types'

async function fixture(search: string): Promise<{
  engine: UciEngine
  profile: { id: string; name: string; bundled: boolean; options: { Hash: number } }
  directory: string
  dispose: () => Promise<void>
}> {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-uci-'))
  const path = join(directory, 'engine.js')
  await writeFile(
    path,
    `
    let resets = 0, hashes = 0, position = '';
    require('node:readline').createInterface({input:process.stdin}).on('line', line => {
      if (line === 'uci') {
        console.log('id name Protocol fixture');
        console.log('option name MultiPV type spin default 1 min 1 max 5');
        console.log('option name Hash type spin default 16 min 1 max 128');
        console.log('uciok');
      } else if (line === 'isready') console.log('readyok');
      else if (line === 'ucinewgame') resets++;
      else if (line.startsWith('setoption name Hash ')) hashes++;
      else if (line.startsWith('position ')) position = line;
      else if (line.startsWith('go ')) { ${search} }
      else if (line === 'quit') process.exit(0);
    });
  `
  )
  const profile = { id: 'fixture', name: 'Protocol fixture', bundled: true, options: { Hash: 32 } }
  const engine = new UciEngine(profile, path)
  return {
    engine,
    profile,
    directory,
    dispose: async () => {
      engine.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  }
}

const request: SearchRequest = {
  id: 'test',
  engineId: 'fixture',
  channel: 'live',
  fen: new Chess().fen(),
  depth: 5,
  multiPV: 3
}

test('incomplete MultiPV iterations never combine candidate scores from different depths', async () => {
  const f = await fixture(`
    console.log('info depth 4 multipv 1 score cp 30 pv e2e4');
    console.log('info depth 4 multipv 2 score cp 20 pv d2d4');
    console.log('info depth 4 multipv 3 score cp 10 pv g1f3');
    console.log('info depth 5 multipv 1 score cp 50 pv d2d4');
    console.log('info depth 5 multipv 2 score cp 40 lowerbound pv e2e4');
    console.log('bestmove d2d4');
  `)
  try {
    const result = await f.engine.search(request, f.profile, () => {})
    assert.deepEqual(
      result.lines.map((line) => [line.depth, line.cp]),
      [
        [4, 30],
        [4, 20],
        [4, 10]
      ]
    )
    assert.equal(result.bestMove, 'd2d4')
    assert.deepEqual(
      result.recentRoots?.map((line) => [line.depth, line.pv[0]]),
      [[4, 'e2e4']]
    )
    assert.deepEqual(
      result.recentIterations?.map((iteration) => iteration.depth),
      [4]
    )
  } finally {
    await f.dispose()
  }
})

test('recent root metadata retains only the three latest complete same-depth candidate sets', async () => {
  const f = await fixture(`
    for (let depth = 1; depth <= 5; depth++) {
      console.log('info depth ' + depth + ' multipv 1 score cp 30 pv e2e4');
      console.log('info depth ' + depth + ' multipv 2 score cp 20 pv d2d4');
      console.log('info depth ' + depth + ' multipv 3 score cp 10 pv g1f3');
    }
    console.log('info depth 6 multipv 1 score cp 80 pv d2d4');
    console.log('bestmove d2d4');
  `)
  try {
    const result = await f.engine.search(request, f.profile, () => {})
    assert.deepEqual(
      result.recentRoots?.map((line) => line.depth),
      [3, 4, 5]
    )
    assert.deepEqual(
      result.recentIterations?.map((iteration) => iteration.depth),
      [3, 4, 5]
    )
    for (const iteration of result.recentIterations!) {
      assert.equal(iteration.lines.length, 3)
      assert.ok(iteration.lines.every((line) => line.depth === iteration.depth))
      assert.equal(new Set(iteration.lines.map((line) => line.pv[0])).size, 3)
    }
    assert.equal(
      result.lines[0].depth,
      5,
      'The unfinished final iteration is not used for grading.'
    )
  } finally {
    await f.dispose()
  }
})

test('explicit node mode does not stop at the metadata depth and records unfinished-iteration work', async () => {
  const f = await fixture(`
    console.log('info depth 7 score cp 20 nodes 1200 nps ' + (line === 'go nodes 1234' ? 1 : 0) + ' pv e2e4');
    console.log('info depth 8 score cp 40 lowerbound nodes 1250 pv e2e4');
    console.log('bestmove e2e4');
  `)
  try {
    const result = await f.engine.search(
      validateSearch({ ...request, depth: 1, multiPV: 1, nodes: 1234 }),
      f.profile,
      () => {}
    )
    assert.equal(result.lines[0].depth, 7)
    assert.equal(result.lines[0].nps, 1, 'Node mode sends no simultaneous depth limit.')
    assert.equal(result.lines[0].nodes, 1200)
    assert.equal(
      result.searchedNodes,
      1250,
      'Discarded score bounds still count towards consumed work.'
    )
    assert.ok(result.elapsedMs! >= 0)
  } finally {
    await f.dispose()
  }
})

test('node limits are finite positive bounded integers and cannot be mixed with move time', () => {
  for (const nodes of [-1, 0, 1.5, NaN, Infinity, 1000000001])
    assert.throws(() => validateSearch({ ...request, nodes }), /Search nodes must be an integer/)
  assert.equal(validateSearch({ ...request, nodes: 1000 }).nodes, 1000)
  assert.throws(
    () => validateSearch({ ...request, nodes: 1000, moveTime: 500 }),
    /either a node limit, a move time or a clock/
  )
})

test('an engine may think for up to ten minutes about a move', () => {
  for (const moveTime of [49, 600_001, NaN])
    assert.throws(() => validateSearch({ ...request, moveTime }), /Move time must be between/)
  assert.equal(validateSearch({ ...request, moveTime: 600_000 }).moveTime, 600_000)
})

test('a chess engine is told both clocks and plans its own time', () => {
  const clock = { w: { left: 60_000, increment: 0 }, b: { left: 178_250.4, increment: 2000 } }
  assert.equal(clockLimit(clock), 'wtime 60000 btime 178250 winc 0 binc 2000')
  assert.deepEqual(validateSearch({ ...request, clock }).clock, clock)
  assert.throws(
    () => validateSearch({ ...request, clock, moveTime: 500 }),
    /a move time or a clock/
  )
  for (const w of [
    undefined,
    { left: 0, increment: 0 },
    { left: NaN, increment: 0 },
    { left: 1000, increment: 60_001 }
  ])
    assert.throws(
      () => validateSearch({ ...request, clock: { ...clock, w } as SearchRequest['clock'] }),
      /Invalid clock/
    )
})

test('at a level, the bundled Stockfish stops at the depth where it picks its move', async () => {
  // Every level from its lowest Elo on that a game or an engine match offers.
  assert.deepEqual([1500, 1800, 2000, 2200, 2600, 3000].map(levelDepth), [2, 4, 5, 6, 8, 14])
  // The ends of its scale, and what the engine makes of a level above its highest.
  assert.deepEqual([1320, 3190, 3500].map(levelDepth), [1, 19, 19])
  const f = await fixture(`
    const told = (name) => Number(line.split(name + ' ')[1]?.split(' ')[0] ?? 0);
    console.log('info depth 1 score cp ' + (told('movetime') || told('wtime')) + ' nodes ' + told('depth') + ' pv e2e4');
    console.log('bestmove e2e4');
  `)
  try {
    const clock = { w: { left: 60_000, increment: 0 }, b: { left: 60_000, increment: 0 } }
    const told = async (limits: Partial<SearchRequest>): Promise<number[]> => {
      const played = { ...request, channel: 'play' as const, multiPV: 1, ...limits }
      const { cp, nodes } = (await f.engine.search(played, f.profile, () => {})).lines[0]
      return [cp, nodes]
    }
    // The time still ends a search that is slower than expected.
    assert.deepEqual(await told({ moveTime: 800, elo: 1500 }), [800, 2])
    assert.deepEqual(await told({ clock, elo: 2200 }), [60_000, 6])
    assert.deepEqual(await told({ moveTime: 800 }), [800, 0], 'Full strength uses all its time.')
    assert.deepEqual(await told({ clock }), [60_000, 0])
  } finally {
    await f.dispose()
  }
})

/** The same draws in every run. */
function draws(seed = 1): () => number {
  return () => (seed = (seed * 48271) % 2147483647) / 2147483647
}

test('the higher the level, the more captures and quiet moves it notices', () => {
  const position = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1'
  const moves = new Chess(position).moves({ verbose: true })
  const share = (elo: number, captures: boolean): number => {
    const kind = moves.filter((move) => !!move.captured === captures)
    const random = draws()
    const turns = Array.from({ length: 1000 }, () => noticedMoves(kind, elo, random).length)
    return turns.reduce((sum, count) => sum + count) / turns.length / kind.length
  }
  const captures = [600, 800, 1000, 1200].map((elo) => share(elo, true))
  const quiet = [600, 800, 1000, 1200].map((elo) => share(elo, false))
  for (const shares of [captures, quiet])
    assert.deepEqual(
      shares,
      shares.toSorted((a, b) => a - b)
    )
  const near = (shares: number[], expected: number[]): void =>
    shares.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 0.02, shares.join()))
  near(captures, [0.7, 0.8, 0.9, 1])
  near(quiet, [0.06, 0.13, 0.19, 0.25])
})

test('a level always has a move, and never overlooks a promotion', () => {
  const never = (): number => 0.999999
  const start = new Chess().moves({ verbose: true })
  assert.deepEqual(noticedMoves(start, 600, never), [start.at(-1)!.from + start.at(-1)!.to])
  assert.deepEqual(noticedMoves([], 600, never), [])
  const promotes = new Chess('8/P6k/8/8/8/8/8/K7 w - - 0 1').moves({ verbose: true })
  assert.deepEqual(noticedMoves(promotes, 600, never), ['a7a8n', 'a7a8b', 'a7a8r', 'a7a8q'])
})

const LIMITS = 'option name UCI_LimitStrength type check default false'
const SKILL = 'option name Skill Level type spin default 20 min 0 max 20'
const elos = (min: number): string =>
  `option name UCI_Elo type spin default ${min} min ${min} max 3190`
const FULL = { limited: 'false', skill: '20' }

for (const [name, bundled, options, expected] of [
  [
    'the bundled Stockfish',
    true,
    [LIMITS, SKILL, elos(1320)],
    {
      600: { ...FULL, go: 'go movetime 800 depth 1 searchmoves' },
      800: { ...FULL, go: 'go movetime 800 depth 1 searchmoves' },
      1000: { ...FULL, go: 'go movetime 800 depth 1 searchmoves' },
      1200: { ...FULL, go: 'go movetime 800 depth 1 searchmoves' },
      1500: { limited: 'true', elo: '1500', go: 'go movetime 800 depth 2' },
      1800: { limited: 'true', elo: '1800', go: 'go movetime 800 depth 4' },
      2000: { limited: 'true', elo: '2000', go: 'go movetime 800 depth 5' },
      2200: { limited: 'true', elo: '2200', go: 'go movetime 800 depth 6' },
      2600: { limited: 'true', elo: '2600', go: 'go movetime 800 depth 8' },
      3000: { limited: 'true', elo: '3000', go: 'go movetime 800 depth 14' },
      full: { ...FULL, go: 'go movetime 800' }
    }
  ],
  [
    'an own engine like Stockfish',
    false,
    [LIMITS, SKILL, elos(1320)],
    {
      600: { ...FULL, go: 'go movetime 800 depth 1 searchmoves' },
      1200: { ...FULL, go: 'go movetime 800 depth 1 searchmoves' },
      1500: { limited: 'true', elo: '1500', go: 'go movetime 800' },
      full: { ...FULL, go: 'go movetime 800' }
    }
  ],
  [
    // Without a skill level, the levels below its lowest Elo used to play at full strength.
    'an own engine with nothing but an Elo',
    false,
    [LIMITS, elos(1000)],
    {
      800: { limited: 'false', go: 'go movetime 800 depth 1 searchmoves' },
      1000: { limited: 'true', elo: '1000', go: 'go movetime 800' },
      1200: { limited: 'true', elo: '1200', go: 'go movetime 800' },
      full: { limited: 'false', go: 'go movetime 800' }
    }
  ],
  [
    'an own engine with nothing but a skill level',
    false,
    [SKILL],
    {
      600: { skill: '2', go: 'go movetime 800' },
      1200: { skill: '8', go: 'go movetime 800' },
      1500: { skill: '11', go: 'go movetime 800' },
      full: { skill: '20', go: 'go movetime 800' }
    }
  ]
] as const)
  test(
    `what ${name} is told at each level`,
    { skip: !bundled && process.platform === 'win32' },
    async () => {
      const directory = await mkdtemp(join(tmpdir(), 'plyhouse-levels-'))
      const path = join(directory, 'engine.js')
      await writeFile(
        path,
        `#!${process.execPath}
        require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
          if (line === 'uci') console.log(${JSON.stringify([...options, 'uciok'].join('\n'))})
          else if (line === 'isready') console.log('readyok')
          else if (line.startsWith('go ')) console.log('bestmove e2e4')
        })`,
        { mode: 0o755 }
      )
      const told = new Map<string, string>()
      const profile = { id: 'levels', name, bundled, path, options: {} }
      const engine = new UciEngine(profile, path, undefined, ({ direction, text }) => {
        const [, option, value] = text.match(/^setoption name (.+) value (.+)$/) ?? []
        if (direction !== 'in') return
        if (option) told.set(option, value)
        if (text.startsWith('go ')) told.set('go', text)
      })
      try {
        // From weak to strong and back, because an engine keeps what it was told.
        const levels = Object.entries(expected)
        for (const [level, { go, ...strength }] of [...levels, ...levels.toReversed()]) {
          const elo = level === 'full' ? undefined : Number(level)
          const played = { ...request, channel: 'play' as const, multiPV: 1, moveTime: 800, elo }
          await engine.search(played, profile, () => {})
          const limited = told.get('UCI_LimitStrength')
          const actual = {
            ...(limited && { limited }),
            ...(limited === 'true' ? { elo: told.get('UCI_Elo') } : {}),
            ...('skill' in strength && { skill: told.get('Skill Level') })
          }
          assert.deepEqual(actual, strength, level)
          const [command, list] = told.get('go')!.split(/(?<= searchmoves) /)
          assert.equal(command, go, level)
          assert.equal(!!list, go.endsWith('searchmoves'), level)
        }
      } finally {
        engine.dispose()
        await rm(directory, { recursive: true, force: true })
      }
    }
  )

test('related review positions preserve hash and send full repetition history', async () => {
  const f = await fixture(`
    console.log('info depth 1 score cp ' + resets + ' nodes ' + hashes + ' nps ' + (position.includes(' moves g1f3 g8f6 f3g1 f6g8') ? 2 : 1) + ' pv e2e4');
    console.log('bestmove e2e4');
  `)
  try {
    const first = { ...request, multiPV: 1, history: { initialFen: request.fen, moves: [] } }
    await f.engine.search(first, f.profile, () => {})
    const position = new Chess()
    const moves = ['g1f3', 'g8f6', 'f3g1', 'f6g8']
    for (const move of moves) position.move({ from: move.slice(0, 2), to: move.slice(2, 4) })
    const related = { ...first, fen: position.fen(), history: { initialFen: request.fen, moves } }
    const result = await f.engine.search(validateSearch(related), f.profile, () => {})
    assert.equal(result.lines[0].cp, 1, 'ucinewgame is sent once per review')
    assert.equal(result.lines[0].nodes, 1, 'unchanged Hash does not clear the transposition table')
    assert.equal(result.lines[0].nps, 2, 'the UCI command retains every prior move')
    const independent = await f.engine.search({ ...request, multiPV: 1 }, f.profile, () => {})
    assert.equal(independent.lines[0].cp, 2)
  } finally {
    await f.dispose()
  }
})

test('position history must be legal and match the requested board', () => {
  assert.throws(
    () => validateSearch({ ...request, history: { initialFen: request.fen, moves: ['e2e5'] } }),
    /illegal move/
  )
  assert.throws(
    () => validateSearch({ ...request, history: { initialFen: request.fen, moves: ['e2e4'] } }),
    /does not match/
  )
  assert.throws(
    () =>
      validateSearch({
        ...request,
        history: { initialFen: request.fen, moves: ['e2e4\ngo infinite'] }
      }),
    /illegal move/
  )
})

test('Stockfish critical errors are reported with their actual reason', async () => {
  const f = await fixture(
    `console.log('info string CRITICAL ERROR: Invalid FEN'); process.exit(1);`
  )
  try {
    await assert.rejects(
      f.engine.search(request, f.profile, () => {}),
      /CRITICAL ERROR: Invalid FEN/
    )
  } finally {
    await f.dispose()
  }
})

test('a fatal protocol error terminates an engine that does not exit itself', async () => {
  const f = await fixture(`
    require('node:fs').writeFileSync(require('node:path').join(__dirname, 'pid.txt'), String(process.pid));
    console.log('info string CRITICAL ERROR: Unusable evaluation');
  `)
  try {
    await assert.rejects(
      f.engine.search(request, f.profile, () => {}),
      /Unusable evaluation/
    )
    const pid = Number(await readFile(join(f.directory, 'pid.txt'), 'utf8'))
    let running = true
    for (let attempt = 0; running && attempt < 30; attempt++) {
      try {
        process.kill(pid, 0)
        await new Promise((resolve) => setTimeout(resolve, 10))
      } catch {
        running = false
      }
    }
    assert.equal(running, false, 'The failed engine process must not remain alive.')
  } finally {
    await f.dispose()
  }
})

test('a bundled engine gets a minute to start, a custom one 15 seconds', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-uci-'))
  const silent = join(directory, 'silent.js')
  await writeFile(silent, 'setInterval(() => {}, 1000)')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const engines: UciEngine[] = []
  try {
    for (const [bundled, seconds] of [
      [true, 60],
      [false, 15]
    ] as const) {
      // A custom engine runs its own executable: Node without a script waits for input in silence.
      const profile = { id: 'silent', name: 'Silent', bundled, path: process.execPath, options: {} }
      const engine = new UciEngine(profile, silent)
      engines.push(engine)
      let failure = ''
      const settled = engine.inspect().catch((error: Error) => {
        failure = error.message
      })
      t.mock.timers.tick(seconds * 1000 - 1)
      await new Promise((resolve) => setImmediate(resolve))
      assert.equal(failure, '')
      t.mock.timers.tick(1)
      await settled
      assert.match(failure, /did not respond in time/)
    }
  } finally {
    t.mock.timers.reset()
    for (const engine of engines) engine.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})

test('a timed out search closes its process before a queued search can reuse it', async (t) => {
  const f = await fixture(`console.log('info depth 1 score cp 0 pv e2e4');`)
  try {
    await f.engine.inspect()
    t.mock.timers.enable({ apis: ['setTimeout'] })
    let started!: () => void
    const active = new Promise<void>((resolve) => {
      started = resolve
    })
    // Only play and review searches have a deadline; live analysis runs until cancelled.
    const search = f.engine.search({ ...request, channel: 'play', multiPV: 1 }, f.profile, () =>
      started()
    )
    const rejected = assert.rejects(search, /search timed out/)
    const queued = f.engine.search({ ...request, id: 'queued' }, f.profile, () => {})
    const queuedRejected = assert.rejects(queued, /Engine is closed/)
    await active
    t.mock.timers.tick(120000)
    // The fixture ignores stop, so the grace period ends in a failure.
    t.mock.timers.tick(10000)
    await rejected
    await queuedRejected
    assert.equal(f.engine.isClosed(), true)
  } finally {
    t.mock.timers.reset()
    await f.dispose()
  }
})

test('a search past its deadline is stopped and keeps its last complete iteration', async (t) => {
  const f = await fixture(`
    console.log('info depth 1 multipv 1 score cp 20 pv e2e4');
    console.log('info depth 2 multipv 1 score cp 25 pv d2d4');
    process.stdin.once('data', () => console.log('bestmove d2d4'));
  `)
  try {
    await f.engine.inspect()
    t.mock.timers.enable({ apis: ['setTimeout'] })
    let lines = 0
    let reachedDepth2!: () => void
    const searching = new Promise<void>((resolve) => {
      reachedDepth2 = resolve
    })
    const search = f.engine.search(
      { ...request, channel: 'play', multiPV: 1, depth: 30 },
      f.profile,
      () => {
        if (++lines === 2) reachedDepth2()
      }
    )
    await searching
    t.mock.timers.tick(120000)
    const result = await search
    assert.equal(result.bestMove, 'd2d4')
    assert.equal(result.lines[0].depth, 2)
    assert.equal(result.lines[0].pv[0], 'd2d4')
    assert.equal(f.engine.isClosed(), false)
  } finally {
    t.mock.timers.reset()
    await f.dispose()
  }
})

test('live analysis at unlimited depth sends go infinite and has no deadline', async (t) => {
  const f = await fixture(`
    // Anything but an unlimited search ends the engine, which would settle the search.
    if (line !== 'go infinite') process.exit(3);
    console.log('info depth 1 multipv 1 score cp 20 pv e2e4');
  `)
  try {
    await f.engine.inspect()
    t.mock.timers.enable({ apis: ['setTimeout'] })
    let reached!: () => void
    const searching = new Promise<void>((resolve) => {
      reached = resolve
    })
    let settled = false
    void f.engine
      .search({ ...request, multiPV: 1, depth: 0 }, f.profile, () => reached())
      .then(
        () => (settled = true),
        () => (settled = true)
      )
    await searching
    t.mock.timers.tick(600000)
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(settled, false, 'Live analysis keeps running until it is cancelled.')
    assert.equal(f.engine.isClosed(), false)
  } finally {
    t.mock.timers.reset()
    await f.dispose()
  }
})
