/**
 * Keeps Plyhouse fast. Measures the built app of this folder and compares it with the built app of
 * another folder on the same computer, in turns, so a busy moment hits both. Fails if anything got
 * slower, heavier or bigger. Without another folder it only prints the numbers.
 *
 *   npm run test:performance -- ../reference
 */
import { execFileSync } from 'node:child_process'
import { appendFile, cp, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { Chess } from 'chess.js'
import { _electron, type CDPSession, type ElectronApplication, type Page } from 'playwright-core'
import type { PlyhouseAPI } from '../src/shared/types'
import { median, table, worse, type MetricId, type Samples } from './performance-metrics'

const GAME =
  '1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 *'
/** As few as give a steady middle value, and as many again when something looks worse. */
const ROUNDS = 3
const MOST_ROUNDS = 6

type Bridge = { api: PlyhouseAPI }
interface Checkout {
  folder: string
  /** A library with 300 studies, copied for every start. */
  library: string
  /** Writes the index of a library, as a start does. */
  index: (library: string) => Promise<void>
  samples: Samples
}
interface Running {
  app: ElectronApplication
  page: Page
  cdp: CDPSession
}

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))
const source = <T>(folder: string, file: string): Promise<T> =>
  import(pathToFileURL(join(folder, file)).href) as Promise<T>

/** The same legal moves every time, with a side line after every fourth move. */
function largeStudy(plies: number, sideLine: number): string {
  const play = (board: Chess, seed: number): string => {
    const moves = board.moves()
    const quiet = moves.filter((move) => !/[x#=+]/.test(move))
    const choice = quiet.length ? quiet : moves
    return choice[(seed * 7) % choice.length]
  }
  const board = new Chess()
  const text: string[] = []
  const number = (ply: number): string => `${(ply >> 1) + 1}.${ply % 2 ? '..' : ''}`
  for (let ply = 0; ply < plies && !board.isGameOver(); ply++) {
    const side = new Chess(board.fen())
    const move = play(board, ply)
    text.push(number(ply), move)
    board.move(move)
    if (ply % 4) continue
    const line: string[] = []
    for (let i = 0; i < sideLine && !side.isGameOver(); i++) {
      const reply = i ? play(side, ply + i) : side.moves().find((other) => other !== move)
      if (!reply) break
      line.push(number(ply + i), reply)
      side.move(reply)
    }
    if (line.length) text.push(`(${line.join(' ')})`)
  }
  return `${text.join(' ')} *`
}

async function prepare(folder: string): Promise<Checkout> {
  const library = await mkdtemp(join(tmpdir(), 'plyhouse-performance-'))
  const { Storage } = await source<typeof import('../src/main/storage')>(
    folder,
    'src/main/storage.ts'
  )
  const { importPgn } = await source<typeof import('../src/shared/game')>(
    folder,
    'src/shared/game.ts'
  )
  const storage = new Storage(join(library, 'library'))
  const { preferences } = await storage.initialize().then(() => storage.bootstrap())
  await storage.savePreferences({ ...preferences, depth: 12 })
  for (let i = 0; i < 300; i++) await storage.saveGame(importPgn(GAME))
  const index = (library: string): Promise<void> =>
    new Storage(join(library, 'library')).initialize()
  return { folder, library, index, samples: {} }
}

/** Once in a while, Electron's connection for tests dies before the window is there. */
async function launch(checkout: Checkout, library: string, again = true): Promise<Running> {
  const env = { ...process.env, PLYHOUSE_USER_DATA: library } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  // Each version with its own Electron. Playwright would take this folder's for both.
  const executablePath = createRequire(join(resolve(checkout.folder), 'package.json'))(
    'electron'
  ) as string
  const start = performance.now()
  const app = await _electron.launch({ executablePath, args: ['.'], cwd: checkout.folder, env })
  try {
    const page = await app.firstWindow({ timeout: 15_000 })
    page.setDefaultTimeout(20_000)
    await page.getByRole('main', { name: 'Home' }).waitFor()
    add(checkout, 'start', performance.now() - start)
    // The TypeScript runner names functions with a helper that the page doesn't have.
    await page.evaluate('globalThis.__name = (value) => value')
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    return { app, page, cdp }
  } catch (error) {
    await close(app)
    if (!again) throw error
    console.warn(`Plyhouse did not open its window. Trying once more. ${error}`)
    return launch(checkout, library, false)
  }
}

async function close(app: ElectronApplication): Promise<void> {
  const child = app.process()
  const stuck = setTimeout(() => child.kill('SIGKILL'), 10_000)
  await app.close()
  clearTimeout(stuck)
}

async function withApp(
  checkout: Checkout,
  run: (running: Running) => Promise<void>
): Promise<void> {
  const library = await mkdtemp(join(tmpdir(), 'plyhouse-performance-run-'))
  await cp(checkout.library, library, { recursive: true })
  // People start with an index that knows every file. The copies have other times, so each needs its own.
  await checkout.index(library)
  const indexed = async (): Promise<number> =>
    (await stat(join(library, 'library', 'index.json'))).mtimeMs
  const written = await indexed()
  try {
    const running = await launch(checkout, library)
    await run(running).finally(() => close(running.app))
    if ((await indexed()) !== written) throw new Error('The start did not trust its index.')
  } finally {
    await rm(library, { recursive: true, force: true })
  }
}

function add({ samples }: Checkout, id: MetricId, value: number): void {
  ;(samples[id] ??= []).push(value)
}

/** Milliseconds that the window's main thread worked for each of `times` actions. */
async function work(
  { cdp }: Running,
  times: number,
  pause: number,
  act: (index: number) => Promise<unknown>
): Promise<number> {
  const busy = async (): Promise<number> => {
    const { metrics } = await cdp.send('Performance.getMetrics')
    return metrics.find(({ name }) => name === 'TaskDuration')!.value * 1000
  }
  const before = await busy()
  for (let i = 0; i < times; i++) {
    await act(i)
    await wait(pause)
  }
  return ((await busy()) - before) / times
}

async function pasteText(page: Page, text: string): Promise<void> {
  await page.evaluate((value) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', value)
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData, cancelable: true }))
  }, text)
}

