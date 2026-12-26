/**
 * Opens an installed Plyhouse and uses it: a chess game with Stockfish, a checkers game with
 * Regicide, a review of each, then a restart to see that the library was saved. The release
 * workflow runs it on every system before it publishes the installers.
 *
 *   node --import tsx scripts/test-package.ts <executable> [folder for screenshots]
 *
 * The app gets a library of its own, so yours stays untouched.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, type ElectronApplication, type Page } from 'playwright-core'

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

async function open(): Promise<{ app: ElectronApplication; page: Page; errors: string[] }> {
  const app = await _electron.launch({
    executablePath: resolve(executable),
    env: { ...(process.env as Record<string, string>), PLYHOUSE_USER_DATA: library },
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
  await page
    .getByRole('button', { name: 'Evaluation over the game, select a move' })
    .waitFor({ timeout: 4 * MINUTE })
  console.log(`  review: ${(await review.innerText()).replace(/\s+/g, ' ').slice(0, 160)}`)
}

async function main(): Promise<void> {
  mkdirSync(screenshots, { recursive: true })
  let { app, page, errors } = await open()
  const about = await app.evaluate(({ app: it }) => ({
    version: it.getVersion(),
    packaged: it.isPackaged,
    system: `${process.platform}-${process.arch}`
  }))
  console.log(`Plyhouse ${about.version} on ${about.system}`)
  assert.deepEqual([about.version, about.packaged], [version, true])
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
  await study(page, CHESS, 'Go to 3 white Qh5', '3… ', /Stockfish 19 Full/)
  await page.screenshot({ path: join(screenshots, 'chess.png') })
  await page.getByRole('button', { name: 'Plyhouse home' }).click()

  console.log('Checkers')
  // Regicide plays the first moves from its opening book, without a search.
  await study(page, CHECKERS, 'Go to 8 white 26-22', '9. ', /Regicide/)
  await page.screenshot({ path: join(screenshots, 'checkers.png') })
  await page.getByRole('button', { name: 'Plyhouse home' }).click()
  await page.getByRole('main', { name: 'Home' }).waitFor()
  assert.deepEqual(errors, [])
  await app.close()

  console.log('Restart')
  ;({ app, page, errors } = await open())
  for (const game of ['Chess', 'Checkers']) {
    await page.getByRole('group', { name: 'Game' }).getByRole('button', { name: game }).click()
    await page.getByText(`1 ${game.toLowerCase()} study`).waitFor({ timeout: MINUTE })
  }
  assert.deepEqual(errors, [])
  await app.close()
  console.log('Both games, both engines and the library work.')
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
