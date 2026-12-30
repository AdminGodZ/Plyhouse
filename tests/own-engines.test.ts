import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Chess, DEFAULT_POSITION } from 'chess.js'
import { CheckerBoardEngine, parseStatus } from '../src/main/checkerboard'
import { EngineApprovals } from '../src/main/engine-approvals'
import { keepDepth } from '../src/main/engine-limits'
import { killOwnEngines } from '../src/main/engine-process'
import { EngineManager } from '../src/main/engines'
import { paced } from '../src/main/paced'
import { RegicideEngine } from '../src/main/regicide'
import { Storage } from '../src/main/storage'
import { UciEngine, parseInfo } from '../src/main/uci'
import { addMove, createGame } from '../src/shared/game'
import { START_FEN } from '../src/shared/games/checkers'
import type { EngineLine, EngineProfile, SearchRequest, SearchResult } from '../src/shared/types'

// An engine is a program with a first line that names Node, which Windows does not read.
const skip = process.platform === 'win32'

async function withFolder(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-own-engine-'))
  try {
    await run(directory)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

const program = async (path: string, code: string): Promise<string> => {
  await writeFile(path, `#!${process.execPath}\n${code}`, { mode: 0o755 })
  return path
}

/** A small chess engine. `setup` runs first, and `go` answers a search. */
const uci = (setup = '', go = `console.log('bestmove e2e4')`): string => `
  const fs = require('node:fs')
  fs.appendFileSync(__dirname + '/started', process.pid + ' ')
  ${setup}
  require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
    fs.appendFileSync(__dirname + '/heard', line + '\\n')
    if (line === 'uci') console.log('id name Own\\nuciok')
    if (line === 'isready') console.log('readyok')
    if (line === 'quit') process.exit()
    if (line.startsWith('go')) { ${go} }
  })`

const own = (path: string): EngineProfile => ({
  id: 'own',
  name: 'Own',
  path,
  bundled: false,
  reviewBackend: 'native-stockfish',
  options: {}
})

const request: SearchRequest = {
  id: 'first',
  engineId: 'own',
  channel: 'live',
  fen: DEFAULT_POSITION,
  depth: 5,
  multiPV: 1
}

/** The processes that have written their number to `started`. */
const started = async (directory: string): Promise<number[]> =>
  existsSync(join(directory, 'started'))
    ? (await readFile(join(directory, 'started'), 'utf8')).trim().split(' ').map(Number)
    : []

async function until(done: () => boolean | Promise<boolean>, what: string): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (await done()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.fail(`Waited too long: ${what}`)
}

const runs = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const allEnded = async (directory: string, count: number): Promise<void> => {
  const pids = await started(directory)
  assert.equal(pids.length, count)
  await until(() => !pids.some(runs), 'an engine still runs')
}

// ---- Which engines may start ----------------------------------------------------------------------

test('an engine that nobody has chosen on this computer is asked about once', () =>
  withFolder(async (directory) => {
    const file = join(directory, 'app', 'engines-allowed.json')
    const asked: string[] = []
    let answer = true
    const open = (): EngineApprovals =>
      new EngineApprovals(file, async (path) => {
        asked.push(path)
        return answer
      })
    const first = open()
    first.allow('/chosen')
    assert.equal(first.check('/chosen'), true)
    // Several searches can wait for the same answer.
    assert.deepEqual(await Promise.all([first.check('/other'), first.check('/other')]), [
      true,
      true
    ])
    assert.deepEqual(asked, ['/other'])

    const later = open()
    assert.deepEqual([later.check('/chosen'), later.check('/other')], [true, true])
    answer = false
    assert.equal(await later.check('/refused'), false)
    assert.equal(later.check('/refused'), false)
    assert.deepEqual(asked, ['/other', '/refused'])
    // Adding it is an answer too. And the next start asks again about those refused.
    later.allow('/refused')
    assert.equal(later.check('/refused'), true)

    // Where a relative path leads depends on how Plyhouse was started.
    assert.equal(await open().check('engine'), false)
    assert.equal(asked.length, 2)
    for (const damaged of ['{', '"/chosen"', '[1, null]']) {
      await writeFile(file, damaged)
      assert.equal(await open().check('/chosen'), false, damaged)
    }
  }))

test('an engine that may not start is not started by anything', { skip }, () =>
  withFolder(async (directory) => {
    const path = await program(join(directory, 'engine'), uci())
    const storage = new Storage(join(directory, 'library'))
    await storage.initialize()
    await storage.updateEngine(own(path))
    let allowed = false
    const manager = new EngineManager(
      storage,
      'unused',
      undefined,
      undefined,
      undefined,
      async () => allowed
    )
    const review = (): Promise<unknown> =>
      manager.review(
        {
          id: 'review',
          game: addMove(createGame(), 'e4'),
          engineId: 'own',
          depth: 5,
          rating: 1500
        },
        () => {}
      )
    try {
      for (const start of [
        () => manager.inspect(own(path)),
        () => manager.describe(own(path)),
        () => manager.search(request, () => {}),
        () => manager.search({ ...request, channel: 'play', elo: 1500 }, () => {}),
        review
      ])
        await assert.rejects(start(), /engine may not start\. To allow it, add the engine again\./)
      assert.deepEqual(await started(directory), [])
      allowed = true
      assert.equal((await manager.search(request, () => {})).bestMove, 'e2e4')
      assert.equal((await started(directory)).length, 1)
    } finally {
      manager.dispose()
    }
  })
)

test('a search that ends while its engine is asked about never starts', { skip }, () =>
  withFolder(async (directory) => {
    const path = await program(join(directory, 'engine'), uci())
    const storage = new Storage(join(directory, 'library'))
    await storage.initialize()
    await storage.updateEngine(own(path))
    let answer: (yes: boolean) => void = () => {}
    const manager = new EngineManager(
      storage,
      'unused',
      undefined,
      undefined,
      undefined,
      () => new Promise((resolve) => (answer = resolve))
    )
    const cancelled = /Search cancelled/
    try {
      const search = manager.search(request, () => {})
      const stopped = assert.rejects(search, cancelled)
      manager.cancel('live')
      answer(true)
      await stopped
      const review = manager.review(
        {
          id: 'review',
          game: addMove(createGame(), 'e4'),
          engineId: 'own',
          depth: 5,
          rating: 1500
        },
        () => {}
      )
      const rejected = assert.rejects(review, cancelled)
      manager.cancelReview('review')
      answer(true)
      await rejected
      assert.deepEqual(await started(directory), [])

      // Another position takes over, with the same engine.
      const first = manager.search(request, () => {})
      const replaced = assert.rejects(first, cancelled)
      const allowFirst = answer
      const second = manager.search({ ...request, id: 'second' }, () => {})
      allowFirst(true)
      answer(true)
      await replaced
      assert.equal((await second).id, 'second')
      assert.equal((await started(directory)).length, 1)
    } finally {
      manager.dispose()
    }
  })
)

/** An engine that only ends when it is made to. */
const stubborn = (code: string): string =>
  code.replace('process.exit()', '') +
  `
  process.on('SIGTERM', () => {})
  setInterval(() => {}, 1000)`

// ---- How they end ---------------------------------------------------------------------------------

test('an engine that is started by a script ends with it', { skip }, () =>
  withFolder(async (directory) => {
    // Neither the script nor the engine cares about being asked to end.
    await program(join(directory, 'real'), stubborn(uci('', '')))
    const path = join(directory, 'engine')
    await writeFile(path, `#!/bin/sh\ntrap '' TERM\n"$(dirname "$0")/real"\n`, { mode: 0o755 })
    const engine = new UciEngine(own(path), 'unused')
    const search = engine.search(request, own(path), () => {})
    const rejected = assert.rejects(search, /cancelled|closed/i)
    const heard = join(directory, 'heard')
    await until(
      async () => existsSync(heard) && (await readFile(heard, 'utf8')).includes('go'),
      'the search begins'
    )
    engine.dispose()
    await rejected
    await allEnded(directory, 1)
  })
)

test('no engine outlives Plyhouse, not even one that was only asked for its name', { skip }, () =>
  withFolder(async (directory) => {
    const path = await program(join(directory, 'engine'), stubborn(uci()).replace('uciok', 'wait'))
    const storage = new Storage(join(directory, 'library'))
    await storage.initialize()
    const manager = new EngineManager(storage, 'unused')
    const rejected = assert.rejects(manager.inspect(own(path)), /stopped unexpectedly/)
    await until(async () => (await started(directory)).length === 1, 'the engine starts')
    manager.dispose()
    await rejected
    await allEnded(directory, 1)
  })
)

test('an engine that has ended gets no more signals', { skip }, (t) =>
  withFolder(async (directory) => {
    const path = await program(join(directory, 'engine'), uci('', 'process.exit()'))
    const engine = new UciEngine(own(path), 'unused')
    await engine.inspect()
    const rejected = assert.rejects(
      engine.search(request, own(path), () => {}),
      /stopped unexpectedly/
    )
    const signals: unknown[] = []
    t.mock.method(process, 'kill', (pid: number, signal: string) => signals.push([pid, signal]))
    await rejected
    // Whatever it started ends with it. After that, its number can belong to another program.
    assert.deepEqual(signals.splice(0), [[-engine.processId()!, 'SIGKILL']])
    engine.hardTerminate()
    killOwnEngines()
    assert.deepEqual(signals, [])
  })
)

// ---- Live analysis --------------------------------------------------------------------------------

/** Quiet moves that never touch the pawns on the h-file. */
const WALK =
  'a2a3 a7a6 b2b3 b7b6 c2c3 c7c6 d2d3 d7d6 e2e3 e7e6 f2f3 f7f6 g2g3 g7g6 b1d2 b8d7 a3a4 a6a5 b3b4 b6b5'
const walk = Array.from({ length: 21 }, (_, ply) => {
  const chess = new Chess()
  const moves = WALK.split(' ').slice(0, ply)
  for (const move of moves) chess.move(move)
  return { fen: chess.fen(), history: { initialFen: DEFAULT_POSITION, moves } }
})

/**
 * An engine that says in each line, as its nodes, how many moves its position has. It always wants
 * to move a pawn on the h-file, so its lines are also possible two moves later. `habit` changes it.
 */
const analyst = (habit = ''): string => `
  const fs = require('node:fs')
  fs.appendFileSync(__dirname + '/started', process.pid + ' ')
  const say = (text) => console.log(text)
  let ply = 0, searches = 0, finish = () => {}
  const best = (at) => (at % 2 ? 'h7h6' : 'h2h3')
  const info = (at, depth, began) =>
    'info depth ' + depth + ' score cp 1 nodes ' + at + ' time ' + (Date.now() - began) + ' pv ' + best(at)
  const engine = {
    uci: () => say('id name Own\\noption name Style type spin default 1 min 1 max 9\\nuciok'),
    isready: () => say('readyok'),
    position: (line) => (ply = line.split(' moves ')[1]?.split(' ').length ?? 0),
    go: (line) => {
      searches++
      const at = ply, began = Date.now(), last = Number(line.split('depth ')[1] ?? Infinity)
      let depth = 0
      const think = () => {
        say(info(at, ++depth, began))
        if (depth === last) finish()
      }
      const timer = setInterval(think, 5)
      finish = () => {
        clearInterval(timer)
        finish = () => {}
        say('bestmove ' + best(at))
        engine.after(at, began)
      }
      think()
    },
    stop: () => finish(),
    after: () => {},
    quit: () => process.exit()
  }
  ${habit}
  require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
    fs.appendFileSync(__dirname + '/heard', line + '\\n')
    engine[line.split(' ')[0]]?.(line)
  })`

interface Live {
  directory: string
  path: string
  storage: Storage
  manager: EngineManager
  /** Analyzes the position after `ply` moves. A line about another one fails the test. */
  look: (ply: number, depth?: number, engineId?: string) => Promise<SearchResult>
  /** Resolves with the first line of the newest search. */
  line: () => Promise<void>
}

async function withLive(habit: string, run: (live: Live) => Promise<void>): Promise<void> {
  await withFolder(async (directory) => {
    const path = await program(join(directory, 'engine'), analyst(habit))
    const storage = new Storage(join(directory, 'library'))
    await storage.initialize()
    await storage.updateEngine(own(path))
    const manager = new EngineManager(storage, 'unused')
    let searches = 0
    let heard = (): void => {}
    const wrong: string[] = []
    const check = (ply: number, line: EngineLine): void => {
      if (line.nodes !== ply) wrong.push(`${line.nodes} moves instead of ${ply}`)
    }
    try {
      await run({
        directory,
        path,
        storage,
        manager,
        look: async (ply, depth = 3, engineId = 'own') => {
          const result = await manager.search(
            { ...request, ...walk[ply], id: `search${++searches}`, depth, engineId },
            ({ line }) => {
              check(ply, line)
              heard()
            }
          )
          assert.equal(result.lines.length, 1)
          check(ply, result.lines[0])
          return result
        },
        line: () => new Promise((resolve) => (heard = resolve))
      })
      assert.deepEqual(wrong, [])
    } finally {
      manager.dispose()
    }
    const pids = await started(directory)
    await until(() => !pids.some(runs), 'an engine still runs')
  })
}

const cancelled = (search: Promise<unknown>): Promise<void> =>
  assert.rejects(search, /Search cancelled/)

/** What engines do, and whether they can still run on from one position to the next. */
const HABITS: [name: string, runsOn: boolean, habit: string][] = [
  ['behaves', true, ''],
  [
    'is slow to get ready',
    true,
    `engine.isready = () => setTimeout(say, 100, 'readyok')
     engine.uci = ((uci) => () => setTimeout(uci, 400))(engine.uci)`
  ],
  [
    'does not know ucinewgame',
    true,
    `engine.ucinewgame = () => say('Unknown command: ucinewgame')`
  ],
  [
    'repeats itself after its move',
    true,
    `engine.after = (at, began) => say(info(at, 99, began) + '\\nbestmove ' + best(at))`
  ],
  ['ignores stop', false, `engine.stop = () => {}`],
  [
    'crashes in its second search',
    false,
    `engine.go = ((go) => (line) => { go(line); if (searches === 2) process.exit(1) })(engine.go)`
  ],
  [
    'does not get ready twice',
    false,
    `engine.isready = ((ready) => () => { if (!searches) ready() })(engine.isready)`
  ],
  [
    'does not begin a second search',
    false,
    `engine.go = ((go) => (line) => { if (!searches) go(line) })(engine.go)`
  ],
  [
    'still talks about its last position',
    false,
    `engine.after = (at, began) => {
       const late = setInterval(() => say(info(at, 99, began)), 2)
       setTimeout(clearInterval, 200, late)
     }`
  ],
  [
    'gives its move twice',
    false,
    `engine.after = (at) => setImmediate(() => setTimeout(say, 3, 'bestmove ' + best(at)))
     engine.go = ((go) => (line) => setTimeout(go, 20, line))(engine.go)`
  ],
  [
    'does not say how long it took',
    false,
    `const { log } = console
     console.log = (text) => log(text.replace(/ time \\d+/, ''))`
  ]
]

for (const [name, runsOn, habit] of HABITS)
  test(`live analysis with an engine that ${name}`, { skip, timeout: 20_000 }, () =>
    withLive(habit, async ({ directory, look, line }) => {
      // Two moves on while it still thinks, so that its old lines are possible in the new position.
      for (const ply of [0, 2]) {
        const first = line()
        void cancelled(look(ply, 0))
        await first
        await new Promise((resolve) => setTimeout(resolve, 40))
      }
      assert.equal((await look(4)).lines[0].depth, 3)
      const before = (await started(directory)).length
      if (runsOn) assert.equal(before, 1)
      else assert.ok(before > 1)
      // Once is enough to know.
      const began = performance.now()
      for (const ply of [5, 6, 8]) assert.equal((await look(ply)).lines[0].depth, 3)
      assert.equal((await started(directory)).length, before + (runsOn ? 0 : 3))
      assert.ok(performance.now() - began < 3000)
    })
  )

test('quick steps wait for one engine instead of starting one each', { skip }, () =>
  withLive(
    `engine.uci = ((uci) => () => setTimeout(uci, 500))(engine.uci)`,
    async ({ directory, look }) => {
      for (const depth of [0, 3]) {
        for (let ply = 0; ply < 20; ply++) {
          void cancelled(look(ply, depth))
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
        await look(20)
      }
      assert.equal((await started(directory)).length, 1)
    }
  )
)

test('an engine runs on only while it is the same one with the same settings', { skip }, () =>
  withLive('', async ({ directory, path, storage, manager, look }) => {
    const count = async (): Promise<number> => (await started(directory)).length
    await look(0)
    await look(1)
    assert.equal(await count(), 1)

    await storage.updateEngine({ ...own(path), options: { Style: 5 } })
    await look(2)
    assert.equal(await count(), 2)
    assert.match(await readFile(join(directory, 'heard'), 'utf8'), /setoption name Style value 5/)
    // Without the setting, the engine has its own value again.
    await storage.updateEngine(own(path))
    await look(3)
    assert.equal(await count(), 3)

    const newer = await program(join(directory, 'newer'), analyst().replace('name Own', 'name New'))
    await rename(newer, path)
    assert.equal((await look(4)).engineName, 'New')
    assert.equal(await count(), 4)

    // It crashes while nobody needs it.
    const [pid] = (await started(directory)).slice(-1)
    process.kill(pid, 'SIGKILL')
    await until(() => !runs(pid), 'the engine ends')
    await look(5)
    await look(6)
    assert.equal(await count(), 5)

    await mkdir(join(directory, 'other'))
    const other = await program(join(directory, 'other', 'engine'), analyst())
    await storage.updateEngine({ ...own(other), id: 'other' })
    for (const id of ['other', 'own', 'other']) await look(7, 3, id)
    assert.equal(await count(), 6)
    assert.equal((await started(join(directory, 'other'))).length, 2)
    const all = [...(await started(directory)), ...(await started(join(directory, 'other')))]
    await until(() => all.filter(runs).length === 1, 'only the last one runs')
    manager.cancel('live')
    await until(() => !all.some(runs), 'leaving live analysis ends it')

    await rm(path)
    await assert.rejects(look(8), /could not start/)
  })
)

test('an own engine leaves the memory as soon as the bundled one', { skip }, (t) =>
  withLive('', async ({ directory, look }) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    try {
      await look(0)
      t.mock.timers.tick(14_000)
      await look(1)
      t.mock.timers.tick(14_000)
      const [pid] = await started(directory)
      assert.ok(runs(pid))
      t.mock.timers.tick(1000)
      t.mock.timers.reset()
      await until(() => !runs(pid), 'the engine ends')
      await look(2)
      assert.equal((await started(directory)).length, 2)
    } finally {
      t.mock.timers.reset()
    }
  })
)

// ---- What they say --------------------------------------------------------------------------------

test('an answer or a list of options without an end ends the engine', { skip }, () =>
  withFolder(async (directory) => {
    for (const [name, code, message] of [
      [
        'line',
        `const more = () => process.stdout.write('x'.repeat(60000), more); more()`,
        /Its answer has no end/
      ],
      [
        'options',
        `const list = Array.from({ length: 5000 }, (_, i) => 'option name o' + i + ' type button').join('\\n');
         const more = () => process.stdout.write(list + '\\n', more); more()`,
        /too many options/
      ]
    ] as const) {
      const folder = await mkdtemp(join(directory, name))
      const path = await program(join(folder, 'engine'), uci(code))
      const engine = new UciEngine(own(path), 'unused')
      try {
        await assert.rejects(engine.inspect(), message)
        await allEnded(folder, 1)
      } finally {
        engine.dispose()
      }
    }
  })
)

test('an engine is never told to write a log', { skip }, () =>
  withFolder(async (directory) => {
    const path = await program(
      join(directory, 'engine'),
      uci(`console.log('option name Debug Log File type string default')
           console.log('option name SyzygyPath type string default')`)
    )
    const profile = { ...own(path), options: { 'Debug Log File': '/file', SyzygyPath: '/folder' } }
    const engine = new UciEngine(profile, 'unused')
    try {
      await engine.search(request, profile, () => {})
      assert.deepEqual(
        engine.options.map((option) => option.name),
        ['SyzygyPath']
      )
      const heard = await readFile(join(directory, 'heard'), 'utf8')
      assert.match(heard, /setoption name SyzygyPath value \/folder/)
      assert.doesNotMatch(heard, /Log/)
    } finally {
      engine.dispose()
    }
  })
)

test('thousands of lines from an engine reach the window as a few', { skip }, () =>
  withFolder(async (directory) => {
    const path = await program(
      join(directory, 'engine'),
      uci(
        '',
        `let text = ''
         for (let depth = 1; depth <= 20000; depth++)
           text += 'info depth ' + depth + ' multipv 1 score cp ' + depth + ' nodes 1 nps 1 pv e2e4\\n'
         process.stdout.write(text + 'bestmove e2e4\\n')`
      )
    )
    const storage = new Storage(join(directory, 'library'))
    await storage.initialize()
    await storage.updateEngine(own(path))
    const manager = new EngineManager(storage, 'unused')
    try {
      const depths: number[] = []
      const result = await manager.search(request, ({ line }) => depths.push(line.depth))
      assert.equal(result.lines[0].depth, 20000)
      assert.equal(depths[0], 1)
      assert.equal(depths.at(-1), 20000)
      assert.ok(depths.length < 100, `${depths.length} messages`)
    } finally {
      manager.dispose()
    }
  })
)

test('a search that goes deeper without end is not kept without end', () => {
  const depths = new Map<number, string>()
  for (let depth = 1; depth <= 100_000; depth++) keepDepth(depths, depth, `line ${depth}`)
  // Saying more about a depth is not a new one.
  keepDepth(depths, 100_000, 'last')
  assert.equal(depths.size, 300)
  assert.equal(depths.get(100_000), 'last')
  assert.equal(depths.has(99_701), true)
  const moves = 'e2e4 e7e5 '.repeat(5000)
  const line = parseInfo(`info depth 1 score cp 1 pv ${moves}`, DEFAULT_POSITION)!
  assert.equal(line.pv.length, 1000)
})

test('an engine may end its lines as it likes', { skip }, () =>
  withFolder(async (directory) => {
    for (const [index, end] of ['\\n', '\\r\\n', '\\r\\r\\n', ' \\n'].entries()) {
      const path = await program(
        join(directory, `engine${index}`),
        uci(
          `console.log = (text) => process.stdout.write((text + '\\n').replaceAll('\\n', '${end}'))`
        )
      )
      const engine = new UciEngine(own(path), 'unused')
      try {
        assert.equal((await engine.search(request, own(path), () => {})).bestMove, 'e2e4', end)
        assert.equal(engine.name, 'Own')
      } finally {
        engine.dispose()
      }
    }
  })
)

test('the first line comes at once, and later only the newest one of each rank', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const seen: string[] = []
  const lines = paced((line) => seen.push(`${line.multipv}:${line.depth}`))
  const say = (multipv: number, depth: number): void => lines.next({ multipv, depth } as EngineLine)
  say(1, 1)
  say(2, 1)
  assert.deepEqual(seen.splice(0), ['1:1', '2:1'])
  say(1, 2)
  say(1, 3)
  say(2, 2)
  t.mock.timers.tick(49)
  assert.deepEqual(seen, [])
  t.mock.timers.tick(1)
  assert.deepEqual(seen.splice(0), ['1:3', '2:2'])
  // The last one is not lost when the search ends in between.
  say(1, 4)
  lines.end()
  assert.deepEqual(seen.splice(0), ['1:4'])
  t.mock.timers.tick(1000)
  assert.deepEqual(seen, [])
})

test('strange text from an engine does not hold up Plyhouse', { skip }, () =>
  withFolder(async (directory) => {
    const path = await program(
      join(directory, 'regicide'),
      `require('node:fs').appendFileSync(__dirname + '/started', String(process.pid))
       console.log('Regicide' + ' '.repeat(60000))
       setInterval(() => {}, 1000)`
    )
    const began = performance.now()
    const engine = new RegicideEngine(path, undefined, true)
    try {
      await engine.inspect()
      assert.equal(engine.name, 'Regicide')
    } finally {
      engine.dispose()
    }
    assert.ok(performance.now() - began < 2000)
    await allEnded(directory, 1)
    const status = performance.now()
    parseStatus('value=1, depth 1 ' + '1'.repeat(1000))
    assert.ok(performance.now() - status < 100)
  })
)

/** A stand-in for the program that runs checkers engines. `go` and `name` are its answers. */
const checkersHost = (go: string, name = `console.log('reply 1 Own')`): string => `
  require('node:fs').appendFileSync(__dirname + '/started', String(process.pid))
  console.log('ready')
  require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
    if (line === 'quit') process.exit()
    if (line === 'cmd name') { ${name} }
    else if (line.startsWith('cmd')) console.log('reply 0')
    if (line.startsWith('go')) { ${go} }
  })`

test('a checkers engine with unreadable answers is ended', { skip }, () =>
  withFolder(async (directory) => {
    const search = { ...request, game: 'checkers' as const, fen: START_FEN }
    for (const answer of [
      'done',
      'done 3 bbbb 1 2 -',
      `done 3 ${'b'.repeat(32)} 1 x -`,
      `done 3 ${'b'.repeat(32)} 1 2 3,,4`
    ]) {
      const folder = await mkdtemp(join(directory, 'host'))
      const host = await program(
        join(folder, 'host'),
        checkersHost(`console.log(${JSON.stringify(answer)})`)
      )
      const engine = new CheckerBoardEngine(host, '/own.dll')
      await assert.rejects(
        engine.search(search, own('/own.dll'), () => {}),
        /gave an unreadable answer/
      )
      await allEnded(folder, 1)
    }
  })
)

test('a checkers engine that never says its name is not waited for without end', { skip }, () =>
  withFolder(async (directory) => {
    const host = await program(join(directory, 'host'), checkersHost('', ''))
    const { setTimeout: real } = globalThis
    // It gets a minute to start, and another one to answer. Here, that one is a tenth of a second.
    let minutes = 0
    globalThis.setTimeout = ((run: () => void, ms = 0) =>
      real(run, ms === 60000 && ++minutes === 2 ? 100 : ms)) as typeof setTimeout
    try {
      const engine = new CheckerBoardEngine(host, '/own.dll')
      await assert.rejects(engine.inspect(), /did not answer in time/)
      await allEnded(directory, 1)
    } finally {
      globalThis.setTimeout = real
    }
  })
)