/** The engines this app has started. */
function engines({ app }: Running): { command: string; memory: number }[] {
  const main = String(app.process().pid)
  return execFileSync('ps', ['-axo', 'ppid=,rss=,command='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(([parent, , ...command]) => parent === main && /stockfish/.test(command.join(' ')))
    .map(([, memory, ...command]) => ({ command: command.join(' '), memory: +memory / 1024 }))
}

const SCENARIOS: ((checkout: Checkout) => Promise<void>)[] = [
  async function screenshots(checkout) {
    await withApp(checkout, async ({ app, page }) => {
      await wait(500)
      const processes = await app.evaluate(({ app }) =>
        app.getAppMetrics().map(({ memory }) => memory.workingSetSize)
      )
      add(checkout, 'appMemory', processes.reduce((sum, size) => sum + size, 0) / 1024)
      for (const game of ['chess', 'checkers'] as const) {
        const file = game === 'chess' ? 'stream.png' : 'checkers-stream.png'
        const picture = (await readFile(join('tests/screenshots', file))).toString('base64')
        const runs: { total: number; freeze: number }[] = []
        // The first one also loads the reader, and opens the first board since the start.
        for (let i = 0; i < 4; i++)
          runs.push(
            await page.evaluate(async (base64) => {
              // Every study brings its own.
              const board = document.querySelector('.ph-board-size')
              const opened = (): boolean => document.querySelector('.ph-board-size') !== board
              const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
              const clipboardData = new DataTransfer()
              clipboardData.items.add(new File([bytes], 'image.png', { type: 'image/png' }))
              const start = performance.now()
              let last = start
              let freeze = 0
              const timer = setInterval(() => {
                const now = performance.now()
                freeze = Math.max(freeze, now - last)
                last = now
              })
              window.dispatchEvent(new ClipboardEvent('paste', { clipboardData, cancelable: true }))
              while (!opened() && performance.now() - start < 15_000)
                await new Promise((done) => setTimeout(done, 4))
              if (!opened()) throw new Error('The screenshot was not read.')
              const total = performance.now() - start
              await new Promise((done) => setTimeout(done, 150))
              clearInterval(timer)
              return { total, freeze }
            }, picture)
          )
        if (game === 'chess') add(checkout, 'firstFreeze', runs[0].freeze)
        add(checkout, `${game}Picture`, median(runs.slice(1).map(({ total }) => total)))
        add(checkout, `${game}Freeze`, median(runs.slice(1).map(({ freeze }) => freeze)))
      }
    })
  },
  async function study(checkout) {
    await withApp(checkout, async (running) => {
      const { page } = running
      await pasteText(page, largeStudy(200, 28))
      const live = page.getByRole('switch', { name: 'Live analysis' })
      await live.setChecked(false)
      await wait(700)
      add(checkout, 'step', await work(running, 25, 30, () => page.keyboard.press('ArrowRight')))
      // Every move is a button of the list.
      const shown = await page.locator('.ph-moves button').count()
      if (shown < 1500) throw new Error(`The large study has only ${shown} moves.`)
      await page.getByRole('textbox', { name: 'Note on this move' }).click()
      add(checkout, 'letter', await work(running, 25, 30, () => page.keyboard.press('a')))
    })
  },
  async function engine(checkout) {
    await withApp(checkout, async (running) => {
      const { app, page } = running
      await pasteText(page, GAME)
      await page.locator('.ph-eval').waitFor()
      await page.getByRole('switch', { name: 'Live analysis' }).setChecked(true)
      await wait(1500)
      add(checkout, 'engineMemory', Math.max(...engines(running).map(({ memory }) => memory)))
      add(
        checkout,
        'analysis',
        await work(running, 6, 700, () => page.keyboard.press('ArrowRight'))
      )
      const changes = await page.evaluate(async () => {
        const { api } = window as unknown as Bridge
        const engine = await api.inspectEngine('stockfish')
        const times: number[] = []
        for (const Hash of [64, 32, 64, 32, 64]) {
          const start = performance.now()
          await api.updateEngine({ ...engine, options: { ...engine.options, Hash } })
          times.push(performance.now() - start)
        }
        return times
      })
      add(checkout, 'setting', median(changes))
      const { importPgn } = await source<typeof import('../src/shared/game')>(
        checkout.folder,
        'src/shared/game.ts'
      )
      await page.getByRole('switch', { name: 'Live analysis' }).setChecked(false)
      await wait(300)
      add(
        checkout,
        'review',
        await page.evaluate(async (game) => {
          const { api } = window as unknown as Bridge
          const start = performance.now()
          await api.review({ id: 'speed', game, engineId: 'stockfish', depth: 10, rating: 1500 })
          return performance.now() - start
        }, importPgn(GAME))
      )
      // Unlimited analysis would go on for ever. The app says when nobody can see the window.
      await page.evaluate(async () => {
        const { api } = window as unknown as Bridge
        const { preferences } = await api.bootstrap()
        await api.savePreferences({ ...preferences, depth: 0 })
      })
      await page.reload()
      await page.getByRole('main', { name: 'Home' }).waitFor()
      await pasteText(page, GAME)
      await page.locator('.ph-eval').waitFor()
      await wait(1200)
      if (!engines(running).length) throw new Error('Unlimited analysis did not start.')
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].webContents.send('plyhouse:away', true)
      )
      await wait(1500)
      add(checkout, 'hiddenEngines', engines(running).length)
    })
  },
  async function evaluationBar(checkout) {
    await withApp(checkout, async ({ page }) => {
      // React tells its developer tools about every redraw. Text, because the TypeScript runner's
      // helper is missing in the new page.
      await page.addInitScript(`
        window.redraws = 0
        window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
          supportsFiber: true,
          inject: () => 1,
          onCommitFiberRoot: () => window.redraws++
        }`)
      await page.reload()
      await page.getByRole('main', { name: 'Home' }).waitFor()
      await pasteText(page, '1. f3 e5 2. g4 Qh4#')
      await page.getByRole('switch', { name: 'Live analysis' }).setChecked(false)
      for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
      await wait(1000)
      const redraws = async (): Promise<number> => Number(await page.evaluate('window.redraws'))
      const before = await redraws()
      await page.keyboard.press('ArrowRight')
      await wait(1500)
      const label = await page.locator('.ph-eval').getAttribute('aria-label')
      if (!label?.endsWith('0-1')) throw new Error(`The bar shows no mate: ${label}`)
      add(checkout, 'redraws', (await redraws()) - before)
    })
  },
  async function painting(checkout) {
    await withApp(checkout, async ({ page, cdp }) => {
      await pasteText(page, GAME)
      await page.getByRole('switch', { name: 'Live analysis' }).setChecked(false)
      await page.keyboard.press('Home')
      await wait(500)
      let painted = 0
      cdp.on('Tracing.dataCollected', ({ value }) => {
        painted += value.filter(({ name }) => (name as unknown) === 'RasterTask').length
      })
      await cdp.send('Tracing.start', { traceConfig: { includedCategories: ['cc'] } })
      for (let i = 0; i < 12; i++) {
        await page.keyboard.press('ArrowRight')
        await wait(60)
      }
      await wait(200)
      const complete = new Promise((done) => cdp.once('Tracing.tracingComplete', done))
      await cdp.send('Tracing.end')
      await complete
      if (!painted) throw new Error('Nothing was painted.')
      add(checkout, 'painted', painted)
    })
  },
  async function searchCheck(checkout) {
    const { validateSearch } = await source<typeof import('../src/shared/validation')>(
      checkout.folder,
      'src/shared/validation.ts'
    )
    const board = new Chess()
    const initialFen = board.fen()
    const moves: string[] = []
    const times: number[] = []
    for (const san of largeStudy(212, 0).split(' ')) {
      if (/^\d+\.|\*/.test(san)) continue
      const { from, to, promotion = '' } = board.move(san)
      moves.push(from + to + promotion)
      const request = {
        id: 'speed',
        engineId: 'stockfish',
        channel: 'live' as const,
        fen: board.fen(),
        depth: 10,
        multiPV: 1,
        history: { initialFen, moves: [...moves] }
      }
      const start = performance.now()
      validateSearch(request)
      if (moves.length > 200) times.push(performance.now() - start)
    }
    add(checkout, 'check', median(times))
  }
]

