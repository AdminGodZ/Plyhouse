import type { Picture } from '../../../shared/screenshot'

/** Bigger pictures shrink first. A 5K screen fits, and reading more only takes longer. */
const LARGEST_SIDE = 5200

/** The first picture among pasted or dropped files. */
export function pictureIn(data: DataTransfer | null): File | null {
  return [...(data?.files ?? [])].find((file) => file.type.startsWith('image/')) ?? null
}

export async function decodePicture(file: Blob): Promise<Picture> {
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
