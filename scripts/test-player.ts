/** Launch the built desktop app with a disposable library and use the player controls. */
import assert from 'node:assert/strict'
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  symlink,
  utimes,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { _electron, type ElectronApplication, type Locator, type Page } from 'playwright-core'
import { Storage } from '../src/main/storage'
import { importPgn } from '../src/shared/game'
import type { PlyhouseAPI, SearchRequest, UpdateCheck } from '../src/shared/types'
import { KERNELS } from '../src/shared/screenshot/kernels'

const GAME = '1. e4 e5 2. Nf3 d6 3. d4 Bg4'

async function withApp(
  library: string,
  run: (page: Page, app: ElectronApplication) => Promise<void>,
  cwd = resolve('.')
): Promise<void> {
  const env = { ...process.env } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  const app = await _electron.launch({
    args: ['.'],
    cwd,
    env: { ...env, PLYHOUSE_USER_DATA: library }
  })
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

/** A screenshot of a web page that is 20,000 pixels long, with `picture` near its end. */
async function drawLongPage(page: Page, picture: Buffer): Promise<Buffer> {
  const drawn = await page.evaluate(async (base64) => {
    const image = new Image()
    image.src = `data:image/png;base64,${base64}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 1440
    canvas.height = 20000
    canvas.getContext('2d')!.drawImage(image, 200, 17000)
    return canvas.toDataURL('image/png').split(',')[1]
  }, picture.toString('base64'))
  return Buffer.from(drawn, 'base64')
}

/** Pastes a game, also without the computer's clipboard. */
async function pasteText(page: Page, text: string): Promise<void> {
  await page.evaluate((value) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', value)
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData, cancelable: true }))
  }, text)
}

async function waitUntil(done: () => boolean | Promise<boolean>): Promise<void> {
  for (const end = Date.now() + 10_000; Date.now() < end;)
    if (await done()) return
    else await new Promise((resolve) => setTimeout(resolve, 20))
  throw new Error(`This never came true: ${done}`)
}

/** The picture is a stream, where the board fills a part of the screen. */
async function readScreenshots(page: Page): Promise<void> {
  const button = (name: string | RegExp): Locator =>
    page.getByRole('button', { name, exact: typeof name === 'string' })
  const pieceOn = (square: string): Promise<string | null> =>
    page.locator(`[data-square="${square}"]`).getAttribute('aria-label')
  const card = page.getByRole('group', { name: 'Your screenshot' })
  const turn = (side: string, pressed: boolean): Locator =>
    card
      .getByRole('group', { name: 'To move' })
      .getByRole('button', { name: side, exact: true, pressed })
  const home = page.locator('.ph-home-layout')
  const stream = await readFile('tests/screenshots/stream.png')
  await pastePicture(page, stream)
  await card.waitFor()
  await page.getByText('Black to move', { exact: true }).first().waitFor()
  // The page's policy forbids WebAssembly, but not its worker, which would need several times as long
  // without it.
  const reader = page.workers().find((worker) => worker.url().includes('screenshot-worker'))
  const compiled = await reader?.evaluate(async (module) => {
    const bytes = Uint8Array.from(atob(module), (character) => character.charCodeAt(0))
    return String(await WebAssembly.compile(bytes))
  }, KERNELS)
  assert.equal(compiled, '[object WebAssembly.Module]')
  assert.match((await pieceOn('c3')) ?? '', /white knight/i)
  assert.match((await pieceOn('e7')) ?? '', /black queen/i)
  await turn('White', false).click()
  await turn('White', true).waitFor()
  await button('Correct the pieces').click()
  await button('Open position').click()
  await turn('White', true).waitFor()
  await button('Plyhouse home').click()
  await page.getByText('1 chess study').waitFor()
  const before = await home.boundingBox()
  await pastePicture(page, await button('Library').screenshot())
  const alert = page.getByRole('alert')
  await alert.getByText('No board found').waitFor()
  // Messages lie above the page, which stays where it is.
  assert.deepEqual(await home.boundingBox(), before)
  await pastePicture(page, Buffer.from('This is no picture.'))
  await alert.getByText('This picture can’t be opened').waitFor()
  assert.equal(await alert.count(), 1)
  await fadesOut(alert, () => button('Dismiss').click())
  assert.deepEqual(await home.boundingBox(), before)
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
  await card.waitFor()
  assert.match((await pieceOn('c3')) ?? '', /white knight/i)
  // Nobody has to say that this one shows checkers.
  await pastePicture(page, await readFile('tests/screenshots/checkers-stream.png'))
  await page.getByRole('group', { name: 'Checkers board' }).waitFor()
  await card.waitFor()
  assert.match((await pieceOn('26')) ?? '', /black king/)
  assert.match((await pieceOn('4')) ?? '', /white king/)
  assert.match((await pieceOn('12')) ?? '', /white man/)
  await turn('White', false).click()
  await turn('White', true).waitFor()
  await button('Correct the pieces').click()
  await button('Square 26, black king').press('Delete')
  await button('Open position').click()
  await turn('White', true).waitFor()
  assert.equal(await pieceOn('26'), 'Square 26')
  await button('Plyhouse home').click()
  await page.getByText('1 checkers study').waitFor()
  // A whole web page with the stream far down. Shrunk like other pictures, it has no board left.
  await pastePicture(page, await drawLongPage(page, stream))
  await card.waitFor()
  assert.match((await pieceOn('c3')) ?? '', /white knight/i)
  assert.match((await pieceOn('e7')) ?? '', /black queen/i)
}

/** The right mouse button marks squares and draws arrows, on both boards and also without a turn. */
async function drawOnBoards(page: Page): Promise<void> {
  const button = (name: string): Locator => page.getByRole('button', { name, exact: true })
  const square = (name: string): Locator => page.locator(`[data-square="${name}"]`)
  const marks = page.locator('.ph-square-mark')
  const arrows = page.locator('.ph-board-overlay > g')
  const shows = (...counts: [marks: number, arrows: number]): Promise<void> =>
    waitUntil(async () => String([await marks.count(), await arrows.count()]) === String(counts))
  const press = async (from: string, position?: { x: number; y: number }): Promise<void> => {
    await square(from).hover({ position })
    await page.mouse.down({ button: 'right' })
  }
  const mark = async (name: string): Promise<void> => {
    // A click may slip over the edge of its square.
    const box = (await square(name).boundingBox())!
    await press(name, { x: box.width / 2, y: 2 })
    await page.mouse.move(box.x + box.width / 2, box.y - 4)
    await page.mouse.up({ button: 'right' })
  }
  const draw = async (from: string, to: string): Promise<void> => {
    const before = [await marks.count(), await arrows.count()]
    await press(from)
    await square(to).hover()
    // Nothing shows before the button is up, also no mark on the first square.
    assert.deepEqual([await marks.count(), await arrows.count()], before)
    await page.mouse.up({ button: 'right' })
  }
  for (const [game, from, to, empty] of [
    ['Chess', 'e2', 'e4', 'd5'],
    ['Checkers', '11', '15', '18']
  ]) {
    await button(game).click()
    await button('New board').first().click()
    // Each line of the engine has an arrow of its own. Regicide reports one line.
    const live = page.getByRole('switch', { name: 'Live analysis' })
    const engineArrows = page.locator('.ph-board-overlay > g > path[fill]')
    const engineShows = (count: number): Promise<void> =>
      waitUntil(async () => (await engineArrows.count()) === count)
    await live.setChecked(true)
    await engineShows(game === 'Chess' ? 3 : 1)
    await live.setChecked(false)
    await engineShows(0)
    await shows(0, 0)
    await mark(empty)
    await shows(1, 0)
    await mark(from)
    await draw(from, to)
    await shows(2, 1)
    // Drawn again, both fade. An arrow that comes back to its first square was never one.
    await mark(from)
    await page.locator(`[data-square="${from}"] .ph-square-mark[data-leaving]`).waitFor()
    await draw(from, to)
    await shows(1, 0)
    await draw(from, to)
    await press(from)
    await square(to).hover()
    await square(from).hover()
    await page.mouse.up({ button: 'right' })
    await shows(1, 1)
    // A move is no reason to wipe the board. The new position has drawings of its own.
    await square(from).click()
    await square(to).click()
    await shows(0, 0)
    await page.keyboard.press('ArrowLeft')
    await shows(1, 1)
    await square(empty).click()
    await button('Clear drawings').waitFor({ state: 'detached' })
    await shows(0, 0)
    await button('Plyhouse home').click()
  }
}

/** A popup that closes fades out first, instead of vanishing at once. */
async function fadesOut(popup: Locator, close: () => Promise<void>): Promise<void> {
  // It may still be opening.
  await popup.evaluate((el) => Promise.allSettled(el.getAnimations().map((a) => a.finished)))
  // Listen first, then close: both at once is a race that the key press can win.
  const closing = await popup.evaluateHandle((el) => ({
    animation: new Promise<string>((resolve) => {
      el.addEventListener('animationstart', (event) => {
        // Something inside it may begin to move at the same time.
        if (event.target === el) resolve((event as AnimationEvent).animationName)
      })
      setTimeout(() => resolve('none'), 2000)
    })
  }))
  await close()
  assert.match(
    await closing.evaluate(({ animation }) => animation),
    /^(exit|ph-fold|ph-disappear|ph-message-out)$/
  )
  await popup.waitFor({ state: 'hidden' })
}

/** While a dialog or a list is open, nothing reaches the page behind it or changes its style. */
async function leavePageAlone(page: Page): Promise<void> {
  const button = (name: string): Locator => page.getByRole('button', { name, exact: true })
  const square = (name: string): Locator => page.locator(`[data-square="${name}"]`)
  const moves = page.locator('.ph-moves')
  const current = moves.locator('[aria-current="true"]')
  const list = page.getByRole('listbox')
  const dialog = page.getByRole('dialog')
  const cdp = await page.context().newCDPSession(page)
  /** Opening or closing a layer never gives a large part of the page behind it its style again. */
  const isLight = async (layer: Locator, act: () => Promise<void>): Promise<void> => {
    let most = 0
    const own = await layer.locator('*').count()
    const onData = ({ value }: { value: unknown[] }): void => {
      for (const { name, args } of value as { name: string; args: { elementCount?: number } }[])
        if (name === 'UpdateLayoutTree') most = Math.max(most, args.elementCount ?? 0)
    }
    cdp.on('Tracing.dataCollected', onData)
    await cdp.send('Tracing.start', { traceConfig: { includedCategories: ['devtools.timeline'] } })
    await act()
    await page.waitForTimeout(300)
    const complete = new Promise((done) => cdp.once('Tracing.tracingComplete', done))
    await cdp.send('Tracing.end')
    await complete
    cdp.off('Tracing.dataCollected', onData)
    const all = await page.locator('.ph-window *').count()
    const behind = most - Math.max(own, await layer.locator('*').count())
    assert.ok(most > 0 && behind < all / 3, `${behind} of ${all} elements got their style again`)
  }
  const middle = async (target: Locator): Promise<[number, number]> => {
    const box = (await target.boundingBox())!
    return [box.x + box.width / 2, box.y + box.height / 2]
  }
  const rounds = Array.from({ length: 40 }, (_, i) => 2 * i + 1)
  await pasteText(page, rounds.map((n) => `${n}. Nf3 Nf6 ${n + 1}. Ng1 Ng8`).join(' '))
  await moves.waitFor()
  await page.getByRole('switch', { name: 'Live analysis' }).setChecked(false)
  await page.keyboard.press('Home')
  const place = await middle(moves.getByRole('button').nth(3))
  // Both lists open from a popover, which stays.
  for (const [popover, trigger, layer] of [
    [button('Settings'), page.locator('[aria-label="Appearance"]'), list],
    [page.locator('.ph-player').first(), page.locator('.ph-country'), list],
    [null, page.getByRole('button', { name: /^Rename study/ }), dialog]
  ] as const) {
    await popover?.click()
    const top = await moves.evaluate((el) => el.scrollTop)
    await isLight(layer, async () => {
      await trigger.click()
      await layer.waitFor()
    })
    // Not hovered, not scrolled, not drawn on.
    await page.mouse.move(...place)
    await page.mouse.wheel(0, 200)
    await page.waitForTimeout(100)
    assert.equal(await page.locator('.ph-app:hover').count(), 0)
    assert.equal(await moves.evaluate((el) => el.scrollTop), top)
    await page.mouse.move(...(await middle(square('e2'))))
    await page.mouse.down({ button: 'right' })
    await page.mouse.move(...(await middle(square('e4'))), { steps: 3 })
    await page.mouse.up({ button: 'right' })
    // This closes some lists as well.
    if (layer === list && (await trigger.getAttribute('aria-expanded')) === 'false') {
      await list.waitFor({ state: 'detached' })
      await trigger.click()
    }
    // A click beside it closes it and does nothing else.
    await isLight(layer, async () => {
      await page.mouse.click(...place)
      await layer.waitFor({ state: 'detached' })
    })
    assert.equal(await page.locator('.ph-board-overlay > g').count(), 0)
    assert.equal(await current.count(), 0)
    if (popover) await page.keyboard.press('Escape')
  }
  await page.mouse.click(...place)
  await waitUntil(async () => (await current.innerText()) === 'Ng8')
  // Text marked in a note stays marked when the fields of a popover go.
  await page.getByRole('textbox', { name: 'Note on this move' }).fill('Back home')
  await page.keyboard.press('Shift+Home')
  await button('Analysis settings').click()
  await page.getByRole('spinbutton', { name: /^Player rating/ }).waitFor()
  await page.keyboard.press('Escape')
  await page.locator('[data-slot="popover-content"]').waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => getSelection()?.toString()), 'Back home')
  await button('Plyhouse home').click()
}

/** What comes out of the speakers: how many milliseconds ahead each sound was started. */
async function listen(page: Page): Promise<() => Promise<number[]>> {
  await page.evaluate(() => {
    const { start, stop } = AudioBufferSourceNode.prototype
    const connect = AudioNode.prototype.connect as (to: AudioNode) => AudioNode
    const heard = new Map<AudioBufferSourceNode, { when: number; ahead: number }>()
    const volumes = new Map<AudioNode, AudioParam>()
    AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode): AudioNode {
      if (to instanceof GainNode) volumes.set(this, to.gain)
      return connect.call(this, to)
    } as typeof AudioNode.prototype.connect
    AudioBufferSourceNode.prototype.start = function (when = 0) {
      const now = this.context.currentTime
      // Nobody hears a sound without a volume.
      if (this.context.state === 'running' && volumes.get(this)?.value)
        heard.set(this, { when, ahead: 1000 * (when - now) })
      start.call(this, when)
    }
    // Stopped before it began, a sound is never heard.
    AudioBufferSourceNode.prototype.stop = function () {
      if ((heard.get(this)?.when ?? 0) > this.context.currentTime) heard.delete(this)
      stop.call(this)
    }
    Object.assign(window, { heard })
  })
  return async () => {
    await page.waitForTimeout(250)
    return page.evaluate(() => {
      const { heard } = window as unknown as { heard: Map<unknown, { ahead: number }> }
      const sounds = [...heard.values()].map(({ ahead }) => ahead)
      heard.clear()
      return sounds
    })
  }
}

/** Moves on a new board, which nobody plays against, still sound. */
async function hearAnalysis(page: Page): Promise<void> {
  const button = (name: string): Locator => page.getByRole('button', { name, exact: true })
  const square = (name: string): Locator => page.locator(`[data-square="${name}"]`)
  const heard = await listen(page)
  /** One sound, `lands` ms from now. */
  const hears = async (lands: number): Promise<void> => {
    const sounds = await heard()
    assert.equal(sounds.length, 1)
    assert.ok(Math.abs(sounds[0] - lands) < 15, `${sounds[0]} instead of ${lands} ms`)
  }
  await button('New board').first().click()
  // The sound device opens in the background. Nobody makes a move before that.
  await page.waitForTimeout(500)
  await square('e2').click()
  await square('e4').click()
  // A piece that slides is heard when it lands, a dragged one at once.
  await hears(75)
  await square('d7').dragTo(square('d5'))
  await hears(0)
  await button('Previous move').click()
  assert.deepEqual(await heard(), [])
  await button('Next move').click()
  await hears(75)
  await button('Previous move').click()
  assert.deepEqual(await heard(), [])
  // Taken back before the piece has landed.
  await page.evaluate(
    async (names) => {
      for (const name of names) {
        document.querySelector<HTMLElement>(`[aria-label="${name}"]`)!.click()
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
    },
    ['Next move', 'Previous move']
  )
  assert.deepEqual(await heard(), [])
  await button('Next move').click()
  await hears(75)
  // A piece dropped while the one before still slides does not wait for it.
  await page.evaluate(async () => {
    const dataTransfer = new DataTransfer()
    for (const [type, name] of [
      ['click', 'g1'],
      ['click', 'f3'],
      ['dragstart', 'b8'],
      ['dragover', 'c6'],
      ['drop', 'c6'],
      ['dragend', 'b8']
    ]) {
      const init = { bubbles: true, cancelable: true }
      document
        .querySelector(`[data-square="${name}"]`)!
        .dispatchEvent(
          type === 'click'
            ? new MouseEvent(type, init)
            : new DragEvent(type, { ...init, dataTransfer })
        )
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  })
  assert.ok((await heard()).at(-1)! < 15)
  await button('Mute game sounds').click()
  await button('Previous move').click()
  await button('Next move').click()
  assert.deepEqual(await heard(), [])
}

/** In a PGN a side can pass, often to show a threat. The board goes on and the engine as well. */
async function passMove(page: Page): Promise<void> {
  const current = page.locator('.ph-moves [aria-current="true"]')
  const lines = page.locator('.ph-engine-lines .ph-pv:not([aria-hidden])')
  const lastMove = page.locator('[data-square] [style*="--square-last"]')
  await pasteText(page, '1. e4 e5 2. -- Nc6 3. Nf3 *')
  await page.getByRole('switch', { name: 'Live analysis' }).setChecked(true)
  await page.keyboard.press('Home')
  for (const [move, marked] of [
    ['e4', 2],
    ['e5', 2],
    ['--', 0],
    ['Nc6', 2]
  ] as const) {
    await page.keyboard.press('ArrowRight')
    await waitUntil(async () => (await current.innerText()) === move)
    await waitUntil(async () => (await lines.count()) === 3)
    assert.equal(await lastMove.count(), marked, move)
  }
  await page.getByRole('button', { name: 'Review game' }).click()
  await page.getByText('This game can’t be reviewed').waitFor()
  await page.getByRole('button', { name: 'Plyhouse home' }).click()
}

/** What was changed last is on disk before Plyhouse goes, however slow the disk is. */
async function keepLastSetting(folder: string): Promise<void> {
  const quit = (app: ElectronApplication): Promise<void> => app.close()
  const closeWindow = (app: ElectronApplication): Promise<void> =>
    app.evaluate(({ app, BrowserWindow }) => {
      // Everywhere but on macOS, the app goes with its last window by itself.
      app.on('window-all-closed', () => app.quit())
      BrowserWindow.getAllWindows()[0].close()
    })
  for (const [leave, name, sounds] of [
    [quit, 'Mute game sounds', false],
    [closeWindow, 'Enable game sounds', true]
  ] as const) {
    await withApp(folder, async (page, app) => {
      await app.evaluate(() => {
        const files = process.getBuiltinModule('node:fs/promises')
        const { rename } = files
        files.rename = async (...names) => {
          await new Promise((resolve) => setTimeout(resolve, 500))
          return rename(...names)
        }
      })
      const gone = new Promise((resolve) => app.process().once('exit', resolve))
      await page.getByRole('button', { name }).click()
      await leave(app)
      await gone
    })
    const state = await readFile(join(folder, 'library', 'state.json'), 'utf8')
    assert.equal(JSON.parse(state).preferences.gameSounds, sounds, name)
  }
}

/** A reviewed move wears its grade on the board, whichever game it is and however the board is turned. */
async function markMoves(page: Page): Promise<void> {
  const button = (name: string): Locator => page.getByRole('button', { name, exact: true })
  const mark = page.locator('.ph-board-badge')
  for (const [game, from, to] of [
    ['Chess', 'e2', 'e4'],
    ['Checkers', '11', '15']
  ]) {
    await button(game).click()
    await button('New board').first().click()
    const square = page.locator(`[data-square="${to}"]`)
    const onSquare = async (): Promise<void> => {
      const [badge, box] = [(await mark.boundingBox())!, (await square.boundingBox())!]
      const [x, y] = [badge.x + badge.width / 2 - box.x, badge.y + badge.height / 2 - box.y]
      assert.ok(x > box.width / 2 && x < box.width && y > 0 && y < box.height / 2, `${game} mark`)
    }
    await page.locator(`[data-square="${from}"]`).click()
    await square.click()
    assert.equal(await mark.count(), 0)
    await button('Review game').click()
    await mark.waitFor()
    await onSquare()
    await button('Flip board').click()
    await onSquare()
    assert.equal(
      await mark.locator('.ph-badge').getAttribute('data-c'),
      await page.locator('.ph-reviewed-move').getAttribute('data-c')
    )
    // On the board, in the list and next to the move: every icon sits in the middle of its spot.
    const spots = await page.locator('.ph-badge').evaluateAll((badges) =>
      badges.map((badge) => {
        const [spot, ...shapes] = [...badge.children].map((el) => el.getBoundingClientRect())
        const left = Math.min(...shapes.map((box) => box.left))
        const right = Math.max(...shapes.map((box) => box.right))
        const top = Math.min(...shapes.map((box) => box.top))
        const bottom = Math.max(...shapes.map((box) => box.bottom))
        const x = (left + right) / 2 - (spot.left + spot.right) / 2
        const y = (top + bottom) / 2 - (spot.top + spot.bottom) / 2
        return Math.hypot(x, y) / spot.width
      })
    )
    assert.ok(spots.length >= 3 && spots.every((off) => off < 0.02), `${game}: ${spots}`)
    await button('Previous move').click()
    await mark.waitFor({ state: 'detached' })
    await button('Plyhouse home').click()
  }
}

/** Plyhouse still knows a game it has just reviewed, so its report never leaves the panel. */
async function reviewAgain(page: Page): Promise<void> {
  await pasteText(page, GAME)
  await page.getByRole('button', { name: 'Review game' }).click()
  await page.locator('.ph-counts').waitFor()
  const seen = await page.evaluate(async () => {
    const { api } = window as unknown as { api: PlyhouseAPI }
    const panel = document.querySelector('.ph-review')!
    let gone = false
    const observer = new MutationObserver(() => {
      gone ||= !panel.querySelector('.ph-counts')
    })
    observer.observe(panel, { childList: true, subtree: true })
    const known = new Promise<number | undefined>((resolve) => {
      const stop = api.onReviewProgress((progress) => {
        stop()
        resolve(progress.known?.length)
      })
    })
    const buttons = [...panel.querySelectorAll('button')]
    buttons.find((button) => button.textContent?.includes('Review again'))!.click()
    const moves = await known
    await new Promise((resolve) => setTimeout(resolve, 1000))
    observer.disconnect()
    return { moves, gone }
  })
  assert.deepEqual(seen, { moves: 6, gone: false })
  await page.getByRole('button', { name: 'Plyhouse home' }).click()
}

/** On the way to a mate the bar stays full and counts down, whatever the new search says first. */
async function keepMates(page: Page): Promise<void> {
  await pasteText(
    page,
    '[SetUp "1"]\n[FEN "8/8/4k3/8/8/R7/1R6/4K3 w - - 0 1"]\n\n1. Ra5 Kd7 2. Ra6 Kc7 3. Rbb6 Kd7 *'
  )
  const bar = page.locator('.ph-eval')
  await bar.waitFor()
  await page.keyboard.press('Home')
  await page.locator('.ph-eval[aria-label*="+M6"]').waitFor()
  // Let the first search finish, so that its line reaches all the way to the mate.
  await page.locator('.ph-engine-meta', { hasText: 'depth 14' }).waitFor()
  await bar.evaluate((el) => {
    const seen = [el.getAttribute('aria-label')]
    Object.assign(window, { seen })
    new MutationObserver(() => seen.push(el.getAttribute('aria-label'))).observe(el, {
      attributes: true,
      attributeFilter: ['aria-label']
    })
  })
  for (let move = 0; move < 6; move++) {
    await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(400)
  }
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen)
  assert.ok(seen.length > 2 && seen.length <= 13, `The bar changed too often: ${seen.join(', ')}`)
  assert.ok(
    seen.every((label) => /[+]M[1-6]$/.test(label)),
    `The bar lost the mate: ${seen.join(', ')}`
  )
  await page.getByRole('button', { name: 'Plyhouse home' }).click()
}

/** A checkers review names the special moves too, and says nothing that speaks against them. */
async function gradeCheckers(page: Page): Promise<void> {
  await pasteText(
    page,
    '[GameType "21"]\n\n1. 9-13 21-17 2. 5-9 23-18 3. 11-15 18x11 4. 8x15 25-21 5. 4-8 27-23 ' +
      '6. 15-19 23x16 7. 12x19 24x15 8. 10x19 29-25 9. 7-11 17-14 10. 9x18 22x15 11. 11x18 32-27 ' +
      '12. 3-7 26-23 13. 19x26 30x23x14 *'
  )
  await page.getByRole('button', { name: 'Review game' }).click()
  await page.getByRole('button', { name: 'Review again' }).waitFor()
  const move = page.locator('.ph-reviewed-move')
  const goTo = async (steps: number): Promise<void> => {
    await page.keyboard.press('Home')
    for (let step = 0; step < steps; step++) await page.keyboard.press('ArrowRight')
  }
  await goTo(1)
  await move.getByText('9-13 is a book move').waitFor()
  assert.equal(await move.getByText('White went').count(), 0)
  await goTo(24)
  await move.getByText('26-23 was brilliant').waitFor()
  await page.locator('.ph-board-badge .ph-badge[data-c="brilliant"]').waitFor()
  await page.getByRole('button', { name: 'Plyhouse home' }).click()
}

/** Ratings and countries come from the file or are set by hand, and a country is remembered. */
async function namePlayers(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'Analyze a game' })
  const button = (name: string | RegExp): Locator => page.getByRole('button', { name })
  await button(/^Analyze a game/).click()
  await pasteText(
    page,
    `[White "Ann"]\n[Black "Ben"]\n[WhiteElo "2600"]\n[WhiteCountry "NOR"]\n\n${GAME} *`
  )
  const rating = dialog.getByRole('textbox', { name: 'Rating of Ben' })
  assert.equal(await dialog.getByRole('textbox', { name: 'Rating of Ann' }).inputValue(), '2600')
  assert.equal(await rating.inputValue(), '')
  await dialog.getByRole('button', { name: 'Country of Ann: Norway' }).waitFor()
  await dialog.getByRole('button', { name: 'Country of Ben: none' }).click()
  const list = page.getByRole('listbox', { name: 'Country of Ben' })
  await list.hover()
  await page.mouse.wheel(0, 400)
  await waitUntil(() => list.evaluate((element) => element.scrollTop > 0))
  await page.keyboard.type('korea')
  assert.deepEqual(await list.getByRole('option').allInnerTexts(), ['North Korea', 'South Korea'])
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await dialog.getByRole('button', { name: 'Country of Ben: South Korea' }).waitFor()
  // Pasted into the field, a number isn't a game.
  await rating.fill('about 800')
  assert.equal(await rating.inputValue(), '800')
  await rating.press('Enter')
  const players = page.locator('.ph-player')
  assert.deepEqual(await players.allInnerTexts(), ['Ben\n800', 'Ann\n2600'])
  await players.nth(0).getByRole('img', { name: 'South Korea' }).waitFor()
  await players.nth(1).getByRole('img', { name: 'Norway' }).waitFor()
  await button('Review game').click()
  await button('Review again').waitFor()
  await players.nth(0).click()
  const hint = page.getByText('Choose “Review again” to grade the moves with this rating.')
  assert.equal(await hint.count(), 0)
  await page.getByRole('textbox', { name: 'Rating of Ben' }).fill('1900')
  await hint.waitFor()
  await page.keyboard.press('Escape')
  await button('Review again').click()
  await players.nth(0).click()
  assert.equal(await page.getByRole('textbox', { name: 'Rating of Ben' }).inputValue(), '1900')
  await hint.waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await button('Plyhouse home').click()
  // The next game of the same player.
  await pasteText(page, `[White "BEN"]\n[Black "Ann"]\n\n${GAME} *`)
  await players.nth(1).getByRole('img', { name: 'South Korea' }).waitFor()
  assert.deepEqual(await players.allInnerTexts(), ['Ann', 'BEN'])
  assert.equal(await players.nth(0).getByRole('img', { name: 'Norway' }).count(), 0)
  await button('Plyhouse home').click()
}

/**
 * At a level, Stockfish knows its reply at once. Your own piece still arrives first, and nobody's
 * clock runs until then. Here, every answer comes at once, and the test decides about the score.
 */
async function answerAtOnce(page: Page, app: ElectronApplication): Promise<void> {
  const button = (name: string | RegExp): Locator =>
    page.getByRole('button', { name, exact: typeof name === 'string' })
  const says = (text: string): Promise<void> => page.getByText(text, { exact: true }).waitFor()
  type Score = { atFullStrength?: number }
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('plyhouse:search')
    ipcMain.handle('plyhouse:search', (_, { id, elo, history }: SearchRequest) => {
      const bestMove = ['e2e4', 'e7e5', 'g1f3', 'a7a6'][history!.moves.length] ?? 'b7b6'
      const cp = elo === undefined ? ((globalThis as Score).atFullStrength ?? 0) : 0
      const line = { depth: 1, multipv: 1, cp, mate: null, nodes: 1, nps: 1, pv: [bestMove] }
      return { id, bestMove, lines: [line], elapsedMs: 0, engineName: 'Stockfish 19' }
    })
  })
  const score = (cp: number): Promise<void> =>
    app.evaluate((_, cp) => void ((globalThis as Score).atFullStrength = cp), cp)
  /** Clicks squares and buttons, each some milliseconds after the one before. */
  const clicks = (names: string[], pause: number): Promise<void> =>
    page.evaluate(
      async ([names, pause]) => {
        for (const name of names as string[]) {
          const buttons = [...document.querySelectorAll<HTMLElement>('button')]
          buttons
            .find(({ dataset, innerText }) => dataset.square === name || innerText.trim() === name)!
            .click()
          await new Promise((resolve) => setTimeout(resolve, pause as number))
        }
      },
      [names, pause] as const
    )
  const pieceOn = (square: string): Promise<string | null> =>
    page.locator(`[data-square="${square}"]`).getAttribute('aria-label')

  await button('Chess').click()
  await button(/^Play the computer/).click()
  await button('Level 1500').click()
  await button('White').click()
  await button('1 min').click()
  await button('Start game').click()
  await says('Your move')
  await clicks(['e2'], 20)
  const waited = await page.evaluate(async () => {
    const [d2, e4, e5] = ['d2', 'e4', 'e5'].map((name) =>
      document.querySelector<HTMLElement>(`[data-square="${name}"]`)!
    )
    const reply = new Promise<number>((resolve) => {
      new MutationObserver(() => resolve(performance.now())).observe(e5, {
        attributeFilter: ['aria-label']
      })
      setTimeout(resolve, 3000, NaN)
    })
    const start = performance.now()
    e4.click()
    await new Promise((resolve) => setTimeout(resolve, 60))
    // Too early to select a piece. And a minute later, one of the two would have lost on time.
    d2.click()
    const now = Date.now.bind(Date)
    Date.now = () => now() + 61_000
    return (await reply) - start
  })
  assert.ok(waited >= 200, `The reply came after ${waited} ms. A piece slides for 200 ms.`)
  await says('Your move')
  const computer = page.locator('.ph-clock').filter({ hasText: 'Stockfish' })
  assert.equal(await computer.locator('.ph-time').innerText(), '1:00')
  assert.equal(await page.locator('[data-square][aria-pressed="true"]').count(), 0)

  // Taken back before the reply.
  await clicks(['d2', 'd4', 'Take back'], 40)
  await page.waitForTimeout(400)
  await says('Your move')
  assert.deepEqual([await pieceOn('d4'), await pieceOn('a6')], ['d4 empty', 'a6 empty'])
  await clicks(['d2', 'd4'], 40)
  await page.locator('[data-square="a6"][aria-label="a6 black pawn"]').waitFor()

  // At its level the engine sees an even game, but only its full strength counts here.
  await score(-300)
  await button('Offer draw').click()
  await page.getByText('declined the draw').waitFor()
  await clicks(['h2', 'h3', 'Resign', 'Confirm resign'], 40)
  await says('You lost')
  await page.waitForTimeout(400)
  assert.equal(await pieceOn('b6'), 'b6 empty')

  await button('Rematch').click()
  await page.locator('[data-square="e4"][aria-label="e4 white pawn"]').waitFor()
  await clicks(['e7', 'e5'], 40)
  await page.locator('[data-square="f3"][aria-label="f3 white knight"]').waitFor()
  await score(30)
  await button('Offer draw').click()
  await says('Draw')
}

/** Each game offers its own engines, and an engine match says who thinks in few words. */
async function checkEngines(page: Page): Promise<void> {
  const button = (name: string): Locator => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog', { name: 'Engine', exact: true })
  const engine = (name: RegExp): Locator => dialog.getByRole('radio', { name })
  const memory = (size: string): Locator => dialog.getByRole('button', { name: size, exact: true })
  const openSettings = async (): Promise<void> => {
    await button('Settings').click()
    await button('Engine settings').click()
    await dialog.waitFor()
  }
  const close = async (): Promise<void> => {
    await dialog.getByRole('button', { name: 'Done' }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  await button('New board').click()
  await openSettings()
  const height = (): Promise<number> => dialog.evaluate((el) => (el as HTMLElement).offsetHeight)
  const opened = await height()
  // The engine starts and lists its options. Nothing may move then.
  await dialog.locator('.ph-options[aria-busy="false"]').waitFor()
  await dialog.getByText('Ponder, Move Overhead and 3 more').waitFor()
  assert.equal(await height(), opened)
  assert.deepEqual(await dialog.locator('label b').allInnerTexts(), [
    'Stockfish 19',
    'Stockfish 19 Lite'
  ])
  await memory('64 MB').click()
  await close()
  await openSettings()
  assert.equal(await memory('64 MB').getAttribute('aria-pressed'), 'true')
  await engine(/^Stockfish 19 Lite/).check()
  await dialog.locator('.ph-options[aria-busy="false"]').waitFor()
  assert.equal(await memory('64 MB').getAttribute('aria-pressed'), 'false')
  await close()
  await page
    .getByRole('region', { name: 'Engine analysis' })
    .getByText('Stockfish 19 Lite')
    .waitFor()
  await openSettings()
  await engine(/^Stockfish 19 The/).check()
  assert.equal(await memory('64 MB').getAttribute('aria-pressed'), 'true')
  await close()
  await button('Match').click()
  await button('Start match').click()
  await page.getByText('White is thinking…').waitFor()
  await page.locator('.ph-status.ph-shimmer').waitFor()
  // Beside the board and in the score, for both players.
  assert.equal(await page.getByText('Stockfish 19', { exact: true }).count(), 4)
  await button('Stop match').click()
  await button('Plyhouse home').click()
  await button('Checkers').click()
  await button('New board').click()
  await openSettings()
  assert.deepEqual(await dialog.locator('label b').allInnerTexts(), ['Regicide'])
  await dialog.getByRole('group', { name: 'Endgame database' }).waitFor()
  const cores = dialog.getByRole('spinbutton', { name: 'Processor cores' })
  await dialog.getByRole('button', { name: 'Raise processor cores' }).click()
  assert.equal(await cores.inputValue(), '2')
  await dialog.getByRole('button', { name: '10 s', exact: true }).click()
  // One switch for everything the computer has, and back.
  const full = dialog.getByRole('switch', { name: 'Full strength' })
  assert.equal(await full.getAttribute('aria-checked'), 'false')
  await full.click()
  assert.equal(await cores.inputValue(), await cores.getAttribute('aria-valuemax'))
  await close()
  await openSettings()
  assert.equal(await full.getAttribute('aria-checked'), 'true')
  assert.equal(
    await dialog.getByRole('button', { name: '10 s', exact: true }).getAttribute('aria-pressed'),
    'true'
  )
  await full.click()
  assert.equal(await cores.inputValue(), '1')
  await close()
}

/** Your own checkers engine analyzes, plays a match against Regicide and can be removed. */
async function addCheckersEngine(page: Page, app: ElectronApplication): Promise<void> {
  const button = (name: string | RegExp): Locator =>
    page.getByRole('button', { name, exact: typeof name === 'string' })
  const dialog = page.getByRole('dialog', { name: 'Engine', exact: true })
  const names = (): Promise<string[]> => dialog.locator('label b').allInnerTexts()
  const openSettings = async (): Promise<void> => {
    await button('Settings').click()
    await button('Engine settings').click()
    await dialog.waitFor()
  }
  const add = async (file: string): Promise<void> => {
    // The system's own window for files cannot be clicked from here.
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, file)
    await dialog.getByRole('button', { name: /^Add your own engine/ }).click()
  }
  const folder = resolve('node_modules/.cache/regicide', `host-${process.platform}-${process.arch}`)
  await button('Checkers').click()
  await button('New board').click()
  await openSettings()
  await add(join(folder, 'CMakeCache.txt'))
  await dialog.getByRole('alert').waitFor()
  await add(join(folder, process.platform === 'win32' ? 'test-engine.dll' : 'test-engine.so'))
  await dialog.getByText('Test Engine 1.0').waitFor()
  assert.equal(await dialog.getByRole('alert').count(), 0)
  assert.deepEqual(await names(), ['Regicide', 'Test Engine 1.0'])
  await dialog.locator('.ph-options[aria-busy="false"]').waitFor()
  await dialog.getByRole('group', { name: 'Memory', exact: true }).first().waitFor()
  await dialog.getByRole('button', { name: 'Done' }).click()
  const analysis = page.getByRole('region', { name: 'Engine analysis' })
  await analysis.getByText('Test Engine 1.0').waitFor()
  await analysis.getByText('12–16').or(analysis.getByText('12-16')).first().waitFor()
  await button('Match').click()
  await page.getByRole('combobox', { name: 'White engine' }).click()
  await page.getByRole('option', { name: 'Regicide' }).click()
  // It has no levels to choose from.
  assert.ok(await page.getByRole('combobox', { name: 'Black strength' }).isDisabled())
  assert.ok(await page.getByRole('combobox', { name: 'White strength' }).isEnabled())
  await page.getByRole('combobox', { name: 'White time' }).click()
  await page.getByRole('option', { name: '0.1s per move' }).click()
  await button('Start match').click()
  await page.getByText('Test Engine 1.0 (0.5s)', { exact: true }).first().waitFor()
  await page.locator('.ph-moves [aria-current="true"]').filter({ hasText: /-/ }).waitFor()
  await button('Stop match').click()
  await openSettings()
  page.once('dialog', (question) => void question.accept())
  await button('Remove Test Engine 1.0').click()
  await dialog.getByRole('radio', { name: /^Regicide/, checked: true }).waitFor()
  assert.deepEqual(await names(), ['Regicide'])
  await dialog.getByRole('button', { name: 'Done' }).click()
}

/**
 * An engine of a library from elsewhere starts only when the user says so, and an engine that
 * doesn't keep to the rules ends the game.
 */
async function askAboutEngine(folder: string): Promise<void> {
  // Windows does not read the first line of a script.
  if (process.platform === 'win32') return
  const path = join(folder, 'strange')
  await writeFile(
    path,
    `#!${process.execPath}
    require('node:fs').writeFileSync(__dirname + '/started', '')
    require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
      if (line === 'uci')
        console.log('id name Strange Engine\\noption name Hash type spin default 16 min 1 max 64\\nuciok')
      if (line === 'isready') console.log('readyok')
      if (line === 'quit') process.exit()
      if (line.startsWith('go')) console.log('bestmove e2e5')
    })`,
    { mode: 0o755 }
  )
  await mkdir(join(folder, 'library'))
  // An older version of the engine had another option.
  const options = { Contempt: 1, Hash: 16 }
  const engine = { id: 'strange', name: 'Strange', path, bundled: false, options }
  await writeFile(join(folder, 'library', 'state.json'), JSON.stringify({ engines: [engine] }))
  await withApp(folder, async (page, app) => {
    const button = (name: string | RegExp): Locator =>
      page.getByRole('button', { name, exact: typeof name === 'string' })
    const settings = page.getByRole('dialog', { name: 'Engine', exact: true })
    const started = (): Promise<boolean> =>
      readFile(join(folder, 'started')).then(
        () => true,
        () => false
      )
    await app.evaluate(({ dialog }, path) => {
      const asked: string[] = []
      Object.assign(globalThis, { asked })
      dialog.showMessageBox = (async (_: unknown, options: { message: string }) => {
        asked.push(options.message)
        return { response: 1, checkboxChecked: false }
      }) as typeof dialog.showMessageBox
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, path)
    const asked = (): Promise<string[]> =>
      app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked)
    await button('New board').click()
    await button('Settings').click()
    await button('Engine settings').click()
    await settings.getByRole('radio', { name: /^Strange/ }).click()
    await settings.getByText('strange may not start. To allow it, add the engine again.').waitFor()
    assert.deepEqual(await asked(), ['Start strange?'])
    assert.equal(await started(), false)
    await settings.getByRole('button', { name: 'Done' }).click()
    // The game waits until the engine works.
    await button('Play').click()
    await button('Start game').click()
    await page.locator('[data-square="e2"]').click()
    await page.locator('[data-square="e4"]').click()
    await page.getByRole('alert').getByText('strange may not start.').waitFor()
    await page.getByText('Paused', { exact: true }).waitFor()
    await button('Settings').click()
    await button('Engine settings').click()
    // Whoever chooses it in the system's own window has said yes.
    await settings.getByRole('button', { name: /^Add your own engine/ }).click()
    await settings.getByText('Strange Engine').waitFor()
    assert.equal((await asked()).length, 1)
    assert.equal(await started(), true)
    const saved = await page.evaluate((engine) => {
      const { api } = window as unknown as { api: PlyhouseAPI }
      return api.updateEngine({ ...engine, options: { ...engine.options, Hash: 32 } })
    }, engine)
    assert.deepEqual(saved.options, { Hash: 32 })
    await settings.getByRole('button', { name: 'Done' }).click()
    await button('Resume').click()
    const alert = page.getByRole('alert').filter({ hasText: 'The game was stopped' })
    await alert.getByText('Strange Engine made an illegal move: e2e5.').waitFor()
    await button('New game').waitFor()
  })
}

/** Only an engine that thinks uses up its time. Here, the test decides when it answers. */
async function keepTime(page: Page, app: ElectronApplication): Promise<void> {
  const button = (name: string | RegExp): Locator =>
    page.getByRole('button', { name, exact: typeof name === 'string' })
  const says = (text: string): Promise<void> => page.getByText(text, { exact: true }).waitFor()
  type Answer = { bestMove: string; elapsedMs: number } | null
  type Waiting = { waiting?: (answer: Answer) => void }
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('plyhouse:search')
    ipcMain.handle(
      'plyhouse:search',
      (_, { id, channel }: SearchRequest) =>
        new Promise((done, fail) => {
          if (channel !== 'play') return
          ;(globalThis as Waiting).waiting = (answer) =>
            answer ? done({ id, lines: [], engineName: '', ...answer }) : fail(new Error('Hung'))
        })
    )
  })
  const asked = (): Promise<void> =>
    waitUntil(() => app.evaluate(() => !!(globalThis as Waiting).waiting))
  const answer = (value: Answer): Promise<void> =>
    app.evaluate((_, value) => {
      const { waiting } = globalThis as Waiting
      delete (globalThis as Waiting).waiting
      waiting!(value)
    }, value)
  const skipMinute = (): Promise<void> =>
    page.evaluate(() => {
      const now = Date.now.bind(Date)
      Date.now = () => now() + 61_000
    })

  await button('Chess').click()
  await button('New board').click()
  await button('Play').click()
  await button('1 min').click()
  await button('Start game').click()
  await page.locator('[data-square="e2"]').click()
  await page.locator('[data-square="e4"]').click()
  await asked()
  await skipMinute()
  await says('0:01')
  await answer({ bestMove: 'e7e5', elapsedMs: 3500 })
  await says('0:57')
  await says('Your move')
  await skipMinute()
  await page.getByText(/^Black wins on time/).waitFor()

  await button('Plyhouse home').click()
  await button(/^Engine match/).click()
  for (const side of ['White', 'Black']) {
    await page.getByRole('combobox', { name: `${side} time`, exact: true }).click()
    await page.getByRole('option', { name: '1 min', exact: true }).click()
  }
  await page.getByRole('spinbutton', { name: 'Number of games' }).click()
  await page.keyboard.type('2')
  await page.keyboard.press('Enter')
  await button('Start match').click()
  await asked()
  await skipMinute()
  await says('0:00')
  await answer(null)
  await page.getByText(/^Game 2 of 2/).waitFor()
  await button('Stop match').click()
}

/** An engine match takes any time and number of games, and starts from the board you set up. */
async function setUpMatch(page: Page): Promise<void> {
  const button = (name: string | RegExp): Locator =>
    page.getByRole('button', { name, exact: typeof name === 'string' })
  const dialog = page.getByRole('dialog', { name: 'Set up a position' })
  const games = page.getByRole('spinbutton', { name: 'Number of games' })
  const from = page.getByRole('combobox', { name: 'Start from' })
  const pick = async (list: Locator, option: string): Promise<void> => {
    await list.click()
    await page.getByRole('option', { name: option, exact: true }).click()
  }
  const time = (side: string): Locator =>
    page.getByRole('combobox', { name: `${side} time`, exact: true })
  const typeTime = async (side: string, seconds: string): Promise<void> => {
    await time(side).click()
    await page
      .getByRole('group', { name: 'Time per move' })
      .getByRole('option', { name: 'Custom…' })
      .click()
    const field = page.getByRole('spinbutton', { name: `${side} seconds per move` })
    await page.waitForFunction((el) => el === document.activeElement, await field.elementHandle())
    await page.keyboard.type(seconds)
    await page.keyboard.press('Enter')
    await field.waitFor({ state: 'hidden' })
  }
  const square = (name: string): Locator => page.locator(`[data-square="${name}"]`)
  await button('Chess').click()
  await button(/^Engine match/).click()
  const setup = page.getByRole('region', { name: 'Engine match' })
  await setup.waitFor()
  for (const side of ['White', 'Black'])
    assert.equal(
      await page.getByRole('combobox', { name: `${side} strength` }).innerText(),
      'Full strength'
    )
  const height = await setup.evaluate((el) => (el as HTMLElement).offsetHeight)
  await typeTime('White', '0,15')
  await typeTime('Black', '0')
  assert.equal(await time('Black').innerText(), '0.1s per move')
  await typeTime('Black', '0.15')
  await games.click()
  await page.keyboard.type('5000')
  await page.keyboard.press('Enter')
  // More than it can play becomes the most it can play. A new number replaces the old one.
  assert.equal(await games.inputValue(), '1000')
  await games.click()
  await page.keyboard.type('7')
  await page.keyboard.press('Enter')
  assert.equal(await games.inputValue(), '7')
  assert.equal(await from.innerText(), 'Starting position')
  // Whoever moves a piece wants to start from there.
  await square('e2').click()
  await square('e4').click()
  await page.getByText('Black to move').waitFor()
  assert.equal(await from.innerText(), 'Position on the board')
  // Nothing can be played from mate.
  const setUp = async (fen: string): Promise<void> => {
    await pick(from, 'Set up a board…')
    await dialog.getByRole('textbox', { name: 'FEN' }).fill(fen)
    await dialog.getByRole('button', { name: 'Use for the match' }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  await setUp('R5k1/5ppp/8/8/8/8/8/6K1 b - - 0 1')
  await setup.getByText(/^This game is over/).waitFor()
  assert.ok(await button('Start match').isDisabled())
  await setUp('4k3/4p3/8/8/8/8/4P3/4K2R w K - 0 1')
  assert.equal(await from.innerText(), 'Position on the board')
  assert.equal(await setup.evaluate((el) => (el as HTMLElement).offsetHeight), height)
  await button('Start match').click()
  await page.getByText('Game 1 of 7 · 0.15s/move').waitFor()
  await page.locator('.ph-moves [aria-current="true"]').waitFor()
  await button('Stop match').click()
  // Back at the position for the next match, with every choice kept.
  await page.getByText('Moves will appear here.').or(page.locator('.ph-moves')).first().waitFor()
  await page.locator('[data-square="h1"] [data-chess-piece]').waitFor()
  assert.equal(await page.locator('.ph-moves [aria-current="true"]').count(), 0)
  assert.equal(await from.innerText(), 'Position on the board')
  // Each engine can have a time of its own, which then tells them apart.
  await pick(time('Black'), '0.1s per move')
  await button('Start match').click()
  await page.getByText('Game 1 of 7', { exact: true }).waitFor()
  await page.getByText('Stockfish 19 (0.15s)', { exact: true }).first().waitFor()
  await page.getByText('Stockfish 19 (0.1s)', { exact: true }).first().waitFor()
  await button('Stop match').click()
  await button('Plyhouse home').click()
  await button(/^Engine match/).click()
  assert.deepEqual(
    [await time('White').innerText(), await time('Black').innerText(), await games.inputValue()],
    ['0.15s per move', '0.1s per move', '7']
  )
  // An engine can also have a clock for the whole game, with extra seconds for each move.
  await time('White').click()
  await page
    .getByRole('group', { name: 'Clock for the game' })
    .getByRole('option', { name: 'Custom…' })
    .click()
  const minutes = page.getByRole('spinbutton', { name: 'White minutes' })
  await page.waitForFunction((el) => el === document.activeElement, await minutes.elementHandle())
  await page.keyboard.type('2')
  await page.keyboard.press('Tab')
  await page.keyboard.type('30')
  await page.keyboard.press('Enter')
  assert.equal(await time('White').innerText(), '2 + 30')
  await button('Start match').click()
  await page.getByText('Stockfish 19 (2 + 30)', { exact: true }).first().waitFor()
  // It thinks for some seconds, then gets 30 more. Its opponent has no clock.
  await page.getByText(/^1:5\d$/).waitFor()
  await page.locator('.ph-moves [aria-current="true"]').waitFor({ timeout: 30_000 })
  await page.getByText(/^2:[0-2]\d$/).waitFor()
  assert.equal(await page.locator('.ph-time').count(), 1)
  await button('Stop match').click()
}

/** Pieces come from the trays or move on the board, with the mouse or with clicks. */
async function setUpPosition(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'Set up a position' })
  const button = (name: string | RegExp): Locator =>
    dialog.getByRole('button', { name, exact: typeof name === 'string' })
  const square = (name: string): Locator => button(new RegExp(`^${name}, `))
  const says = async (name: string, piece: string): Promise<void> =>
    assert.equal(await square(name).getAttribute('aria-label'), `${name}, ${piece}`)
  const middle = async (target: Locator): Promise<[number, number]> => {
    const box = (await target.boundingBox())!
    return [box.x + box.width / 2, box.y + box.height / 2]
  }
  const drag = async (from: Locator, to: [number, number]): Promise<void> => {
    await page.mouse.move(...(await middle(from)))
    await page.mouse.down()
    await page.mouse.move(...to, { steps: 5 })
    await page.mouse.up()
  }
  await page.getByRole('button', { name: 'Set up a position' }).click()
  await dialog.waitFor()
  assert.ok(await dialog.evaluate((el) => el.scrollHeight <= el.clientHeight + 1))
  await button('Clear').click()
  await drag(button('Place white king'), await middle(square('e1')))
  await drag(button('Place black king'), await middle(square('g3')))
  await drag(square('g3'), await middle(square('e6')))
  await says('g3', 'empty')
  await says('e6', 'black king')
  await button('Place white pawn').click()
  await square('b7').click()
  await square('h7').click()
  await drag(square('h7'), [3, 3])
  // The keyboard still works after a drag.
  await button('Place white rook').press('Enter')
  await square('a1').press('Enter')
  await says('a1', 'white rook')
  await square('a1').press('Delete')
  await says('a1', 'empty')
  await says('b7', 'white pawn')
  await says('h7', 'empty')
  assert.equal(
    await dialog.getByLabel('FEN', { exact: true }).inputValue(),
    '8/1P6/4k3/8/8/8/8/4K3 w - - 0 1'
  )
  await button('Open position').click()
  await dialog.waitFor({ state: 'hidden' })
}

/** A pawn on its last square asks on the board what it becomes. */
async function promote(page: Page): Promise<void> {
  const square = (name: string): Locator => page.locator(`[data-square="${name}"]`)
  const choice = page.getByRole('dialog', { name: 'Promote to' })
  const push = async (): Promise<void> => {
    await square('b7').click()
    await square('b8').click()
    await choice.waitFor()
  }
  await push()
  await fadesOut(page.locator('.ph-promotion'), () => page.keyboard.press('Escape'))
  assert.match((await square('b7').getAttribute('aria-label')) ?? '', /white pawn/i)
  await push()
  await choice.getByRole('button', { name: /knight/i }).click()
  assert.match((await square('b8').getAttribute('aria-label')) ?? '', /white knight/i)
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
  const height = (): Promise<number> => about.evaluate((el) => (el as HTMLElement).offsetHeight)
  const opened = await height()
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
  assert.equal(await height(), opened)
  await send('plyhouse:update-notice', { version: '99.0.0', action: 'refuse' })
  await says('Unsigned update. Don’t install it.')
  assert.equal(await button('Download').count(), 0)
  assert.equal(await height(), opened)
  await fadesOut(about, () => page.keyboard.press('Escape'))
  assert.equal(await page.locator('.ph-update').count(), 0)
  await answer({ state: 'unsigned' })
  await send('plyhouse:update-notice', null)
  await page.getByRole('button', { name: 'About Plyhouse' }).click()
  await says('Unsigned update. Don’t install it.')
  await fadesOut(about, () => page.keyboard.press('Escape'))
  // Home leads here too, and makes no room for it.
  const place = (): Promise<unknown> => page.locator('.ph-home-layout').boundingBox()
  const picker = (): Promise<unknown> => page.locator('.ph-game-picker').boundingBox()
  const before = [await place(), await picker()]
  await send('plyhouse:update-notice', { version: '99.0.0', action: 'download' })
  await page.getByRole('button', { name: 'Update to 99.0.0' }).click()
  assert.deepEqual([await place(), await picker()], before)
  await says('Version 99.0.0 is available.')
  await fadesOut(about, () => page.keyboard.press('Escape'))
  await send('plyhouse:update-notice', null)
}

/** Games that cannot be saved stay out, and a full disk keeps nobody in a study. */
async function keepWayOut(page: Page, app: ElectronApplication): Promise<void> {
  const button = (name: string): Locator => page.getByRole('button', { name, exact: true })
  const alert = page.getByRole('alert')
  const home = page.getByRole('main', { name: 'Home' })
  await pasteText(page, `[Event "${'x'.repeat(2001)}"]\n\n1. e4`)
  await alert.getByText('A tag of a game has at most 2,000 characters.').waitFor()
  await pasteText(page, 'This is no game.')
  await alert.getByText('No game found').waitFor()
  await pasteText(page, `1. ${'x'.repeat(20_000)}`)
  await alert.getByText(/^x{40}… can’t be played as the first move\.$/).waitFor()
  assert.ok((await alert.boundingBox())!.height < 100)
  await home.waitFor()

  // No pawn passed a3, which the rules once took for a crash of the whole window.
  await pasteText(page, '4k3/8/8/8/1p6/n7/8/4K3 b - a3 0 1')
  const note = page.getByRole('textbox', { name: 'Note on this move' })
  await note.waitFor()

  await button('File').click()
  await button('Import PGN or FEN').click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('.ph-drop').evaluate((target) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['x'.repeat(3_000_000)], 'game.pgn'))
    target.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  })
  await dialog.getByText('Choose a game or position file smaller than 2 MB.').waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })

  const folder = await mkdtemp(join(tmpdir(), 'plyhouse-export-'))
  try {
    const file = join(folder, 'game.pgn')
    await app.evaluate(({ ipcMain, dialog }, filePath) => {
      ipcMain.removeHandler('plyhouse:save-game')
      ipcMain.handle('plyhouse:save-game', () => Promise.reject(new Error('The disk is full.')))
      dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath })
    }, file)
    await note.fill('Only here')
    await alert
      .filter({ hasText: 'Your study isn’t saved' })
      .getByText('The disk is full.')
      .waitFor()
    // The same trouble again leaves the message where it is.
    await button('Try again').click()
    await page.getByText('Save failed').waitFor()
    assert.equal(await alert.count(), 1)
    await button('File').click()
    await button('Export PGN').click()
    await waitUntil(async () =>
      (await readFile(file, 'utf8').catch(() => '')).includes('Only here')
    )
    const questions: string[] = []
    const leave = async (accept: boolean): Promise<void> => {
      page.once('dialog', (question) => {
        questions.push(question.message())
        void (accept ? question.accept() : question.dismiss())
      })
      await button('File').click()
      await button('New study').click()
      await waitUntil(() => questions.length === (accept ? 2 : 1))
    }
    await leave(false)
    assert.equal(await note.inputValue(), 'Only here')
    await leave(true)
    await page.waitForFunction(
      () => document.querySelector<HTMLTextAreaElement>('.ph-note')?.value === ''
    )
    assert.match(questions[1], /The disk is full\.\s+Leave anyway and lose the unsaved changes\?$/)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
  page.once('dialog', (question) => void question.accept())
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
  await click('Ply board')
  const ply = await squareColors()
  await page.getByRole('tab', { name: 'Colors' }).click()
  await page.getByLabel('Custom color').fill('#ca5f3d')
  assert.equal(await squareColors(), ply)
  await page.getByRole('tab', { name: 'Sounds' }).click()
  await click('Discs')
  const volume = page.getByRole('slider', { name: 'Sound volume' })
  await volume.press('ArrowLeft')
  await volume.press('ArrowLeft')
  assert.equal(await volume.getAttribute('aria-valuenow'), '73')
  await click('Capture')
  await page.getByRole('tab', { name: 'Pieces' }).click()
  await click('Boxwood pieces')
  await dialog.getByRole('button', { name: 'Checkers' }).click()
  const disc = dialog.locator('.ph-ck-piece').first()
  const plain = await disc.getAttribute('src')
  await click('Tournament pieces')
  assert.notEqual(await disc.getAttribute('src'), plain)
  await click('Reset pieces')
  assert.equal(await disc.getAttribute('src'), plain)
  await click('Tournament pieces')
  // Each game keeps its own pieces.
  await dialog.getByRole('button', { name: 'Chess' }).click()
  assert.equal(await button('Boxwood pieces').getAttribute('aria-pressed'), 'true')
  await click('Cburnett pieces')
  await click('Done')
  await click(/^Analyze a game/)
  await pasteText(page, GAME)
  await dialog.getByText('3 moves', { exact: false }).waitFor()
  await dialog.getByRole('button', { name: 'Analyze', exact: true }).click()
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
  await click('Close')
  assert.equal(await button('Analyze').getAttribute('aria-pressed'), 'true')
  await click('Plyhouse home')
  await click(/^Analyze a game/)
  await click('Type moves')
  const input = dialog.getByRole('textbox')
  await input.fill('1. e4 oops')
  await dialog.getByRole('button', { name: 'Analyze', exact: true }).click()
  await dialog.getByRole('alert').waitFor()
  assert.equal(await input.inputValue(), '1. e4 oops')
  await click('Back')
  assert.equal(await dialog.getByRole('alert').count(), 0)
  await click('Close')
  await click('Library')
  const search = dialog.getByRole('textbox', { name: 'Search studies' })
  await search.fill('nothing like this')
  await dialog.getByText('No studies match “nothing like this”.').waitFor()
  await search.fill('')
  await dialog.getByRole('button', { name: /^Open / }).waitFor()
  await fadesOut(dialog, () => click('Close'))
  await setUpPosition(page)
  await promote(page)
  await click('Plyhouse home')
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
  await fadesOut(dialog, () => click('Stay'))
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
  // Switching between the games moves nothing, though one has more studies and only it has moves.
  const places = (): Promise<string[]> =>
    page.evaluate(() =>
      [
        '.ph-preview-board',
        '#play-heading',
        '.ph-opponent',
        '#study-heading',
        '#recent-heading'
      ].map((part) => {
        const box = document.querySelector(part)!.getBoundingClientRect()
        return `${part} ${Math.round(box.x)} ${Math.round(box.y)}`
      })
    )
  const checkersPlaces = await places()
  await click('Chess')
  // The chess study is not the open one, but it can be replayed as well.
  await page.getByRole('group', { name: 'Replay moves' }).waitFor()
  assert.deepEqual(await places(), checkersPlaces)
  await click(/^Play a friend/)
  // The custom time takes the place of the others, so the dialog stays as it is.
  const dialogHeight = await dialog.evaluate((el) => (el as HTMLElement).offsetHeight)
  await click('Custom')
  assert.equal(await dialog.evaluate((el) => (el as HTMLElement).offsetHeight), dialogHeight)
  // The first field is ready to type in. Each player can have an own time, or none.
  for (const text of ['25', '1', '0']) {
    await page.keyboard.type(text)
    await page.keyboard.press('Tab')
  }
  await click('Presets')
  assert.equal(await button('Custom').getAttribute('aria-pressed'), 'true')
  await click('Custom')
  for (const [name, value] of [
    ['Minutes for white', '25'],
    ['Extra seconds for white', '1'],
    ['Minutes for black', '∞']
  ])
    assert.equal(await dialog.getByRole('spinbutton', { name }).inputValue(), value)
  await click('Start game')
  await page.getByText('25:00', { exact: true }).waitFor()
  await page.getByText('∞', { exact: true }).waitFor()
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

/** What a script would find that got into the window through a stranger's game or picture. */
async function confinePage(page: Page, app: ElectronApplication): Promise<void> {
  const elsewhere = pathToFileURL(resolve('package.json')).href
  const found = await page.evaluate(async (file) => {
    const [own, other] = await Promise.allSettled([fetch(window.location.href), fetch(file)])
    const states = ['camera', 'microphone', 'clipboard-read', 'notifications'].map(
      async (name) =>
        (await navigator.permissions.query({ name: name as PermissionName })).state === 'granted'
    )
    return {
      own: own.status === 'fulfilled',
      file: other.status === 'fulfilled',
      devices: (await Promise.all(states)).some(Boolean)
    }
  }, elsewhere)
  assert.deepEqual(found, { own: true, file: false, devices: false })
  // "Start again" after a crash, in a window that was opened with About Plyhouse.
  await page.evaluate(() => {
    window.location.hash = 'about'
    window.location.reload()
  })
  await page.getByRole('dialog', { name: 'Plyhouse', exact: true }).waitFor()
  // A page that hangs can't answer. People can still close it.
  const child = app.process()
  const closed = new Promise((done) => child.once('exit', done))
  const asked = await app.evaluate(async ({ app, dialog, BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    void window.webContents.executeJavaScript('setTimeout(() => { for (;;); }, 20)')
    await new Promise((done) => setTimeout(done, 200))
    return new Promise<string>((done) => {
      dialog.showMessageBox = (async (_: unknown, options: { message: string }) => {
        setTimeout(() => done(options.message))
        return { response: 1, checkboxChecked: false }
      }) as typeof dialog.showMessageBox
      app.quit()
    })
  })
  assert.equal(asked, 'Plyhouse is not responding.')
  await closed
}

/** A chess set from a folder of the user's own. It stays when the folder goes. */
async function bringPieces(page: Page, app: ElectronApplication, folder: string): Promise<void> {
  const set = join(folder, 'Night owls')
  await mkdir(set)
  const names = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' }
  const club = 'src/renderer/src/assets/pieces/club'
  for (const [letter, name] of Object.entries(names)) {
    await cp(`${club}/w${letter}.svg`, join(set, `white-${name}.svg`))
    await cp(`${club}/b${letter}.svg`, join(set, `b${letter.toUpperCase()}.svg`))
  }
  await rename(join(set, 'bN.svg'), join(folder, 'bN.svg'))
  const dialog = page.getByRole('dialog', { name: 'Customize Plyhouse' })
  const button = (name: string): Locator => dialog.getByRole('button', { name, exact: true })
  const preview = dialog.locator('[data-square="e8"] img')
  await page.getByRole('button', { name: 'Chess', exact: true }).click()
  await page.getByRole('button', { name: 'Customize' }).click()
  await dialog.getByRole('tab', { name: 'Pieces' }).click()
  // The system's own window for folders cannot be clicked from here.
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, set)
  await button('Add your own pieces').click()
  await dialog.getByText('This folder has no picture of the black knight.').waitFor()
  await writeFile(join(set, 'bN.png'), 'This is no picture.')
  await button('Add your own pieces').click()
  await dialog.getByText('bN.png is not a picture that Plyhouse can show.').waitFor()
  assert.equal(await button('Cburnett pieces').getAttribute('aria-pressed'), 'true')
  // With two files for a piece, the drawing wins.
  await rename(join(folder, 'bN.svg'), join(set, 'bN.svg'))
  await button('Add your own pieces').click()
  await dialog.locator('button[aria-label="Night owls pieces"][aria-pressed="true"]').waitFor()
  assert.equal(await dialog.getByRole('alert').count(), 0)
  assert.match((await preview.getAttribute('src')) ?? '', /^data:image\/webp;base64,/)
  assert.ok(await preview.evaluate((image: HTMLImageElement) => image.naturalWidth === 384))
  await button('Done').click()
  await rm(set, { recursive: true })
}

/** After a restart, they are still there until they are removed. */
async function removePieces(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'Customize Plyhouse' })
  const button = (name: string): Locator => dialog.getByRole('button', { name, exact: true })
  const shown = dialog.locator('[data-square="e8"] img')
  await page.getByRole('button', { name: 'Chess', exact: true }).click()
  await page.getByRole('button', { name: 'Customize' }).click()
  await dialog.getByRole('tab', { name: 'Pieces' }).click()
  assert.equal(await button('Night owls pieces').getAttribute('aria-pressed'), 'true')
  assert.match((await shown.getAttribute('src')) ?? '', /^data:image\/webp;base64,/)
  page.once('dialog', (question) => void question.accept())
  await button('Remove these pieces').click()
  await dialog.locator('button[aria-label="Cburnett pieces"][aria-pressed="true"]').waitFor()
  assert.equal(await button('Night owls pieces').count(), 0)
  assert.doesNotMatch((await shown.getAttribute('src')) ?? '', /^data:/)
  await dialog.getByRole('tab', { name: 'Boards' }).click()
  await button('God Emperor board').click()
  const board = dialog.locator('[data-board-style="god-emperor"]')
  await board.waitFor()
  assert.match(
    await board.evaluate((element) => getComputedStyle(element).backgroundImage),
    /god-emperor.*\.avif/
  )
  await button('Done').click()
}

/** Home lists a copied library as it was known last. What has become different follows by itself. */
async function openCopiedLibrary(folder: string): Promise<void> {
  const games = join(folder, 'library', 'games')
  await mkdir(games, { recursive: true })
  const studies = Array.from({ length: 150 }, (_, i) => ({
    ...importPgn(GAME),
    title: `Study ${i}`,
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 150 - i)).toISOString()
  }))
  const write = async (time?: Date): Promise<void> => {
    for (const study of studies) {
      const file = join(games, `${study.id}.json`)
      await writeFile(file, JSON.stringify(study))
      if (time) await utimes(file, time, time)
    }
  }
  await write()
  await new Storage(join(folder, 'library')).initialize()
  studies[0].title = 'Other 0'
  await write(new Date(Date.UTC(2027, 0, 1)))
  // The file that a start reads last holds the study that Home shows first.
  await utimes(join(games, `${studies[0].id}.json`), 1, 1)
  await withApp(folder, async (page) => {
    const recent = page.locator('.ph-recents li')
    await recent.filter({ hasText: 'Other 0' }).waitFor()
    assert.match(await recent.first().innerText(), /^Other 0/)
    await page.getByRole('button', { name: '150 chess studies' }).click()
    await page.getByPlaceholder('Search 150 studies').fill('Other')
    await page.getByRole('button', { name: 'Open Other 0' }).waitFor()
  })
}

/** Plyhouse in a folder whose name looks different in an address. */
async function moveTo(parent: string): Promise<string> {
  const folder = join(parent, 'a~b [1] 100%')
  for (const part of ['out', 'package.json', 'resources/icon.png'])
    await cp(part, join(folder, part), { recursive: true })
  await symlink(resolve('node_modules'), join(folder, 'node_modules'), 'junction')
  return folder
}

async function main(): Promise<void> {
  const library = await mkdtemp(join(tmpdir(), 'plyhouse-player-'))
  const pictures = await mkdtemp(join(tmpdir(), 'plyhouse-pictures-'))
  const sounds = await mkdtemp(join(tmpdir(), 'plyhouse-sounds-'))
  const foreign = await mkdtemp(join(tmpdir(), 'plyhouse-foreign-'))
  const elsewhere = await mkdtemp(join(tmpdir(), 'plyhouse-elsewhere-'))
  const copied = await mkdtemp(join(tmpdir(), 'plyhouse-copied-'))
  try {
    await openCopiedLibrary(copied)
    await withApp(pictures, readScreenshots)
    await withApp(pictures, drawOnBoards)
    await withApp(pictures, leavePageAlone)
    await withApp(pictures, (page, app) => bringPieces(page, app, elsewhere))
    await withApp(pictures, removePieces)
    await withApp(pictures, confinePage, await moveTo(elsewhere))
    await keepLastSetting(elsewhere)
    await withApp(sounds, hearAnalysis)
    await withApp(sounds, checkEngines)
    await withApp(sounds, addCheckersEngine)
    await askAboutEngine(foreign)
    await withApp(sounds, answerAtOnce)
    await withApp(sounds, keepTime)
    await withApp(sounds, setUpMatch)
    await withApp(sounds, checkVersion)
    await withApp(sounds, keepWayOut)
    await withApp(sounds, passMove)
    await withApp(sounds, markMoves)
    await withApp(sounds, reviewAgain)
    await withApp(sounds, keepMates)
    await withApp(sounds, gradeCheckers)
    await withApp(sounds, namePlayers)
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
      await page.getByRole('tab', { name: 'Pieces' }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Checkers' }).click()
      assert.equal(
        await page.getByRole('button', { name: 'Tournament pieces' }).getAttribute('aria-pressed'),
        'true'
      )
      await page.getByRole('button', { name: 'Done' }).click()
    })
    console.log(
      'Copied library, preview, screenshots, closed-in page, last setting, sounds, drawings, open dialogs and lists, own chess pieces, passed moves, move grades, reviews from memory, players, version check, engine names, own checkers engines, engines that need a yes, replies at a level, draw offers, clocks, engine matches, unsaved studies, import, game controls, local chess and checkers, saved study, color, audio and piece preferences passed.'
    )
  } finally {
    await rm(library, { recursive: true, force: true, maxRetries: 5 })
    await rm(pictures, { recursive: true, force: true, maxRetries: 5 })
    await rm(sounds, { recursive: true, force: true, maxRetries: 5 })
    await rm(foreign, { recursive: true, force: true, maxRetries: 5 })
    await rm(elsewhere, { recursive: true, force: true, maxRetries: 5 })
    await rm(copied, { recursive: true, force: true, maxRetries: 5 })
  }
}
void main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
