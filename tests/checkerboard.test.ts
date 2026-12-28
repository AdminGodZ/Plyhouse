import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { checkerBoardHostPath } from '../src/main/bundled-engines'
import {
  boardText,
  engineMove,
  engineScore,
  gameHistory,
  parseStatus,
  scoreSide
} from '../src/main/checkerboard'
import {
  checkEngineFile,
  engineFileProblem,
  readEngineFile,
  type EngineFile
} from '../src/main/engine-file'
import { EngineManager, defaultRegicidePath } from '../src/main/engines'
import { Storage } from '../src/main/storage'
import { messageOf } from '../src/renderer/src/lib/requests'
import { hasLevels } from '../src/shared/games'
import { START_FEN, applyMove, parseFen, toFen } from '../src/shared/games/checkers'
import type { EngineLine, EngineProfile, SearchRequest } from '../src/shared/types'

const start = parseFen(START_FEN)

test("the status lines of CheckerBoard's engines are read", () => {
  assert.deepEqual(
    parseStatus('value=-116, depth 29/26.1/45, 2.0s, 8778 kN/s, pv 6-10 29-25 10x19'),
    { depth: 29, score: -116, nps: 8778000, nodes: 17556000, moves: ['6-10', '29-25', '10x19'] }
  )
  assert.deepEqual(
    parseStatus(
      'best:  8-11 depth 15/32 nodes 6174645 value 434 time 0.57s 10924kN/s db 7 pv:  8-11 22x 2 10-15 '
    ),
    { depth: 15, score: 434, nps: 10924000, nodes: 6174645, moves: ['8-11', '22x2', '10-15'] }
  )
  assert.deepEqual(
    parseStatus(
      ':-D  Eval: 393  Depth: 18/33 (0/7)  Move: 9-14   Time: 0.60s   Speed 2110 KN/s   Nodes: 1.26 Mn (db: 7 n) 9-14  22-17  6x13  '
    ),
    { depth: 18, score: 393, nps: 2110000, nodes: 1260000, moves: ['9-14', '22-17', '6x13'] }
  )
  // Without a line of moves there is still the best one. A negative number may lack its sign.
  assert.deepEqual(
    parseStatus('best:25-22 time 0.84, depth 12, value 4294966915  nodes 6539236, gms 12'),
    { depth: 12, score: -381, nps: 0, nodes: 6539236, moves: ['25-22'] }
  )
  assert.equal(parseStatus('forced capture'), null)
  assert.equal(parseStatus('book move 11-15'), null)
})

test("an engine's scores become White's, whoever they are for", () => {
  assert.deepEqual(engineScore(50, 'black', 'mover'), { cp: -50, mate: null })
  assert.deepEqual(engineScore(50, 'white', 'mover'), { cp: 50, mate: null })
  assert.deepEqual(engineScore(50, 'white', 'black'), { cp: -50, mate: null })
  assert.deepEqual(engineScore(50, 'black', 'white'), { cp: 50, mate: null })
  assert.deepEqual(engineScore(0, 'black', 'mover'), { cp: 0, mate: null })
  assert.deepEqual(engineScore(-2000, 'black', 'mover'), {
    cp: 99999,
    mate: 1,
    proof: 'database'
  })
  // From a position that Black wins and one that White wins, each with the winner to move.
  assert.equal(scoreSide(300, 300), 'mover')
  assert.equal(scoreSide(300, -300), 'black')
  assert.equal(scoreSide(-300, 300), 'white')
  assert.equal(scoreSide(0, 0), 'mover')
})

