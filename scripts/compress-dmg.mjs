import { execFileSync } from 'node:child_process'
import { renameSync } from 'node:fs'

/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JavaScript */
/**
 * Called by electron-builder once the installers are built. Packs the Mac disk image with LZMA,
 * which electron-builder can't do itself: a sixth less to download.
 */
export default function compressDmg({ artifactPaths }) {
  for (const image of artifactPaths.filter((path) => path.endsWith('.dmg'))) {
    const packed = image.replace(/\.dmg$/, '-lzma.dmg')
    execFileSync('hdiutil', ['convert', image, '-format', 'ULMO', '-ov', '-quiet', '-o', packed])
    renameSync(packed, image)
  }
  return []
}
