import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { MAX_THREADS } from '../src/main/engine-limits'
import { EngineManager, defaultRegicidePath } from '../src/main/engines'
import { Storage } from '../src/main/storage'
import {
  normalizeRegicideLine,
  parseRegicideInfo,
  regicideGoCommand,
  regicideScore,
  regicideSetup,
  regicideStrength
} from '../src/main/regicide'
import { GAMES } from '../src/shared/games'
import {
  START_FEN,
  applyMove,
  legalMoves,
  parseFen,
  startPosition,
  toFen
} from '../src/shared/games/checkers'
import { validateSearch } from '../src/shared/validation'
import type { EngineProfile, SearchRequest } from '../src/shared/types'

const stockfishPath = resolve('node_modules/stockfish/bin/stockfish-19.js')
const afterFirstMove = toFen(applyMove(startPosition(), '11-15'))
// Two captures go from 27 to 4 (over 18 and 11, or over 20 and 11): `27x4` is ambiguous.
const twoRoutes = 'W:W27,K32:B8,15,16,23,24'

function checkers(overrides: Partial<SearchRequest> = {}): SearchRequest {
  return {
    id: 'checkers-search',
    engineId: 'regicide',
    game: 'checkers',
    channel: 'play',
    fen: START_FEN,
    depth: 6,
    multiPV: 1,
    ...overrides
  }
}

test('Regicide scores become White-perspective centi-men and proven wins become mates', () => {
  // Ordinary scores are the side to move's: Black moves first in checkers.
  assert.deepEqual(regicideScore(35, 'white'), { cp: 35, mate: null })
  assert.deepEqual(regicideScore(35, 'black'), { cp: -35, mate: null })
  assert.deepEqual(regicideScore(-120, 'black'), { cp: 120, mate: null })
  // A search win: 30000 minus plies to the win, as moves of the winner (7 plies: 4 moves).
  assert.deepEqual(regicideScore(29993, 'white'), { cp: 99996, mate: 4 })
  assert.deepEqual(regicideScore(29993, 'black'), { cp: -99996, mate: -4 })
  // The side to move loses in 6 plies: 3 moves.
  assert.deepEqual(regicideScore(-29994, 'white'), { cp: -99997, mate: -3 })
  assert.deepEqual(regicideScore(-29994, 'black'), { cp: 99997, mate: 3 })
  // No move left: lost now, as Stockfish's mate 0.
  assert.deepEqual(regicideScore(-30000, 'white'), { cp: -100000, mate: 0 })
  // Database wins: 20000 minus a distance that is not to the end of the game; at least 1.
  assert.deepEqual(regicideScore(19990, 'black'), { cp: -99995, mate: -5, proof: 'database' })
  assert.deepEqual(regicideScore(-20000, 'black'), { cp: 99999, mate: 1, proof: 'database' })
  assert.deepEqual(regicideScore(15000, 'white'), { cp: 97500, mate: 2500, proof: 'database' })
  assert.deepEqual(regicideScore(14999, 'white'), { cp: 14999, mate: null })
})

test('info lines are parsed and their capture text written with every landing square', () => {
  const kings = parseFen('W:WK10,K14,K20,K22,K26:BK1,K2,K3')
  const line = parseRegicideInfo(
    'info depth 6 seldepth 6 score 19998 nodes 356 nps 356000 time 0 hashfull 0 tbhits 49 pv 10-7 3x17',
    kings
  )
  assert.deepEqual(line, {
    multipv: 1,
    depth: 6,
    cp: 99999,
    mate: 1,
    proof: 'database',
    nodes: 356,
    nps: 356000,
    pv: ['10-7', '3x10x17']
  })
  assert.equal(parseRegicideInfo('info depth 3 score 10 nodes 5', kings), null)
  assert.equal(parseRegicideInfo('egdb: nothing found in /x', kings), null)
  // An illegal first move drops the line; a later one ends it.
  assert.equal(parseRegicideInfo('info depth 2 score 0 nodes 9 pv 1-5', startPosition()), null)
  // Black's 9-13 is not White's move after 11-15.
  assert.deepEqual(normalizeRegicideLine(startPosition(), ['11-15', '9-13', '23-19']), ['11-15'])
  // An ambiguous capture cannot be read from its ends alone, unless the full move is known.
  assert.deepEqual(normalizeRegicideLine(parseFen(twoRoutes), ['27x4', '15-18']), [])
  assert.deepEqual(normalizeRegicideLine(parseFen(twoRoutes), ['27x4', '15-18'], '27x20x11x4'), [
    '27x20x11x4',
    '15-18'
  ])
})

