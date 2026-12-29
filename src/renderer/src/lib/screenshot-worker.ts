import { UnsupportedBoard, readScreenshot } from '../../../shared/screenshot'
import type { ScreenshotReply, ScreenshotRequest } from './screenshot-reader'

/** Bigger pictures shrink first. A 5K screen fits, and reading more only takes longer. */
const LARGEST_SIDE = 5200

async function decodePicture(file: Blob): Promise<ImageData> {
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, LARGEST_SIDE / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('No canvas for the picture.')
    context.drawImage(bitmap, 0, 0, width, height)
    const picture = context.getImageData(0, 0, width, height)
    // Gives its memory back, as below.
    canvas.width = 0
    return picture
  } finally {
    bitmap.close()
  }
}

async function read({ id, picture }: ScreenshotRequest): Promise<ScreenshotReply> {
  let decoded: ImageData | undefined
  try {
    decoded = await decodePicture(picture)
    return { id, position: await readScreenshot(decoded) }
  } catch (error) {
    return { id, problem: error instanceof UnsupportedBoard ? error.message : null }
  } finally {
    // Up to 100 MB, which would otherwise stay until something else needs the memory: the reader
    // itself makes hardly any garbage.
    decoded?.data.buffer.transfer(0)
  }
}

addEventListener('message', ({ data }: MessageEvent<ScreenshotRequest>) => {
  void read(data).then((reply) => postMessage(reply))
})
