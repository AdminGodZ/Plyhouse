import { readFileSync } from 'node:fs'
import { expect, type Locator, type Page } from '@playwright/test'
import { test } from './test'

/** The middle of a square, given as on the board seen from White's side. */
async function middle(board: Locator, square: string): Promise<{ x: number; y: number }> {
  const box = (await board.boundingBox())!
  const [column, row] = ['abcdefgh'.indexOf(square[0]), 8 - Number(square[1])]
  return {
    x: box.x + ((column + 0.5) * box.width) / 8,
    y: box.y + ((row + 0.5) * box.height) / 8
  }
}

const puzzle = (page: Page): Locator => page.locator('#puzzle')
const says = (page: Page): Locator => puzzle(page).getByRole('status')

test('the page opens without errors and fits the screen', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
  page.on('response', (response) => response.status() >= 400 && errors.push(response.url()))
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Chess\s*and\s*Checkers/)
  await page.evaluate(() => document.fonts.ready)
  expect(await page.evaluate(() => document.fonts.check('1em "Mona Sans Variable"'))).toBe(true)
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  )
  expect(overflow).toBeLessThanOrEqual(0)
  expect(errors).toEqual([])
})

test('the page names its address and has a preview picture', async ({ page, request }) => {
  await page.goto('/')
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute(
    'href',
    'https://plyhouse.admingod.ch/'
  )
  const picture = await page.locator('meta[property="og:image"]').getAttribute('content')
  expect(picture).toMatch(/^https:\/\/plyhouse\.admingod\.ch\/_astro\/.+\.jpg$/)
  const response = await request.get(new URL(picture!).pathname)
  expect(response.headers()['content-type']).toBe('image/jpeg')
})

test('every system has its files, named as the packages are', async ({ page }) => {
  const names = readFileSync('../electron-builder.yml', 'utf8').matchAll(/artifactName: (.+)/g)
  const patterns = [...names].map(([, name]) =>
    name
      .replace('${name}', 'plyhouse')
      .replace(/\$\{(arch|ext)\}/g, '\\w+')
      .replace('.', '\\.')
  )
  await page.goto('/')
  const links = page.locator('#download .files a')
  await expect(links).toHaveCount(5)
  for (const link of await links.all())
    await expect(link).toHaveAttribute(
      'href',
      new RegExp(`/Plyhouse/releases/latest/download/(${patterns.join('|')})$`)
    )
})

test('the boards are there without script', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  await page.goto('/')
  await expect(page.locator('#puzzle .piece')).toHaveCount(28)
  await expect(page.locator('#jump .piece')).toHaveCount(19)
  await expect(page.locator('#review .piece')).toHaveCount(27)
  await expect(says(page)).toContainText('White to move')
  await context.close()
})

test('Plyhouse grades the move you play', async ({ page, isMobile }) => {
  await page.goto('/')
  const board = puzzle(page).locator('.board')
  const [from, to] = [await middle(board, 'b3'), await middle(board, 'b5')]
  if (isMobile) {
    await page.touchscreen.tap(from.x, from.y)
    await expect(board.locator('.square-target')).not.toHaveCount(0)
    await page.touchscreen.tap(to.x, to.y)
  } else {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 6 })
    await page.mouse.up()
  }
  await expect(says(page)).toContainText('Blunder: Qxb5')
  await expect(board.locator('.badge')).toHaveText('??')
  await expect(board.locator('.arrow')).toBeVisible()
  await puzzle(page).getByRole('button', { name: 'Try again' }).click()
  await expect(says(page)).toContainText('White to move')
  await expect(board.locator('.badge')).toHaveCount(0)
  await expect(board.locator('.piece:not(.leaving)')).toHaveCount(28)
})

