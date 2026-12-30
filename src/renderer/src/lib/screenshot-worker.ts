import {
  UnsupportedBoard,
  looksAt,
  readScreenshot,
  type Look,
  type ScreenshotPosition
} from '../../../shared/screenshot'
import type { ScreenshotReply, ScreenshotRequest } from './screenshot-reader'

function getPixels(bitmap: ImageBitmap, { width, height }: Look): ImageData {
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('No canvas for the picture.')
  context.drawImage(bitmap, 0, 0, width, height)
  const picture = context.getImageData(0, 0, width, height)
  // Gives its memory back, as below.
  canvas.width = 0
  return picture
}

async function readPicture(file: Blob): Promise<ScreenshotPosition | null> {
  const bitmap = await createImageBitmap(file)
  let found: ScreenshotPosition | null = null
  try {
    const looks = looksAt(bitmap.width, bitmap.height)
    for (const look of looks) {
      const picture = getPixels(bitmap, look)
      if (look === looks.at(-1)) bitmap.close()
      try {
        const position = await readScreenshot(picture, look.closely)
        if (position && !position.problem) return position
        found = position ?? found
      } finally {
        // Up to 100 MB, which would otherwise stay until something else needs the memory: the reader
        // itself makes hardly any garbage.
        picture.data.buffer.transfer(0)
      }
    }
    return found
  } finally {
    bitmap.close()
  }
}

async function read({ id, picture }: ScreenshotRequest): Promise<ScreenshotReply> {
  try {
    return { id, position: await readPicture(picture) }
  } catch (error) {
    return { id, problem: error instanceof UnsupportedBoard ? error.message : null }
  }
}

addEventListener('message', ({ data }: MessageEvent<ScreenshotRequest>) => {
  void read(data).then((reply) => postMessage(reply))
})