test('the move of an engine is the one that leads to its board', () => {
  assert.equal(boardText(start), 'bbbbbbbbbbbb........wwwwwwwwwwww')
  const after = boardText(applyMove(start, '11-15'))
  assert.equal(engineMove(start, after, 0, 0, [])?.text, '11-15')
  // Or the one it describes, if it left the board alone.
  assert.equal(engineMove(start, boardText(start), 9, 14, [])?.text, '9-14')
  assert.equal(engineMove(start, boardText(start), 9, 18, []), null)
  assert.equal(engineMove(start, 'b'.padEnd(32, '.'), 9, 14, []), null)
  // Two captures from 27 to 4: only the pieces they take tell them apart.
  const two = parseFen('W:W27,K32:B8,15,16,23,24')
  const captures = ['27x18x11x4', '27x20x11x4'].map((text) =>
    engineMove(two, boardText(applyMove(two, text)), 4, 4, [])
  )
  assert.deepEqual(
    captures.map((move) => move?.text),
    ['27x18x11x4', '27x20x11x4']
  )
  assert.equal(engineMove(two, boardText(two), 27, 4, [8, 16, 24])?.text, '27x20x11x4')
})

test('an engine hears about the king moves since the last capture or man move', () => {
  assert.equal(gameHistory({ fen: START_FEN }), `set gamehist ${START_FEN}`)
  const initialFen = 'B:WK30,31:BK1,2'
  const moves = ['1-6', '30-25', '6-1']
  assert.equal(
    gameHistory({ fen: '', history: { initialFen, moves } }),
    `set gamehist ${initialFen} 1-6 30-25 6-1`
  )
  assert.equal(
    gameHistory({ fen: '', history: { initialFen, moves: [...moves, '31-27', '1-6'] } }),
    'set gamehist B:WK25,27:BK1,2 1-6'
  )
})

test('a long game fits into the command that engines have room for', () => {
  // Two kings of each side wander between the same squares.
  const initialFen = 'B:WK29,K30:BK1,K2'
  const round = ['1-5', '30-26', '5-1', '26-30']
  const moves = Array.from({ length: 78 }, (_, ply) => round[ply % 4])
  const command = gameHistory({ fen: '', history: { initialFen, moves } })
  assert.ok(command.length <= 255 && command.length > 240, String(command.length))
  // What is left still leads from its position to the one on the board.
  const [fen, ...left] = command.slice('set gamehist '.length).split(' ')
  const play = (from: string, played: string[]): string =>
    toFen(played.reduce((position, move) => applyMove(position, move), parseFen(from)))
  assert.deepEqual(left, moves.slice(-left.length))
  assert.equal(play(fen, left), play(initialFen, moves))
})