test('the keyboard finds the brilliant move, and the review plays on from it', async ({ page }) => {
  await page.goto('/')
  await puzzle(page).getByRole('button', { name: 'c3, white knight' }).focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(puzzle(page).getByRole('button', { name: 'b5, black pawn' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(says(page)).toContainText('Brilliant: Nxb5')
  await puzzle(page).getByRole('button', { name: 'See the rest' }).click()
  await expect(page.locator('#review .name')).toHaveText('10…cxb5', { timeout: 6000 })
  await expect(page.locator('#review').getByRole('button', { name: 'Pause' })).toBeVisible()
})

test('the heading switches to checkers', async ({ page }) => {
  await page.goto('/')
  const jump = page.locator('#jump')
  await expect(jump).toHaveAttribute('inert', '')
  await page.getByRole('button', { name: 'Checkers', exact: true }).click()
  await expect(jump).not.toHaveAttribute('inert', '')
  await expect(puzzle(page)).toHaveAttribute('inert', '')
  await jump.getByRole('button', { name: 'Show me' }).click()
  await expect(jump.getByRole('status')).toContainText('27x18x11x2')
  await expect(jump.locator('.piece:not(.leaving)')).toHaveCount(16)
  await jump.getByRole('button', { name: 'Play it again' }).click()
  await expect(jump.locator('.piece:not(.leaving)')).toHaveCount(19)
})

test('the review steps through the game', async ({ page }) => {
  await page.goto('/')
  const review = page.locator('#review')
  const slider = review.getByRole('slider', { name: 'Move in the game' })
  await expect(review.locator('.name')).toHaveText('10. Nxb5')
  await expect(review.locator('.badge')).toHaveText('!!')
  await review.getByRole('button', { name: 'Previous move' }).click()
  await expect(review.locator('.name')).toHaveText('9…b5')
  await slider.focus()
  await page.keyboard.press('End')
  await expect(review.locator('.name')).toHaveText('17. Rd8#')
  await expect(review.locator('.says')).toContainText('Checkmate.')
  await expect(review.getByRole('button', { name: 'Next move' })).toBeDisabled()
  await page.keyboard.press('Home')
  await expect(review.locator('.name')).toHaveText('Start')
  await expect(review.locator('.grade')).toBeHidden()
  await expect(review.locator('.piece:not(.leaving)')).toHaveCount(32)
})

test('the side turns the boards and is remembered', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.goto('/')
  const board = puzzle(page).locator('.board')
  const king = board.locator('[data-piece="K"].piece')
  const row = async (): Promise<number> => {
    const [outer, inner] = [(await board.boundingBox())!, (await king.boundingBox())!]
    return Math.round(((inner.y - outer.y) / outer.height) * 8)
  }
  const ground = (): Promise<string> =>
    page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  const black = page.getByRole('button', { name: 'Black', exact: true })
  expect(await row()).toBe(7)
  expect(await ground()).toBe('rgb(255, 255, 255)')
  await black.click()
  await expect(black).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(row).toBe(0)
  expect(await ground()).toBe('rgb(13, 22, 53)')
  await page.reload()
  await expect(black).toHaveAttribute('aria-pressed', 'true')
  expect(await row()).toBe(0)
  await puzzle(page).getByRole('button', { name: 'Show me' }).click()
  await expect(says(page)).toContainText('Brilliant')
})

test('a dark system starts on the side of Black', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Black', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await expect(puzzle(page).locator('.for-black').first()).toHaveCSS('opacity', '1')
  await expect(puzzle(page).locator('.for-white').first()).toHaveCSS('opacity', '0')
})

test('the pickers change every board', async ({ page }) => {
  await page.goto('/')
  const rook = page.locator('#puzzle [data-piece="R"] img').first()
  const before = await rook.getAttribute('src')
  await page.getByRole('radio', { name: 'Boxwood' }).check({ force: true })
  await expect(rook).not.toHaveAttribute('src', before!)
  await page.getByRole('radio', { name: 'Ply' }).check({ force: true })
  await expect(page.locator('#review .board')).toHaveCSS('background-image', /ply.*\.svg/)
  await page.getByRole('radio', { name: 'Translucent' }).check({ force: true })
  await expect(page.locator('#review .board')).toHaveCSS('background-image', /data:image\/svg/)
  // A piece drawn after the change comes from the new set too.
  await page.locator('#review').getByRole('slider').focus()
  await page.keyboard.press('Home')
  const sources = await page
    .locator('#review .piece:not(.leaving) img[data-piece="R"]')
    .evaluateAll((images) => new Set(images.map((image) => (image as HTMLImageElement).src)).size)
  expect(sources).toBe(1)
})