test('strength levels cap depth and nodes; analysis deepens until cancelled', () => {
  assert.deepEqual(regicideStrength(400), { depth: 1, nodes: 100, book: false })
  assert.deepEqual(regicideStrength(1800), { depth: 8, nodes: 14251, book: true })
  assert.equal(regicideStrength(3000), null)
  let previous = { depth: 0, nodes: 0 }
  for (let elo = 400; elo < 3000; elo += 100) {
    const level = regicideStrength(elo)!
    assert.ok(level.depth >= previous.depth && level.nodes > previous.nodes, String(elo))
    previous = level
  }
  assert.equal(regicideGoCommand(checkers({ channel: 'live', depth: 14 })), 'go depth 14')
  assert.equal(regicideGoCommand(checkers({ channel: 'live', depth: 0 })), 'go infinite')
  assert.equal(regicideGoCommand(checkers({ channel: 'live', moveTime: 500 })), 'go movetime 500')
  assert.equal(regicideGoCommand(checkers({ depth: 12 })), 'go depth 12')
  assert.equal(regicideGoCommand(checkers({ nodes: 5000 })), 'go nodes 5000')
  assert.equal(regicideGoCommand(checkers({ moveTime: 800 })), 'go movetime 800')
  assert.equal(
    regicideGoCommand(checkers({ moveTime: 800, elo: 1000 })),
    'go movetime 800 nodes 838 depth 4'
  )
  assert.equal(regicideGoCommand(checkers({ depth: 12, elo: 1000 })), 'go depth 4 nodes 838')
  assert.equal(regicideGoCommand(checkers({ nodes: 50, elo: 1000 })), 'go nodes 50 depth 4')
  assert.equal(regicideGoCommand(checkers({ moveTime: 800, elo: 3200 })), 'go movetime 800')
})

test('with a clock, a checkers engine gets a share of the time its own side has left', () => {
  const clock = { w: { left: 600_000, increment: 0 }, b: { left: 60_000, increment: 5000 } }
  const go = (fen: string): string => regicideGoCommand(checkers({ fen, clock }))
  assert.equal(go('B:W21,22,23:B1,2'), 'go movetime 7000')
  assert.equal(go('W:W21,22,23:B1,2'), 'go movetime 30000')
  assert.equal(
    regicideGoCommand(checkers({ fen: 'B:W21,22,23:B1,2', clock, elo: 1000 })),
    'go movetime 7000 nodes 838 depth 4'
  )
})

test('engine options become set commands; the database folder is optional', () => {
  assert.deepEqual(regicideSetup({}), ['set threads 1', 'set hash 64'])
  assert.deepEqual(
    regicideSetup({ Threads: 99, Hash: 0, 'Endgame database': '~/regicide-data/egdb' }),
    [`set threads ${MAX_THREADS}`, 'set hash 1', `set egdb ${homedir()}/regicide-data/egdb`]
  )
  assert.deepEqual(regicideSetup({ 'Endgame database': '  ' }), ['set threads 1', 'set hash 64'])
})

