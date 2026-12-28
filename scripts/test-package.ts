/**
 * Opens an installed Plyhouse and uses it: a chess game with Stockfish, a checkers game with
 * Regicide, a review of each and a position from a screenshot, then a restart to see that the
 * library was saved. The release workflow runs it on every system before it publishes the
 * installers.
 *
 *   node --import tsx scripts/test-package.ts <executable> [folder for screenshots]
 *
 * The app gets a library of its own, so yours stays untouched.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { _electron, type ElectronApplication, type Page } from 'playwright-core'
import { runsFromAppImage } from '../src/main/updates'

const CHESS = `[White "Ann"]
[Black "Ben"]
[Result "1-0"]

1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0`
const CHECKERS = `[GameType "21"]
[Result "*"]

1. 11-15 23-19 2. 8-11 22-17 3. 9-14 25-22 4. 6-9 17-13 5. 14-17 21x14 6. 9x18x25 29x22
7. 2-6 22-17 8. 11-16 26-22 *`
const MINUTE = 60_000

const [executable, folder = 'package-test'] = process.argv.slice(2)
if (!executable) throw new Error('Name the installed Plyhouse executable.')
const screenshots = resolve(folder)
let running: { app: ElectronApplication; page: Page } | undefined
const library = mkdtempSync(join(tmpdir(), 'plyhouse-package-'))
const { version } = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as { version: string }

async function open(
  executablePath = resolve(executable)
): Promise<{ app: ElectronApplication; page: Page; errors: string[] }> {
  const app = await _electron.launch({
    executablePath,
    env: { ...(process.env as Record<string, string>), PLYHOUSE_USER_DATA: library },
    // Otherwise, Playwright turns it off on Linux.
    chromiumSandbox: true,
    timeout: 2 * MINUTE
  })
  const page = await app.firstWindow({ timeout: 2 * MINUTE })
  running = { app, page }
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.getByRole('main', { name: 'Home' }).waitFor({ timeout: MINUTE })
  return { app, page, errors }
}

/** Pastes a game on Home, as people do, but without touching the computer's clipboard. */
async function paste(page: Page, text: string): Promise<void> {
  await page.evaluate((value) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', value)
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData, cancelable: true }))
  }, text)
}

/**
 * Pastes a picture of a stream, where the board fills a part of the screen. `line` is how the
 * engine's line starts, so an earlier position's analysis doesn't count.
 */
async function pasteScreenshot(
  page: Page,
  name: string,
  pieces: [square: string, piece: RegExp][],
  line: string
): Promise<void> {
  const picture = readFileSync(resolve('tests/screenshots', name)).toString('base64')
  const started = Date.now()
  await page.evaluate((base64) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([bytes], 'image.png', { type: 'image/png' }))
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData, cancelable: true }))
  }, picture)
  await page.getByRole('group', { name: 'Your screenshot' }).waitFor({ timeout: MINUTE })
  console.log(`  read in ${((Date.now() - started) / 1000).toFixed(1)} s`)
  await page.getByText('Black to move', { exact: true }).first().waitFor()
  for (const [square, piece] of pieces)
    assert.match(
      (await page.locator(`[data-square="${square}"]`).getAttribute('aria-label')) ?? '',
      piece
    )
  const analysis = page.getByRole('region', { name: 'Engine analysis' })
  await analysis
    .filter({ hasText: line })
    .getByText(/depth (1[4-9]|[2-9]\d)/)
    .waitFor({ timeout: 2 * MINUTE })
}

/** `next` starts the engine's line after `move`, so an earlier position's analysis doesn't count. */
async function study(
  page: Page,
  text: string,
  move: string,
  next: string,
  engine: RegExp
): Promise<void> {
  await paste(page, text)
  await page.getByRole('button', { name: move }).click()
  const started = Date.now()
  const analysis = page.getByRole('region', { name: 'Engine analysis' })
  await analysis.getByText(engine).waitFor({ timeout: MINUTE })
  await analysis
    .filter({ hasText: next })
    .getByText(/depth (1[4-9]|[2-9]\d)/)
    .waitFor({ timeout: 2 * MINUTE })
  console.log(`  depth 14 after ${((Date.now() - started) / 1000).toFixed(1)} s`)
  console.log(`  analysis: ${(await analysis.innerText()).replace(/\s+/g, ' ').slice(0, 160)}`)
  const review = page.getByRole('region', { name: 'Game review' })
  await review.getByRole('button', { name: 'Review game' }).click()
  await review.getByRole('button', { name: 'Review again' }).waitFor({ timeout: 4 * MINUTE })
  console.log(`  review: ${(await review.innerText()).replace(/\s+/g, ' ').slice(0, 160)}`)
}

/**
 * Starts Stockfish as the app does and returns the sizes of the programs it compiled. One small one
 * means that its network went straight into its memory (see src/main/engine-loader.ts).
 */
