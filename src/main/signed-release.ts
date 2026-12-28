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

/** What electron-updater reads from latest.yml. */
interface Offer {
  version: string
  files?: { url: string; sha512?: string; isAdminRightsRequired?: boolean }[]
  packages?: unknown
}

/** Throws unless the updater is about to download exactly what was signed, and nothing else. */
export function assertSigned({ version, files, packages }: Offer, release: Release): void {
  const known = files?.every(
    ({ url, sha512, isAdminRightsRequired }) =>
      Object.hasOwn(release.files, url) && release.files[url] === sha512 && !isAdminRightsRequired
  )
  if (version !== release.version || !files?.length || !known || packages)
    throw new UnsignedRelease('The update is not what Plyhouse signed.')
}