test('checkers searches are validated with the checkers rules and the engine game', () => {
  const regicide = { name: 'Regicide', games: ['checkers' as const] }
  const stockfish = { name: 'Stockfish 19' }
  const history = { initialFen: START_FEN, moves: ['11-15'] }
  assert.equal(
    validateSearch(checkers({ fen: afterFirstMove, history }), regicide).fen,
    afterFirstMove
  )
  assert.throws(() => validateSearch(checkers(), stockfish), /does not play checkers/)
  assert.throws(
    () =>
      validateSearch(
        {
          ...checkers(),
          game: undefined,
          fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
        },
        regicide
      ),
    /does not play chess/
  )
  assert.throws(() => validateSearch(checkers({ fen: 'X:W1:B2' })), /side to move/)
  assert.throws(() => validateSearch(checkers({ fen: 'B:W1:B2' })), /would have been crowned/)
  assert.throws(
    () =>
      validateSearch(checkers({ fen: afterFirstMove, history: { ...history, moves: ['1-5'] } })),
    /illegal move/
  )
  assert.throws(
    () =>
      validateSearch(checkers({ fen: afterFirstMove, history: { ...history, moves: ['e2e4'] } })),
    /illegal move/
  )
  assert.throws(
    () => validateSearch(checkers({ fen: START_FEN, history })),
    /does not match the requested position/
  )
  assert.throws(
    () => validateSearch(checkers({ searchMoves: ['11-15'] })),
    /cannot be limited to chosen moves/
  )
  // Review searches are validated like any other; the review action runs them (see below).
  assert.equal(validateSearch(checkers({ channel: 'review' })).channel, 'review')
  assert.throws(() => validateSearch(checkers({ depth: 31 })), /Depth must be between 1 and 30/)
  assert.throws(() => validateSearch({ ...checkers(), game: 'go' as never }), /Unknown game type/)
})

interface Scenario {
  /** Printed after `go`, one every `delayMs`. */
  lines: string[]
  delayMs?: number
  /** Printed last; without it the search never ends, like a long or infinite one. */
  bestmove?: string
}

async function fakeRegicide(scenarios: Record<string, Scenario>): Promise<{
  directory: string
  path: string
  commands: () => Promise<string[]>
  pids: () => Promise<number[]>
}> {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-regicide-'))
  const path = join(directory, 'regicide')
  const commandsPath = join(directory, 'commands.txt')
  const pidsPath = join(directory, 'pids.txt')
  await writeFile(join(directory, 'scenarios.json'), JSON.stringify(scenarios))
  // Like Regicide: a banner, no handshake, and `go` blocks the command loop until it is done.
  await writeFile(
    path,
    `#!${process.execPath}
    const fs = require('node:fs');
    fs.appendFileSync(${JSON.stringify(pidsPath)}, process.pid + '\\n');
    const scenarios = JSON.parse(fs.readFileSync(${JSON.stringify(join(directory, 'scenarios.json'))}, 'utf8'));
    console.log("Regicide 0.2 (type 'help')");
    let fen = '', searching = false;
    const pending = [];
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    async function go() {
      searching = true;
      const scenario = scenarios[fen] || scenarios.default;
      for (const line of scenario.lines) {
        await sleep(scenario.delayMs || 0);
        console.log(line);
      }
      if (scenario.bestmove === undefined) return; // never ends: the process must be killed
      console.log('bestmove ' + scenario.bestmove);
      searching = false;
      drain();
    }
    function drain() {
      while (!searching && pending.length) {
        const line = pending.shift();
        fs.appendFileSync(${JSON.stringify(commandsPath)}, line + '\\n');
        if (line === 'quit') process.exit(0);
        if (line.startsWith('position fen ')) fen = line.slice('position fen '.length);
        else if (line.startsWith('go')) void go();
      }
    }
    require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
      pending.push(line);
      drain();
    });
    `,
    { mode: 0o755 }
  )
  return {
    directory,
    path,
    commands: async () =>
      existsSync(commandsPath) ? (await readFile(commandsPath, 'utf8')).trim().split('\n') : [],
    pids: async () => (await readFile(pidsPath, 'utf8')).trim().split('\n').map(Number)
  }
}

