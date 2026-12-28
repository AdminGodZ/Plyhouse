import { UnsupportedBoard, readScreenshot, type Picture } from '../../../shared/screenshot'
import type { ScreenshotReply, ScreenshotRequest } from './screenshot-reader'

/** Bigger pictures shrink first. A 5K screen fits, and reading more only takes longer. */
const LARGEST_SIDE = 5200

async function decodePicture(file: Blob): Promise<Picture> {
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, LARGEST_SIDE / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const context = new OffscreenCanvas(width, height).getContext('2d', {
      willReadFrequently: true
    })
    if (!context) throw new Error('This picture could not be opened.')
    context.drawImage(bitmap, 0, 0, width, height)
    return context.getImageData(0, 0, width, height)
  } finally {
    bitmap.close()
  }
}

async function read({ id, picture }: ScreenshotRequest): Promise<ScreenshotReply> {
  try {
    return { id, position: await readScreenshot(await decodePicture(picture)) }
  } catch (error) {
    const known = error instanceof UnsupportedBoard
    return { id, problem: known ? error.message : 'This picture could not be opened.' }
  }
}

addEventListener('message', ({ data }: MessageEvent<ScreenshotRequest>) => {
  void read(data).then((reply) => postMessage(reply))
})