async function folderSize(folder: string, counts: (file: string) => boolean): Promise<number> {
  const files = await readdir(folder, { recursive: true })
  let size = 0
  for (const file of files.filter(counts)) {
    const info = await stat(join(folder, file))
    if (info.isFile()) size += info.size
  }
  return size / 1024
}

/** Packages hold `out/`, the modules in `dependencies` with their own ones, and the engines. */
async function sizes(checkout: Checkout): Promise<void> {
  const out = join(checkout.folder, 'out')
  const lock = JSON.parse(await readFile(join(checkout.folder, 'package-lock.json'), 'utf8')) as {
    packages: Record<string, { dev?: boolean; devOptional?: boolean; optional?: boolean }>
  }
  let size = await folderSize(out, () => true)
  for (const [folder, { dev, devOptional, optional }] of Object.entries(lock.packages))
    if (folder && !dev && !devOptional && !optional)
      size += await folderSize(
        join(checkout.folder, folder),
        (file) => !file.includes('node_modules')
      )
  add(checkout, 'size', size)
  add(
    checkout,
    'pageSize',
    await folderSize(join(out, 'renderer'), (file) => /\.(js|css)$/.test(file))
  )
}

async function main(): Promise<void> {
  const { positionals } = parseArgs({ allowPositionals: true })
  const current = await prepare(resolve('.'))
  const reference = positionals[0] ? await prepare(resolve(positionals[0])) : undefined
  const checkouts = reference ? [reference, current] : [current]
  try {
    for (const checkout of checkouts) await sizes(checkout)
    for (let round = 1; round <= MOST_ROUNDS; round++) {
      for (const scenario of SCENARIOS)
        for (const checkout of round % 2 ? checkouts : [...checkouts].reverse())
          try {
            await scenario(checkout)
          } catch (error) {
            // An older version can lack what is measured.
            if (checkout === current) throw error
            console.warn(`The reference cannot run "${scenario.name}": ${error}`)
          }
      console.log(`Round ${round} done.`)
      if (round >= ROUNDS && (!reference || !worse(reference.samples, current.samples).length))
        break
    }
    const result = table(reference?.samples, current.samples)
    console.log(`\n${result}\n`)
    if (process.env.GITHUB_STEP_SUMMARY)
      await appendFile(process.env.GITHUB_STEP_SUMMARY, `${result}\n`)
    if (reference && worse(reference.samples, current.samples).length) {
      console.error('Plyhouse got worse than the reference. Find out why instead of moving it.')
      process.exitCode = 1
    }
  } finally {
    for (const { library } of checkouts) await rm(library, { recursive: true, force: true })
  }
}

void main()