async function setup(
  scenarios: Record<string, Scenario>,
  options?: EngineProfile['options'],
  reviewEngines = 1
): Promise<{
  manager: EngineManager
  storage: Storage
  fake: Awaited<ReturnType<typeof fakeRegicide>>
  done: () => Promise<void>
}> {
  const fake = await fakeRegicide(scenarios)
  const storage = new Storage(join(fake.directory, 'library'))
  await storage.initialize()
  if (options) await storage.updateEngine({ ...storage.engine('regicide'), options })
  const manager = new EngineManager(
    storage,
    stockfishPath,
    undefined,
    fake.path,
    () => reviewEngines
  )
  return {
    manager,
    storage,
    fake,
    done: async () => {
      manager.dispose()
      await rm(fake.directory, { recursive: true, force: true })
    }
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function until(condition: () => boolean, ms = 3000): Promise<void> {
  const started = Date.now()
  while (!condition()) {
    if (Date.now() - started > ms) throw new Error('Timed out waiting for a condition.')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

const info = (depth: number, score: number, pv: string): string =>
  `info depth ${depth} seldepth ${depth} score ${score} nodes ${depth * 100} nps 1000 time 1 hashfull 0 tbhits 0 pv ${pv}`

test(
  'a fake Regicide streams White-perspective lines for either side to move',
  { skip: process.platform === 'win32' },
  async () => {
    const { manager, fake, done } = await setup({
      [START_FEN]: { lines: [info(1, 12, '11-15'), info(2, 30, '11-15 23-19')], bestmove: '11-15' },
      [`${START_FEN} moves 11-15`]: { lines: [info(1, 30, '23-19 8-11')], bestmove: '23-19' },
      'W:W27,28:B12': { lines: [info(4, 29993, '28-24 12-16 24-20')], bestmove: '28-24' },
      'B:WK10,K14:B1': { lines: [info(0, -19995, '1-5')], bestmove: '1-5' }
    })
    try {
      const updates: number[] = []
      const black = await manager.search(checkers(), (update) => {
        assert.equal(update.channel, 'play')
        updates.push(update.line.cp)
      })
      assert.deepEqual(updates, [-12, -30])
      assert.equal(black.bestMove, '11-15')
      assert.equal(black.engineName, 'Regicide')
      assert.deepEqual(black.lines, [
        { multipv: 1, depth: 2, cp: -30, mate: null, nodes: 200, nps: 1000, pv: ['11-15', '23-19'] }
      ])
      assert.deepEqual(
        black.recentIterations?.map((iteration) => iteration.depth),
        [1, 2]
      )
      assert.equal(black.searchedNodes, 200)

      const white = await manager.search(
        checkers({ fen: afterFirstMove, history: { initialFen: START_FEN, moves: ['11-15'] } }),
        () => {}
      )
      assert.equal(white.lines[0].cp, 30)
      assert.deepEqual(white.lines[0].pv, ['23-19', '8-11'])

      const win = await manager.search(checkers({ fen: 'W:W27,28:B12' }), () => {})
      assert.equal(win.lines[0].mate, 4)
      assert.equal(win.lines[0].cp, 99996)
      const loss = await manager.search(checkers({ fen: 'B:WK10,K14:B1' }), () => {})
      assert.deepEqual(
        { mate: loss.lines[0].mate, cp: loss.lines[0].cp, proof: loss.lines[0].proof },
        { mate: 3, cp: 99997, proof: 'database' }
      )

      const commands = await fake.commands()
      assert.deepEqual(commands.slice(0, 5), [
        'set threads 1',
        'set hash 64',
        'newgame',
        `position fen ${START_FEN}`,
        'go depth 6'
      ])
      assert.ok(commands.includes(`position fen ${START_FEN} moves 11-15`))
      // A player at full strength keeps its process, until it is not needed.
      const pids = await fake.pids()
      assert.equal(pids.length, 1)
      manager.cancel('play')
      await until(() => pids.every((pid) => !alive(pid)))
    } finally {
      await done()
    }
  }
)

test(
  'cancelling a Regicide search kills the process mid-search',
  { skip: process.platform === 'win32' },
  async () => {
    const { manager, fake, done } = await setup({
      default: {
        lines: Array.from({ length: 1000 }, (_, i) => info(i + 1, 10, '11-15')),
        delayMs: 20
      }
    })
    try {
      let updates = 0
      const search = manager.search(checkers({ channel: 'live', depth: 0 }), () => updates++)
      const outcome = search.then(
        () => 'resolved',
        (error: Error) => error.message
      )
      await until(() => updates >= 2)
      assert.ok((await fake.commands()).includes('go infinite'))
      const [pid] = await fake.pids()
      assert.ok(alive(pid))
      const started = performance.now()
      manager.cancel('live')
      assert.match(await outcome, /Search cancelled/)
      await until(() => !alive(pid), 1000)
      assert.ok(performance.now() - started < 1000)
    } finally {
      await done()
    }
  }
)

test(
  'a new live search supersedes the old one without waiting for its go to finish',
  { skip: process.platform === 'win32' },
  async () => {
    const { manager, fake, done } = await setup({
      [START_FEN]: {
        lines: Array.from({ length: 1000 }, (_, i) => info(i + 1, 10, '11-15')),
        delayMs: 20
      },
      [afterFirstMove]: { lines: [info(1, -5, '23-19')], bestmove: '23-19' }
    })
    try {
      let oldUpdates = 0
      const old = manager
        .search(checkers({ id: 'old', channel: 'live' }), () => oldUpdates++)
        .then(
          () => 'resolved',
          (error: Error) => error.message
        )
      await until(() => oldUpdates >= 1)
      const [oldPid] = await fake.pids()
      const started = performance.now()
      const newer = await manager.search(
        checkers({ id: 'new', channel: 'live', fen: afterFirstMove }),
        (update) => assert.equal(update.id, 'new')
      )
      assert.ok(performance.now() - started < 2000)
      assert.equal(newer.id, 'new')
      assert.equal(newer.lines[0].cp, -5)
      assert.match(await old, /Search cancelled/)
      await until(() => !alive(oldPid), 1000)
    } finally {
      await done()
    }
  }
)

test(
  'live analysis and players at full strength keep the process and its memory; weaker ones start afresh',
  { skip: process.platform === 'win32' },
  async () => {
    const { manager, fake, done } = await setup({
      default: { lines: [info(1, 10, '11-15')], bestmove: '11-15' },
      [afterFirstMove]: { lines: [info(1, -5, '23-19')], bestmove: '23-19' }
    })
    try {
      const next = { fen: afterFirstMove, history: { initialFen: START_FEN, moves: ['11-15'] } }
      const first = { history: { initialFen: START_FEN, moves: [] } }
      await manager.search(checkers({ channel: 'live', ...first }), () => {})
      await manager.search(checkers({ channel: 'live', ...next }), () => {})
      assert.equal((await fake.pids()).length, 1)
      const commands = await fake.commands()
      assert.equal(commands.filter((line) => line === 'newgame').length, 1)
      assert.ok(commands.includes('set book off'), 'a book move has no evaluation behind it')
      await manager.search(checkers({ channel: 'play', ...first }), () => {})
      await manager.search(checkers({ channel: 'play', ...next }), () => {})
      assert.equal((await fake.pids()).length, 2)
      await manager.search(checkers({ channel: 'play', elo: 1500, ...first }), () => {})
      await manager.search(checkers({ channel: 'play', elo: 1500, ...next }), () => {})
      assert.equal((await fake.pids()).length, 4)
    } finally {
      await done()
    }
  }
)

test(
  'a live search that has not started yet does not hold up the next one',
  { skip: process.platform === 'win32', timeout: 5000 },
  async () => {
    const { manager, done } = await setup({
      default: { lines: [info(1, 10, '11-15')] }, // never ends
      [afterFirstMove]: { lines: [info(1, -5, '23-19')], bestmove: '23-19' }
    })
    try {
      const old = manager
        .search(checkers({ id: 'old', channel: 'live' }), () => {})
        .catch((error: Error) => error.message)
      const newer = manager.search(
        checkers({ id: 'new', channel: 'live', fen: afterFirstMove }),
        () => {}
      )
      assert.equal((await newer).lines[0].cp, -5)
      assert.match(String(await old), /Search cancelled/)
    } finally {
      await done()
    }
  }
)

test(
  'an ambiguous first capture is resolved by the bestmove; a position error fails the search',
  { skip: process.platform === 'win32' },
  async () => {
    const { manager, done } = await setup({
      [twoRoutes]: { lines: [info(3, 150, '27x4 15-18')], bestmove: '27x20x11x4' },
      default: { lines: ['illegal move 9-14'] }
    })
    try {
      const updates: string[][] = []
      const result = await manager.search(checkers({ fen: twoRoutes }), (update) =>
        updates.push(update.line.pv)
      )
      assert.deepEqual(updates, [['27x20x11x4', '15-18']])
      assert.deepEqual(result.lines[0].pv, ['27x20x11x4', '15-18'])
      await assert.rejects(
        manager.search(checkers(), () => {}),
        /Regicide rejected the position: illegal move 9-14/
      )
    } finally {
      await done()
    }
  }
)

test(
  'strength, options and the endgame database folder reach Regicide',
  { skip: process.platform === 'win32' },
  async () => {
    const database = await mkdtemp(join(tmpdir(), 'plyhouse-egdb-'))
    const { manager, fake, storage, done } = await setup(
      { default: { lines: [info(1, 0, '11-15')], bestmove: '11-15' } },
      { Threads: 2, Hash: 128, 'Endgame database': database }
    )
    try {
      await manager.search(checkers({ moveTime: 800, elo: 1000 }), () => {})
      const commands = await fake.commands()
      assert.deepEqual(commands.slice(0, 4), [
        'set threads 2',
        'set hash 128',
        `set egdb ${database}`,
        'set book off'
      ])
      assert.ok(commands.includes('go movetime 800 nodes 838 depth 4'))
      await storage.updateEngine({
        ...storage.engine('regicide'),
        options: { 'Endgame database': join(database, 'missing') }
      })
      await assert.rejects(
        manager.search(checkers(), () => {}),
        /endgame database folder .*missing does not exist/
      )
      const inspected = await manager.inspect(storage.engine('regicide'))
      assert.deepEqual(
        inspected.availableOptions?.map((option) => option.name),
        ['Threads', 'Hash', 'Endgame database']
      )
      assert.deepEqual(inspected.games, ['checkers'])
    } finally {
      await done()
      await rm(database, { recursive: true, force: true })
    }
  }
)

test('a missing Regicide build is reported as unavailable with the command that builds it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-regicide-missing-'))
  const missing = join(directory, 'nothing', 'regicide')
  const storage = new Storage(directory, (profile) => manager.availability(profile))
  const manager = new EngineManager(storage, stockfishPath, undefined, missing)
  try {
    await storage.initialize()
    const engines = (await storage.bootstrap()).engines
    const regicide = engines.find((engine) => engine.id === 'regicide')!
    assert.equal(regicide.name, 'Regicide')
    assert.deepEqual(regicide.games, ['checkers'])
    assert.match(regicide.unavailable ?? '', /npm run build:regicide/)
    assert.ok(engines.filter((engine) => engine.id !== 'regicide').every((e) => !e.unavailable))
    await assert.rejects(
      manager.search(checkers(), () => {}),
      /npm run build:regicide/
    )
    await assert.rejects(manager.inspect(regicide), /npm run build:regicide/)
    assert.throws(() => storage.removeEngine('regicide'), /Bundled engines cannot be removed/)
  } finally {
    manager.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})

test('review searches and wrong-game engines are rejected for checkers', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-regicide-reject-'))
  const storage = new Storage(directory)
  await storage.initialize()
  const manager = new EngineManager(storage, stockfishPath, undefined, join(directory, 'none'))
  try {
    await assert.rejects(
      manager.search(checkers({ engineId: 'stockfish' }), () => {}),
      /Stockfish 19 does not play checkers/
    )
    await assert.rejects(
      manager.search(
        {
          id: 'chess',
          engineId: 'regicide',
          channel: 'live',
          fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
          depth: 6,
          multiPV: 1
        },
        () => {}
      ),
      /Regicide does not play chess/
    )
    await assert.rejects(
      manager.search(checkers({ channel: 'review' }), () => {}),
      /Use the game review action/
    )
    // A checkers review needs the checkers engine, here not built; a chess engine id falls back
    // to Regicide rather than running Stockfish on a checkers game.
    for (const engineId of ['regicide', 'stockfish'])
      await assert.rejects(
        manager.review(
          {
            id: 'checkers-review',
            game: GAMES.checkers.play(GAMES.checkers.createGame(), '11-15'),
            engineId,
            depth: 6,
            rating: 1500
          },
          () => {}
        ),
        /npm run build:regicide/
      )
  } finally {
    manager.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})

test(
  'a checkers review searches each position on its own, without the book and your settings',
  { skip: process.platform === 'win32' },
  async () => {
    const after = (moves: string[]): string =>
      moves.length ? `${START_FEN} moves ${moves.join(' ')}` : START_FEN
    const scenarios = {
      // Black to move, Black's scores: level, then White blunders 23-19 for a man, then Black's
      // 8-11 keeps most of it while the search preferred 9-14.
      [after([])]: { lines: [info(6, 20, '11-15 23-19')], bestmove: '11-15' },
      [after(['11-15'])]: { lines: [info(6, 10, '22-18 15x22')], bestmove: '22-18' },
      [after(['11-15', '23-19'])]: { lines: [info(6, 120, '9-14 22-18')], bestmove: '9-14' },
      [after(['11-15', '23-19', '8-11'])]: { lines: [info(6, -110, '22-18')], bestmove: '22-18' },
      // Black's other first moves are as good.
      default: { lines: [info(6, -20, '24-20')], bestmove: '24-20' }
    }
    const { manager, fake, done } = await setup(scenarios, { Threads: 8, Hash: 1024 })
    try {
      let game = GAMES.checkers.createGame()
      for (const move of ['11-15', '23-19', '8-11']) game = GAMES.checkers.play(game, move)
      const progress: [number, string | undefined][] = []
      const report = await manager.review(
        { id: 'fake-review', game, engineId: 'regicide', depth: 6, rating: 1500 },
        (update) => progress.push([update.completed, update.move?.classification])
      )
      assert.deepEqual(progress, [
        [0, undefined],
        [1, 'best'],
        [2, 'blunder'],
        [3, 'excellent']
      ])
      assert.deepEqual(
        report.moves.map((move) => [move.before.cp, move.after.cp, move.bestMove]),
        [
          [-20, 10, '11-15'],
          [10, -120, '22-18'],
          [-120, -110, '9-14']
        ]
      )
      assert.equal(report.game, 'checkers')
      assert.equal(report.engineId, 'regicide')
      assert.equal(report.engineName, 'Regicide')
      assert.equal(report.blackAccuracy! > report.whiteAccuracy!, true)
      const commands = await fake.commands()
      // It asks the book about the first three moves, then turns it off.
      const start = commands.indexOf('set avoid 0') - 2
      assert.deepEqual(
        commands.slice(0, start).filter((command) => command.startsWith('go')),
        ['go depth 1', 'go depth 1', 'go depth 1']
      )
      assert.deepEqual(commands.slice(start, start + 7), [
        'set threads 1',
        'set hash 64',
        'set avoid 0',
        'set book off',
        'newgame',
        `position fen ${START_FEN}`,
        'go depth 6'
      ])
      const searches = commands.slice(start)
      // One search per position. Before the first move could be Great, a glance at the others.
      const depths = (depth: number): number =>
        searches.filter((command) => command === `go depth ${depth}`).length
      assert.deepEqual([depths(6), depths(2)], [4, legalMoves(startPosition()).length - 1 + 1])
      assert.equal(
        searches.filter((command) => command === 'newgame').length,
        searches.filter((command) => command.startsWith('go')).length
      )
      const pids = await fake.pids()
      assert.equal(pids.length, 1)
      await until(() => !alive(pids[0]))
    } finally {
      await done()
    }
  }
)

test(
  'cancelling a checkers review kills its engines and rejects the review',
  { skip: process.platform === 'win32' },
  async () => {
    const { manager, fake, done } = await setup(
      {
        [START_FEN]: { lines: [info(6, 20, '11-15 23-19')], bestmove: '11-15' },
        // The searches after the first move never end: the one of the book and the one of the review.
        default: { lines: [info(1, 0, '22-18')], delayMs: 20 }
      },
      undefined,
      2
    )
    try {
      const game = GAMES.checkers.play(GAMES.checkers.createGame(), '11-15')
      const review = manager
        .review(
          { id: 'cancelled-review', game, engineId: 'regicide', depth: 6, rating: 1500 },
          () => {}
        )
        .then(
          () => 'resolved',
          (error: Error) => error.message
        )
      // Wait until both engines are at a search that never ends.
      const started = Date.now()
      while ((await fake.commands()).filter((command) => command.startsWith('go')).length < 3) {
        if (Date.now() - started > 3000) throw new Error('The searches never started.')
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      manager.cancelReview('cancelled-review')
      assert.match(await review, /cancelled/)
      const pids = await fake.pids()
      assert.equal(pids.length, 2)
      await until(() => pids.every((pid) => !alive(pid)))
    } finally {
      await done()
    }
  }
)

const realBinary = defaultRegicidePath()

test(
  'the real Regicide build analyses, plays, finds a forced win and stops when cancelled',
  {
    skip: existsSync(realBinary)
      ? false
      : `no Regicide build at ${realBinary}; run "npm run build:regicide"`,
    timeout: 30000
  },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plyhouse-regicide-real-'))
    await mkdir(directory, { recursive: true })
    const storage = new Storage(directory)
    await storage.initialize()
    const manager = new EngineManager(storage, stockfishPath, undefined, realBinary)
    try {
      const inspected = await manager.inspect(storage.engine('regicide'))
      assert.equal(inspected.name, 'Regicide')

      const start = startPosition()
      const opening = await manager.search(checkers({ depth: 6 }), () => {})
      assert.ok(legalMoves(start).some((move) => move.text === opening.bestMove))
      assert.equal(opening.lines[0].depth, 6)
      assert.ok(Math.abs(opening.lines[0].cp) < 300)
      assert.ok(legalMoves(start).some((move) => move.text === opening.lines[0].pv[0]))

      const win = await manager.search(checkers({ fen: 'W:W27,28:B12', depth: 8 }), () => {})
      assert.ok(win.lines[0].mate !== null && win.lines[0].mate > 0, JSON.stringify(win.lines))
      assert.ok(win.lines[0].cp > 99000)
      const lost = await manager.search(checkers({ fen: 'B:W27,28:B12', depth: 8 }), () => {})
      assert.ok(lost.lines[0].mate !== null && lost.lines[0].mate > 0, JSON.stringify(lost.lines))

      const weak = await manager.search(checkers({ moveTime: 800, elo: 400 }), () => {})
      assert.ok(legalMoves(start).some((move) => move.text === weak.bestMove))

      let depth = 0
      const live = manager
        .search(checkers({ channel: 'live', depth: 14 }), (update) => {
          depth = Math.max(depth, update.line.depth)
        })
        .then(
          () => 'resolved',
          (error: Error) => error.message
        )
      await until(() => depth >= 10, 10000)
      manager.cancel('live')
      assert.match(await live, /Search cancelled/)
    } finally {
      manager.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  }
)