test('an engine for another system or processor is refused with a hint', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-engine-file-'))
  const file = async (name: string, bytes: Buffer): Promise<string> => {
    await writeFile(join(directory, name), bytes)
    return join(directory, name)
  }
  const windows = (machine: number, library: boolean): Buffer => {
    const bytes = Buffer.alloc(200)
    bytes.write('MZ')
    bytes.writeUInt32LE(100, 60)
    bytes.write('PE', 100)
    bytes.writeUInt16LE(machine, 104)
    bytes.writeUInt16LE(library ? 0x2022 : 0x22, 122)
    return bytes
  }
  const mac = Buffer.alloc(64)
  mac.writeUInt32LE(0xfeedfacf, 0)
  mac.writeUInt32LE(0x100000c, 4)
  mac.writeUInt32LE(6, 12)
  const both = Buffer.alloc(300)
  both.writeUInt32BE(0xcafebabe, 0)
  both.writeUInt32BE(2, 4)
  both.writeUInt32BE(100, 16)
  both.writeUInt32BE(200, 36)
  mac.copy(both, 100)
  mac.copy(both, 200)
  both.writeUInt32LE(0x1000007, 204)
  const linux = Buffer.alloc(64)
  linux.writeUInt32BE(0x7f454c46, 0)
  linux.writeUInt16LE(3, 16)
  linux.writeUInt16LE(0x3e, 18)
  try {
    const paths = {
      old: await file('KingsRow.dll', windows(0x14c, true)),
      dll: await file('KingsRow64.dll', windows(0x8664, true)),
      exe: await file('stockfish.exe', windows(0x14c, false)),
      dylib: await file('cake.dylib', mac),
      both: await file('both.dylib', both),
      so: await file('cake.so', linux),
      program: await file('stockfish', linux),
      script: await file('script', Buffer.from('#!/bin/sh\n'))
    }
    const read = Object.fromEntries(
      Object.entries(paths).map(([key, path]) => [key, readEngineFile(path)])
    ) as Record<keyof typeof paths, EngineFile>
    assert.deepEqual(read, {
      old: { library: true, system: 'win32', archs: ['ia32'] },
      dll: { library: true, system: 'win32', archs: ['x64'] },
      exe: { library: false, system: 'win32', archs: ['ia32'] },
      dylib: { library: true, system: 'darwin', archs: ['arm64'] },
      both: { library: true, system: 'darwin', archs: ['arm64', 'x64'] },
      so: { library: true, system: 'linux', archs: ['x64'] },
      program: { library: false, system: 'linux', archs: ['x64'] },
      script: { library: false, archs: [] }
    })
    const problem = (key: keyof typeof paths, platform: NodeJS.Platform, arch: string): string =>
      engineFileProblem(paths[key], read[key], platform, arch) ?? ''
    assert.match(problem('dll', 'darwin', 'arm64'), /KingsRow64\.dll is made for Windows.*the Mac/)
    assert.match(problem('old', 'win32', 'x64'), /32-bit engine\. Choose its 64-bit file/)
    assert.match(problem('dylib', 'darwin', 'x64'), /another kind of processor/)
    for (const [key, platform, arch] of [
      ['dll', 'win32', 'x64'],
      // Windows runs older programs itself.
      ['exe', 'win32', 'x64'],
      ['both', 'darwin', 'x64'],
      ['so', 'linux', 'x64'],
      ['script', 'darwin', 'arm64']
    ] as const)
      assert.equal(problem(key, platform, arch), '')
    assert.throws(() => checkEngineFile(join(directory, 'gone.dll')), /gone\.dll is no longer in /)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test("an error is shown without Electron's words before it", () => {
  assert.equal(
    messageOf(
      new Error(
        "Error invoking remote method 'plyhouse:add-engine': Error: cake.dll cannot be read."
      )
    ),
    'cake.dll cannot be read.'
  )
  assert.equal(messageOf('Out of time'), 'Out of time')
})

// ---- The real program, with the small engine that is built for its tests ---------------------------

const host = checkerBoardHostPath(defaultRegicidePath())
const engineFile = resolve(
  'node_modules/.cache/regicide',
  `host-${process.platform}-${process.arch}`,
  process.platform === 'win32' ? 'test-engine.dll' : 'test-engine.so'
)
const skip =
  existsSync(host) && existsSync(engineFile) ? false : 'Run "npm run build:regicide" first.'

function request(overrides: Partial<SearchRequest> = {}): SearchRequest {
  return {
    id: 'own-search',
    engineId: 'own',
    game: 'checkers',
    channel: 'live',
    fen: START_FEN,
    depth: 6,
    multiPV: 1,
    ...overrides
  }
}

async function withEngine(
  run: (manager: EngineManager, profile: EngineProfile, storage: Storage) => Promise<void>
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-checkerboard-'))
  const storage = new Storage(join(directory, 'library'))
  await storage.initialize()
  const manager = new EngineManager(storage, 'unused')
  try {
    const profile = await manager.inspect({
      id: 'own',
      name: 'test-engine',
      path: engineFile,
      bundled: false,
      games: ['checkers'],
      options: {}
    })
    await storage.updateEngine(profile)
    await run(manager, profile, storage)
  } finally {
    manager.dispose()
    await rm(directory, { recursive: true, force: true })
  }
}

test('your own checkers engine says its name, its options and how it scores', { skip }, () =>
  withEngine(async (manager, profile) => {
    assert.equal(profile.name, 'Test Engine 1.0')
    assert.equal(profile.scoreSide, 'black')
    assert.equal(hasLevels(profile), false)
    assert.deepEqual(
      profile.availableOptions?.map((option) => [option.name, option.default]),
      [['Hash', '64']]
    )
    await assert.rejects(
      manager.inspect({ ...profile, path: join(engineFile, '..', 'gone.dll') }),
      /gone\.dll is no longer in /
    )
  })
)

test(
  'a program that is no checkers engine is refused',
  { skip: skip || process.platform === 'win32' },
  () =>
    withEngine(async (manager, profile) => {
      await assert.rejects(
        manager.inspect({ ...profile, path: '/bin/ls' }),
        /ls is neither an engine for CheckerBoard nor a Regicide/
      )
    })
)

test('your own checkers engine analyzes and plays', { skip }, () =>
  withEngine(async (manager) => {
    const updates: EngineLine[] = []
    const live = await manager.search(request(), ({ line }) => updates.push(line))
    assert.deepEqual([live.bestMove, live.engineName], ['12-16', 'Test Engine 1.0'])
    assert.ok(live.lines[0].depth >= 6 && updates.length > 0)
    // Its scores are Black's. White is a man up here.
    const white = await manager.search(
      request({ fen: 'W:W21,22,23:B1,2', depth: 2 }),
      () => undefined
    )
    assert.equal(white.lines[0].cp, 100)
    // It would capture, if it knew how. Plyhouse plays an only move itself and looks behind it.
    const forced = await manager.search(
      request({ fen: 'B:W18,25,30,31:B14,1,2,3', depth: 2 }),
      () => undefined
    )
    assert.deepEqual(forced.lines[0].pv.slice(0, 2), ['14x23', '25-21'])
    const started = performance.now()
    const move = await manager.search(
      request({ channel: 'play', moveTime: 300, depth: 30 }),
      () => undefined
    )
    assert.equal(move.bestMove, '12-16')
    assert.ok(performance.now() - started > 250)
  })
)

test('a new position takes over from a search without end, in the same engine', { skip }, () =>
  withEngine(async (manager) => {
    let begun = (): void => undefined
    const running = new Promise<void>((resolve) => (begun = resolve))
    const endless = manager.search(request({ depth: 0 }), () => begun())
    const cancelled = assert.rejects(endless, /Search cancelled/)
    await running
    const next = toFen(applyMove(start, '9-14'))
    const result = await manager.search(
      request({ id: 'next', fen: next, history: { initialFen: START_FEN, moves: ['9-14'] } }),
      () => undefined
    )
    await cancelled
    applyMove(parseFen(next), result.bestMove)
  })
)

test('in a match both engines keep running between their moves', { skip }, () =>
  withEngine(async (manager, profile, storage) => {
    const { channels, parked } = manager as unknown as {
      channels: Map<string, { engine: { processId(): number } }>
      parked: unknown
    }
    assert.equal(parked, null)
    const seen = { own: new Set<number>(), regicide: new Set<number>() }
    const moves: string[] = []
    let position = start
    for (let ply = 0; ply < 6; ply++) {
      const engineId = ply % 2 ? 'regicide' : 'own'
      const result = await manager
        .search(
          request({
            engineId,
            channel: 'play',
            fen: toFen(position),
            moveTime: 50,
            history: { initialFen: START_FEN, moves }
          }),
          () => undefined
        )
        .catch((error: Error) => {
          // The small engine cannot capture.
          assert.match(error.message, /illegal move/)
          return undefined
        })
      if (!result) break
      seen[engineId].add(channels.get('play')!.engine.processId())
      moves.push(result.bestMove)
      position = applyMove(position, result.bestMove)
    }
    assert.ok(moves.length >= 3)
    assert.deepEqual([seen.own.size, seen.regicide.size], [1, 1])
    // Removing the engine makes Regicide the one for checkers again.
    await storage.savePreferences({
      ...(await storage.bootstrap()).preferences,
      checkersEngineId: profile.id
    })
    await storage.removeEngine(profile.id)
    assert.equal((await storage.bootstrap()).preferences.checkersEngineId, 'regicide')
  })
)
