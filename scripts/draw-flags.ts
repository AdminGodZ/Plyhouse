/**
 * Puts the flags of src/shared/countries.ts on one picture, src/renderer/src/assets/flags.avif, in
 * the order of that list: 16 flags per row, each in a box of 42 x 30 pixels, twice the size it is
 * shown in. A flag keeps its own shape, a fine grey edge sets it off from any background, and a pixel
 * around it stays empty, so that nothing of its neighbors shows.
 *
 *   git clone https://github.com/hampusborgos/country-flags
 *   npm ci --prefix site
 *   node --import tsx scripts/draw-flags.ts country-flags/svg
 *
 * The flags there come from Wikimedia Commons and are in the public domain. The app has them as of
 * commit c09927e. Drawing takes sharp, which comes with the website.
 */
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { COUNTRIES, FLAG_COLUMNS, FLAG_ROWS } from '../src/shared/countries'

const sharp = createRequire(resolve(import.meta.dirname, '../site/package.json'))('sharp')
const folder = process.argv[2]
if (!folder) throw new Error('Name the folder with the flags, such as country-flags/svg.')
const BOX_WIDTH = 42
const BOX_HEIGHT = 30
const WIDTH = BOX_WIDTH - 2
const HEIGHT = BOX_HEIGHT - 2
const RADIUS = 3
/** Some flags are drawn thousands of units wide. */
const open = (file: string, options?: object): ReturnType<typeof sharp> =>
  sharp(file, { ...options, unlimited: true, limitInputPixels: false })

async function drawFlag(
  code: string,
  i: number
): Promise<{ input: Buffer; left: number; top: number }> {
  const file = join(folder, `${code}.svg`)
  const density = (72 * WIDTH * 8) / (await open(file).metadata()).width
  const large = await open(file, { density: Math.min(2400, Math.max(1, density)) })
    .resize(WIDTH * 4, HEIGHT * 4, { fit: 'inside' })
    .png()
    .toBuffer()
  const { data, info } = await sharp(large)
    .resize(WIDTH, HEIGHT, { fit: 'inside' })
    .ensureAlpha()
    .png()
    .toBuffer({ resolveWithObject: true })
  const { width, height } = info
  const shape = (rect: string): Buffer =>
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <rect rx="${RADIUS}" ${rect}/></svg>`)
  let input = data
  // Nepal's flag isn't a rectangle.
  if ((await sharp(data).stats()).channels[3].mean > 240) {
    const edged = await sharp(data)
      .composite([
        {
          input: shape(
            `x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" fill="none" stroke="#808080" stroke-opacity="0.45"`
          )
        }
      ])
      .png()
      .toBuffer()
    input = await sharp(edged)
      .composite([{ input: shape(`width="${width}" height="${height}"`), blend: 'dest-in' }])
      .png()
      .toBuffer()
  }
  return {
    input,
    left: (i % FLAG_COLUMNS) * BOX_WIDTH + Math.floor((BOX_WIDTH - width) / 2),
    top: Math.floor(i / FLAG_COLUMNS) * BOX_HEIGHT + Math.floor((BOX_HEIGHT - height) / 2)
  }
}

const { size } = await sharp({
  create: {
    width: FLAG_COLUMNS * BOX_WIDTH,
    height: FLAG_ROWS * BOX_HEIGHT,
    channels: 4,
    background: '#00000000'
  }
})
  .composite(await Promise.all(COUNTRIES.map(drawFlag)))
  .avif({ quality: 65, effort: 9, chromaSubsampling: '4:4:4' })
  .toFile(resolve(import.meta.dirname, '../src/renderer/src/assets/flags.avif'))
console.log(`${COUNTRIES.length} flags: ${(size / 1024).toFixed(1)} kB`)