async function enginePrograms(runtime: string, engines: string): Promise<number[]> {
  const spy = join(library, 'spy.cjs')
  writeFileSync(
    spy,
    `const instantiate = WebAssembly.instantiate
     WebAssembly.instantiate = (bytes, imports) => {
       console.log('load ' + bytes.byteLength)
       return instantiate(bytes, imports)
     }`
  )
  const args = ['-r', spy, '-r', join(engines, 'loader.js'), join(engines, 'stockfish-19.js')]
  const engine = spawn(runtime, args, { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
  const programs: number[] = []
  engine.stdin.write('uci\n')
  for await (const line of createInterface({ input: engine.stdout })) {
    if (line.startsWith('load ')) programs.push(Number(line.slice(5)))
    else if (line === 'uciok') break
  }
  engine.stdin.end('quit\n')
  return programs
}

/** Starts the program that runs people's own checkers engines, with an engine that isn't there. */
function engineHost(engines: string): string {
  const suffix = process.platform === 'win32' ? '.exe' : ''
  const host = join(engines, 'regicide', `checkerboard-host${suffix}`)
  const { stdout, error } = spawnSync(host, [join(engines, 'missing.dll')], { encoding: 'utf8' })
  return error ? error.message : stdout.trim()
}

async function main(): Promise<void> {
  mkdirSync(screenshots, { recursive: true })
  let { app, page, errors } = await open()
  const about = await app.evaluate(({ app: it }) => ({
    version: it.getVersion(),
    packaged: it.isPackaged,
    system: `${process.platform}-${process.arch}`,
    runtime: process.execPath,
    mounted: process.env.APPDIR ?? '',
    sandboxOff: it.commandLine.hasSwitch('no-sandbox'),
    engines: `${process.resourcesPath}/engine`
  }))
  console.log(`Plyhouse ${about.version} on ${about.system}`)
  assert.deepEqual([about.version, about.packaged], [version, true])
  // The app only updates itself as an AppImage when it lies in the folder that the AppImage names.
  if (executable.endsWith('.AppImage'))
    assert.ok(runsFromAppImage({ APPIMAGE: executable, APPDIR: about.mounted }, about.runtime))
  // Ubuntu only lets the Debian package have a sandbox, which brings a rule for that.
  assert.equal(about.sandboxOff, executable.endsWith('.AppImage'))
  const programs = await enginePrograms(about.runtime, about.engines)
  assert.ok(programs.length === 1 && programs[0] < 1_500_000, `Programs: ${programs} bytes`)
  assert.match(engineHost(about.engines), /^error /)
  await page.screenshot({ path: join(screenshots, 'home.png') })

  await page.getByRole('button', { name: 'About Plyhouse' }).click()
  const window = page.getByRole('dialog', { name: 'Plyhouse', exact: true })
  await window.getByText(`Version ${version}`).waitFor({ timeout: MINUTE })
  const facts = (await window.getByRole('definition').allInnerTexts()).join(', ')
  console.log(`  ${facts.replace(/\s+/g, ' ')}`)
  assert.match(facts, /Stockfish 19, Regicide \(build [0-9a-f]{7}\), (Windows|macOS|Ubuntu) /)
  await page.screenshot({ path: join(screenshots, 'about.png') })
  await page.keyboard.press('Escape')
  await window.waitFor({ state: 'hidden' })

  console.log('Chess')
  await study(page, CHESS, 'Go to 3 white Qh5', '3… ', /Stockfish 19/)
  await page.screenshot({ path: join(screenshots, 'chess.png') })
  await page.getByRole('button', { name: 'Plyhouse home' }).click()

  console.log('Checkers')
  // Regicide plays the first moves from its opening book, without a search.
  await study(page, CHECKERS, 'Go to 8 white 26-22', '9. ', /Regicide/)
  await page.screenshot({ path: join(screenshots, 'checkers.png') })
  await page.getByRole('button', { name: 'Plyhouse home' }).click()
  await page.getByRole('main', { name: 'Home' }).waitFor()

  console.log('Screenshot')
  await pasteScreenshot(
    page,
    'stream.png',
    [
      ['g5', /white bishop/i],
      ['c3', /white knight/i],
      ['e7', /black queen/i]
    ],
    '1… '
  )
  await page.screenshot({ path: join(screenshots, 'screenshot.png') })
  await page.getByRole('button', { name: 'Plyhouse home' }).click()
  await page.getByRole('main', { name: 'Home' }).waitFor()
  await pasteScreenshot(
    page,
    'checkers-stream.png',
    [
      ['26', /black king/],
      ['4', /white king/],
      ['12', /white man/]
    ],
    '1. '
  )
  await page.screenshot({ path: join(screenshots, 'checkers-screenshot.png') })
  await page.getByRole('button', { name: 'Plyhouse home' }).click()
  await page.getByRole('main', { name: 'Home' }).waitFor()
  assert.deepEqual(errors, [])
  await app.close()

  console.log('Restart')
  // Windows also starts it as c:\…, which must not leave the window empty.
  const small = resolve(executable).replace(/^[A-Z]:/, (drive) => drive.toLowerCase())
  ;({ app, page, errors } = await open(small))
  for (const [game, saved] of [
    ['Chess', '2 chess studies'],
    ['Checkers', '2 checkers studies']
  ]) {
    await page.getByRole('group', { name: 'Game' }).getByRole('button', { name: game }).click()
    await page.getByText(saved).waitFor({ timeout: MINUTE })
  }
  assert.deepEqual(errors, [])
  await app.close()
  console.log('Both games, both engines, screenshots and the library work.')
}

main()
  .catch(async (error) => {
    console.error(error)
    process.exitCode = 1
    if (!running) return
    console.error(`On the screen: ${await running.page.innerText('body').catch(String)}`)
    await running.page.screenshot({ path: join(screenshots, 'failure.png') }).catch(() => {})
    // Without this, the open app would keep the test from ending.
    running.app.process().kill('SIGKILL')
  })
  .finally(() => rmSync(library, { recursive: true, force: true, maxRetries: 5 }))
