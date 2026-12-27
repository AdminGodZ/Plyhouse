/** Launch the built desktop app with a disposable library and use the player controls. */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, type ElectronApplication, type Locator, type Page } from 'playwright-core'
import type { UpdateCheck } from '../src/shared/types'

const GAME = '1. e4 e5 2. Nf3 d6 3. d4 Bg4'

async function withApp(
  library: string,
  run: (page: Page, app: ElectronApplication) => Promise<void>
): Promise<void> {
  const env = { ...process.env } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  const app = await _electron.launch({ args: ['.'], env: { ...env, PLYHOUSE_USER_DATA: library } })
  try {
    const page = await app.firstWindow()
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.setDefaultTimeout(10000)
    await page.getByRole('main', { name: 'Home' }).waitFor()
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setContentSize(1000, 700)
    )
    await run(page, app)
    assert.deepEqual(errors, [])
  } finally {
    await app.close()
  }
}

/** Pastes a picture as people do, but without touching the computer's clipboard. */
async function pastePicture(page: Page, picture: Buffer): Promise<void> {
  await page.evaluate((base64) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0))
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([bytes], 'image.png', { type: 'image/png' }))
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData, cancelable: true }))
  }, picture.toString('base64'))
}

/** The picture is a stream, where the board fills a part of the screen. */
async function readScreenshots(page: Page): Promise<void> {
  const button = (name: string | RegExp): Locator =>
    page.getByRole('button', { name, exact: typeof name === 'string' })
  const pieceOn = (square: string): Promise<string | null> =>
    page.locator(`[data-square="${square}"]`).getAttribute('aria-label')
  const stream = await readFile('tests/screenshots/stream.png')
  await pastePicture(page, stream)
  await page.getByText('Position from your screenshot.').waitFor()
  await page.getByText('Black to move', { exact: true }).first().waitFor()
  assert.match((await pieceOn('c3')) ?? '', /white knight/i)
  assert.match((await pieceOn('e7')) ?? '', /black queen/i)
  await button('White to move').click()
  await button('Black to move').waitFor()
  await button('Correct the pieces').click()
  await button('Open position').click()
  await button('Black to move').waitFor()
  await button('Plyhouse home').click()
  await page.getByText('1 chess study').waitFor()
  await pastePicture(page, await button('Library').screenshot())
  await page.getByRole('alert').filter({ hasText: 'No chess position found' }).waitFor()
  await button('Dismiss').click()
  await button(/^Play a friend/).click()
  await button('Start game').click()
  await page.locator('[data-square="e2"]').click()
  await page.locator('[data-square="e4"]').click()
  await pastePicture(page, stream)
  await page.getByText('Leave this game?').waitFor()
  await button('Stay').click()
  assert.match((await pieceOn('e4')) ?? '', /white pawn/i)
  await pastePicture(page, stream)
  await button('Leave game').click()
  await page.getByText('Position from your screenshot.').waitFor()
  assert.match((await pieceOn('c3')) ?? '', /white knight/i)
}

/** Counts what the app sends to the speakers. */
async function listen(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const start = AudioBufferSourceNode.prototype.start
    Object.assign(window, { heard: 0 })
    AudioBufferSourceNode.prototype.start = function (when) {
      if (this.context.state === 'running') (window as unknown as { heard: number }).heard++
      start.call(this, when)
    }
  })
  return async () => {
    await page.waitForTimeout(250)
    return page.evaluate(() => {
      const heard = (window as unknown as { heard: number }).heard
      Object.assign(window, { heard: 0 })
      return heard
    })
  }
}

/** Moves on a new board, which nobody plays against, still sound. */
async function hearAnalysis(page: Page): Promise<void> {
  const button = (name: string): Locator => page.getByRole('button', { name, exact: true })
  const heard = await listen(page)
  await button('New board').first().click()
  await page.locator('[data-square="e2"]').click()
  await page.locator('[data-square="e4"]').click()
  assert.equal(await heard(), 1)
  await button('Previous move').click()
  assert.equal(await heard(), 0)
  await button('Next move').click()
  assert.equal(await heard(), 1)
  await button('Mute game sounds').click()
  await button('Previous move').click()
  await button('Next move').click()
  assert.equal(await heard(), 0)
}

