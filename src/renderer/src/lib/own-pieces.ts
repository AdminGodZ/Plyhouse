import {
  PIECE_CODES,
  type OwnPieces,
  type PieceCode,
  type PieceFolder
} from '../../../shared/own-pieces'

/** Sharp on the largest board of a high-resolution screen. */
const SIZE = 384

const dataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

/** A square picture that shows all of the file's, at most `SIZE` pixels wide. */
async function squarePicture({
  file,
  type,
  bytes
}: PieceFolder['files'][PieceCode]): Promise<string> {
  const image = new Image()
  image.src = await dataUrl(new Blob([bytes], { type }))
  await image.decode().catch(() => {
    throw new Error(`${file} is not a picture that Plyhouse can show.`)
  })
  // A drawing without a size of its own is square, and it can be as large as needed.
  const width = image.naturalWidth || SIZE
  const height = image.naturalHeight || SIZE
  const longest = Math.max(width, height)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = type === 'image/svg+xml' ? SIZE : Math.min(SIZE, longest)
  const scale = canvas.width / longest
  const context = canvas.getContext('2d')!
  context.imageSmoothingQuality = 'high'
  context.drawImage(
    image,
    (canvas.width - width * scale) / 2,
    (canvas.height - height * scale) / 2,
    width * scale,
    height * scale
  )
  return canvas.toDataURL('image/webp', 0.9)
}

/**
 * Makes a chess set of the pictures in a folder. The page draws them itself, so no file from
 * outside is ever opened where Plyhouse has access to the computer.
 */
export async function drawOwnPieces({ name, files }: PieceFolder): Promise<Omit<OwnPieces, 'id'>> {
  const pictures = await Promise.all(
    PIECE_CODES.map(async (code) => [code, await squarePicture(files[code])] as const)
  )
  return { name, pictures: Object.fromEntries(pictures) as OwnPieces['pictures'] }
}
