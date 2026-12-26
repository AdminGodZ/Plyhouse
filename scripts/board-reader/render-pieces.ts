/**
 * Draws every piece as a 192-pixel picture, for the training script:
 *
 *   node --import tsx scripts/board-reader/render-pieces.ts <folder> [folder with more sets]
 *
 * A set is a folder with wk.svg, wq.svg and so on. Plyhouse's own sets are always included. Needs a
 * Chromium for Playwright (`npx playwright install chromium`).
 */
import { mkdir, readFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const SIZE = 192
const [out, more] = process.argv.slice(2)
if (!out) throw new Error('Name the folder for the pictures.')
const own = resolve(__dirname, '../../src/renderer/src/assets/pieces')

async function main(): Promise<void> {
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: SIZE, height: SIZE } })
  for (const root of more ? [own, more] : [own])
    for (const set of await readdir(root)) {
      await mkdir(join(out, set), { recursive: true })
      for (const file of await readdir(join(root, set))) {
        if (!/^[wb][kqrbnp]\.svg$/.test(file)) continue
        const svg = (await readFile(join(root, set, file))).toString('base64')
        await page.setContent(
          `<body style="margin:0"><img width="${SIZE}" height="${SIZE}" src="data:image/svg+xml;base64,${svg}">`
        )
        await page.waitForFunction(() => document.images[0].naturalWidth > 0)
        await page.screenshot({
          path: join(out, set, file.replace('.svg', '.png')),
          omitBackground: true
        })
      }
    }
  await browser.close()
}
void main()