/** Each game offers its own engines, and an engine match says who thinks in few words. */
async function checkEngines(page: Page): Promise<void> {
  const button = (name: string): Locator => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog', { name: 'Engine settings' })
  const choice = dialog.getByRole('combobox', { name: 'Engine to configure' })
  const openSettings = async (): Promise<void> => {
    await button('Settings').click()
    await button('Engine settings').click()
  }
  await button('New board').click()
  await openSettings()
  await choice.click()
  assert.deepEqual(await page.getByRole('option').allInnerTexts(), [
    'Stockfish 19',
    'Stockfish 19 Lite'
  ])
  await page.keyboard.press('Escape')
  await dialog.getByRole('button', { name: 'Close' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await button('Match').click()
  await button('Start match').click()
  await page.getByText('White is thinking…').waitFor()
  await page.locator('.ph-status.ph-shimmer').waitFor()
  assert.equal(await page.getByText('Stockfish 19', { exact: true }).count(), 2)
  await button('Stop match').click()
  await button('Plyhouse home').click()
  await button('Checkers').click()
  await button('New board').click()
  await openSettings()
  await dialog.getByText('Configure Regicide, the checkers engine.').waitFor()
  await dialog.getByText('Endgame database').waitFor()
  assert.equal(await choice.count(), 0)
}

/** About Plyhouse looks for a newer version. Here, the answers don't come from GitHub. */
async function checkVersion(page: Page, app: ElectronApplication): Promise<void> {
  const answer = (value: UpdateCheck | null): Promise<void> =>
    app.evaluate(({ ipcMain }, found) => {
      ipcMain.removeHandler('plyhouse:check-for-updates')
      ipcMain.handle('plyhouse:check-for-updates', () => found ?? Promise.reject(new Error('Off')))
    }, value)
  const send = (channel: string, value: unknown): Promise<void> =>
    app.evaluate(
      ({ BrowserWindow }, [name, sent]) =>
        BrowserWindow.getAllWindows()[0].webContents.send(name as string, sent),
      [channel, value]
    )
  const about = page.getByRole('dialog', { name: 'Plyhouse', exact: true })
  const button = (name: string): Locator => about.getByRole('button', { name, exact: true })
  const says = (text: string): Promise<void> =>
    about.getByRole('status').getByText(text, { exact: true }).waitFor()

  await answer(null)
  await page.getByRole('button', { name: 'About Plyhouse' }).click()
  await says('Checking for updates…')
  await says('Couldn’t reach GitHub. Are you online?')
  await answer({ state: 'current' })
  await button('Check again').click()
  await says('Checking for updates…')
  await says('You have the newest version.')
  await answer({ state: 'downloading', version: '99.0.0' })
  await button('Check again').click()
  await says('Downloading 99.0.0…')
  await send('plyhouse:update-progress', 41.7)
  await says('Downloading 99.0.0, 41%')
  await send('plyhouse:update-notice', { version: '99.0.0', action: 'restart' })
  await says('99.0.0 is ready. It installs when you quit.')
  await button('Restart now').waitFor()
  await send('plyhouse:update-notice', { version: '99.0.0', action: 'download' })
  await says('Version 99.0.0 is available.')
  await button('Download').waitFor()
}

async function play(page: Page): Promise<void> {
  const button = (name: string | RegExp): Locator =>
    page.getByRole('button', { name, exact: typeof name === 'string' })
  const click = (name: string | RegExp): Promise<void> => button(name).click()
  const current = page.locator('.ph-moves [aria-current="true"]')
  const dialog = page.getByRole('dialog')
  // Without studies, both games show their own starting position.
  await click('Checkers')
  await page.getByText('Starting position · Black moves first').waitFor()
  await click('Chess')
  await page.getByText('Starting position · White moves first').waitFor()
  assert.equal(await page.getByRole('group', { name: 'Replay moves' }).count(), 0)
  await click('Customize')
  assert.equal(await button('Graphite').getAttribute('aria-pressed'), 'true')
  const squareColors = (): Promise<string> =>
    dialog.locator('[data-board-style]').evaluate((el) => getComputedStyle(el).backgroundImage)
  const graphite = await squareColors()
  await click('Ocean')
  assert.notEqual(await squareColors(), graphite)
  await click('Choose a board')
  await click('Sand board')
  const sand = await squareColors()
  await page.getByRole('tab', { name: 'Colors' }).click()
  await page.getByLabel('Custom color').fill('#ca5f3d')
  assert.equal(await squareColors(), sand)
  await page.getByRole('tab', { name: 'Sounds' }).click()
  await click('Discs')
  const volume = page.getByRole('slider', { name: 'Sound volume' })
  await volume.press('ArrowLeft')
  await volume.press('ArrowLeft')
  assert.equal(await volume.getAttribute('aria-valuenow'), '73')
  await click('Capture')
  await click('Done')
  await click(/^Analyze a game/)
  await dialog.getByRole('textbox').fill(GAME)
  await click('Import')
  await click('Plyhouse home')
  await click('Next move')
  await click('Next move')
  await click('Next move')
  await click('Previous move')
  await click('Open study')
  await current.waitFor()
  assert.equal(await current.innerText(), 'e5')
  const bar = await page.locator('.ph-eval').boundingBox()
  const board = await page.getByRole('group', { name: 'Chess board' }).boundingBox()
  assert.ok(bar && board && board.height > 300 && Math.abs(bar.height - board.height) < 1)
  await click('Play')
  await click('Cancel')
  assert.equal(await button('Analyze').getAttribute('aria-pressed'), 'true')
  await click('Plyhouse home')
  await click(/^Analyze a game/)
  const input = dialog.getByRole('textbox')
  await input.fill('1. e4 oops')
  await click('Import')
  await dialog.getByRole('alert').waitFor()
  assert.equal(await input.inputValue(), '1. e4 oops')
  await click('Cancel')
  await click('Library')
  await dialog.getByRole('searchbox').or(dialog.getByRole('textbox')).waitFor()
  assert.equal(await dialog.getByRole('alert').count(), 0)
  await click('Close')
  await click('Set up a position')
  await button('Open position').waitFor()
  assert.ok(await dialog.evaluate((el) => el.scrollHeight <= el.clientHeight + 1))
  await click('Close')
  await click('Checkers')
  await click('Set up a position')
  await button('Open position').waitFor()
  assert.ok(await dialog.evaluate((el) => el.scrollHeight <= el.clientHeight + 1))
  await click('Close')
  await click(/^Play a friend/)
  await click('Start game')
  await page.getByText('Black to move', { exact: true }).waitFor()
  await click(/^Square 11,/)
  await click(/^Square 15,/)
  await current.waitFor()
  assert.equal(await current.innerText(), '11-15')
  assert.ok(await current.isDisabled())
  await click('Analyze')
  await click('Stay')
  await click('Pause')
  await click('Analyze')
  await click('Stay')
  await click('Resume')
  await click('Take back')
  await current.waitFor({ state: 'detached' })
  await click('Offer draw')
  await click('Decline')
  await click('Offer draw')
  await click('Accept draw')
  await page.getByText('Draw', { exact: true }).waitFor()
  await click('Plyhouse home')
  await click('Chess')
  await click(/^Play a friend/)
  await click('Start game')
  for (const square of ['e2', 'e4', 'd7', 'd5', 'e4', 'd5'])
    await page.locator(`[data-square="${square}"]`).click()
  assert.equal(await current.innerText(), 'exd5')
  // Without a layer of its own, a dragged piece takes its square's highlight and the arrows along.
  const piece = page.locator('[data-square="d5"] [data-chess-piece]')
  assert.equal(await piece.evaluate((image) => getComputedStyle(image).isolation), 'isolate')
  await click('Mute game sounds')
  await click('Plyhouse home')
  await click('Leave game')
  await page.getByRole('main', { name: 'Home' }).waitFor()
  await button('Enable game sounds').waitFor()
}

async function main(): Promise<void> {
  const library = await mkdtemp(join(tmpdir(), 'plyhouse-player-'))
  const pictures = await mkdtemp(join(tmpdir(), 'plyhouse-pictures-'))
  const sounds = await mkdtemp(join(tmpdir(), 'plyhouse-sounds-'))
  try {
    await withApp(pictures, readScreenshots)
    await withApp(sounds, hearAnalysis)
    await withApp(sounds, checkEngines)
    await withApp(sounds, checkVersion)
    await withApp(library, play)
    await withApp(library, async (page) => {
      await page.getByRole('button', { name: 'Enable game sounds' }).click()
      await page.getByRole('button', { name: 'Open study', exact: true }).click()
      const move = page.locator('.ph-moves [aria-current="true"]')
      await move.waitFor()
      assert.equal(await move.innerText(), 'exd5')
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await page.getByRole('button', { name: 'Customize' }).click()
      assert.equal(await page.getByLabel('Custom color').inputValue(), '#ca5f3d')
      await page.getByRole('button', { name: 'Match app color' }).click()
      await page.getByRole('tab', { name: 'Sounds' }).click()
      assert.equal(
        await page.getByRole('button', { name: 'Discs' }).getAttribute('aria-pressed'),
        'true'
      )
      assert.equal(
        await page.getByRole('slider', { name: 'Sound volume' }).getAttribute('aria-valuenow'),
        '73'
      )
      await page.getByRole('button', { name: 'Done' }).click()
    })
    console.log(
      'Preview, screenshots, sounds, version check, engine names, import, game controls, local chess and checkers, saved study, color and audio preferences passed.'
    )
  } finally {
    await rm(library, { recursive: true, force: true, maxRetries: 5 })
    await rm(pictures, { recursive: true, force: true, maxRetries: 5 })
    await rm(sounds, { recursive: true, force: true, maxRetries: 5 })
  }
}
void main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
