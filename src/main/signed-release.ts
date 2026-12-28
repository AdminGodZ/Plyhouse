import { createPublicKey, verify } from 'node:crypto'

/** What Plyhouse's owner signs: a version, and the SHA-512 of each of its downloads by name. */
export interface Release {
  version: string
  files: Record<string, string>
}

/** The newest release does not come from Plyhouse's owner, or somebody changed it. */
export class UnsignedRelease extends Error {}

/** The exact words that are signed. */
export const releaseText = ({ version, files }: Release): string =>
  JSON.stringify({ version, files })

/** The file `signature.json` of a release. Throws unless one of the `keys` signed it. */
export function readRelease(text: string, keys: string[]): Release {
  try {
    const { version, files, signature } = JSON.parse(text)
    const words = Buffer.from(releaseText({ version, files }))
    const signed = keys.some((key) =>
      verify(
        'sha256',
        words,
        createPublicKey({ key: Buffer.from(key, 'base64'), type: 'spki', format: 'der' }),
        Buffer.from(signature, 'base64')
      )
    )
    if (signed) return { version, files }
  } catch {
    // Not even a signature.
  }
  throw new UnsignedRelease('The newest release is not signed by Plyhouse.')
}

/** What electron-updater read from latest.yml. */
interface Offer {
  version: string
  files?: { url: string; sha512?: string; size?: number; blockMapSize?: number }[]
  packages?: unknown
}

/**
 * Only the signed `file` stays in the offer, with its signed SHA-512. Whatever else GitHub names
 * there is gone. Of its own words, only the sizes count: they help to load less than the whole file.
 */
export function keepSigned(offer: Offer, { version, files }: Release, file: string): void {
  if (offer.version !== version || !Object.hasOwn(files, file))
    throw new UnsignedRelease('The update is not what Plyhouse signed.')
  const offered = Array.isArray(offer.files) && offer.files.find((one) => one?.url === file)
  const { size, blockMapSize } = offered || {}
  offer.files = [{ url: file, sha512: files[file], size, blockMapSize }]
  delete offer.packages
}
