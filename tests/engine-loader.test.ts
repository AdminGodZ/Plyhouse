import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { engineTransport } from '../src/main/uci'

const loader = resolve('out/main/engine-loader.js')
const engines = resolve('node_modules/stockfish/bin')

/** Searches one position; `loads` are the sizes of the programs the engine process compiled. */
async function run(
  engine: string,
  directory: string,
  withLoader: boolean,
  threads = 1
): Promise<{ loads: number[]; answer: string[] }> {
  const spy = join(directory, 'spy.cjs')
  await writeFile(
    spy,
    `const instantiate = WebAssembly.instantiate
     WebAssembly.instantiate = (bytes, imports) => {
       console.log('load ' + bytes.byteLength)
       return instantiate(bytes, imports)
     }`
  )
  const child = spawn(process.execPath, ['-r', spy, ...(withLoader ? ['-r', loader] : []), engine])
  const loads: number[] = []
  const answer: string[] = []
  for (const command of [
    'uci',
    'setoption name MultiPV value 3',
    `setoption name Threads value ${threads}`,
    'position startpos',
    'go depth 10'
  ])
    child.stdin.write(command + '\n')
  for await (const line of createInterface({ input: child.stdout })) {
    if (line.startsWith('load ')) loads.push(Number(line.slice(5)))
    // Everything but the times: scores, node counts and lines.
    else if (line.startsWith('info depth')) answer.push(line.replace(/ (nps|time) \d+/g, ''))
    else if (line.startsWith('bestmove')) {
      answer.push(line)
      break
    }
  }
  child.stdin.end('quit\n')
  return { loads, answer }
}

for (const name of ['stockfish-19.js', 'stockfish-19-lite.js'])
  test(`the loader keeps ${name}'s network out of the program and changes no search`, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'plyhouse-loader-'))
    try {
      const engine = join(engines, name)
      const [plain, loaded] = await Promise.all([
        run(engine, directory, false),
        run(engine, directory, true)
      ])
      assert.deepEqual(plain.loads, [(await stat(engine.replace(/js$/, 'wasm'))).size])
      assert.equal(loaded.loads.length, 1, 'It did not fall back to loading the whole file.')
      assert.ok(loaded.loads[0] < 1_500_000, `The program is ${loaded.loads[0]} bytes.`)
      assert.ok(plain.answer.length > 10)
      assert.deepEqual(loaded.answer, plain.answer)
      // Every thread runs the same program, without the network.
      const threaded = await run(engine, directory, true, 2)
      assert.deepEqual(threaded.loads, loaded.loads)
      assert.match(threaded.answer.at(-1)!, /^bestmove [a-h][1-8][a-h][1-8]/)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

test('a file the loader does not know is loaded as usual', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-loader-'))
  try {
    // One passive data segment ("ok"), which an engine never has: (memory (export "m") 1) (data "ok")
    const program = Buffer.from(
      '0061736d010000000503010001070501016d02000b0501010 26f6b'.replace(' ', ''),
      'hex'
    )
    await writeFile(join(directory, 'engine.wasm'), program)
    await writeFile(
      join(directory, 'engine.js'),
      `const bytes = require('node:fs').readFileSync(__dirname + '/engine.wasm')
       WebAssembly.instantiate(bytes).then((r) => console.log('bestmove ' + Object.keys(r.instance.exports)))`
    )
    const { loads, answer } = await run(join(directory, 'engine.js'), directory, true)
    assert.equal(loads.at(-1), program.length)
    assert.deepEqual(answer, ['bestmove m'])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('bundled engines start with the loader where the app ships it, custom engines never', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'plyhouse-loader-'))
  try {
    const bundled = { id: 'stockfish', name: 'Stockfish', bundled: true, options: {} }
    const engine = join(directory, 'stockfish-19.js')
    assert.deepEqual(engineTransport(bundled, engine).execArgv, [])
    await writeFile(join(directory, 'loader.js'), await readFile(loader))
    assert.deepEqual(engineTransport(bundled, engine).execArgv, [
      '-r',
      join(directory, 'loader.js')
    ])
    assert.deepEqual(engineTransport(bundled, engine).args, [engine])
    const custom = { ...bundled, bundled: false, path: '/usr/bin/engine' }
    assert.deepEqual(engineTransport(custom, engine).execArgv, [])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
