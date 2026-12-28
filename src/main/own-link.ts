import { sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const OWN = ['https://github.com/AdminGodZ/Plyhouse', 'https://plyhouse.admingod.ch']

/** Plyhouse links to its own pages only. Everything else stays closed. */
export function isOwnLink(url: string): boolean {
  return OWN.some((own) => url === own || url.startsWith(`${own}/`))
}

/**
 * Whether an address leads to `file`, or into it when it is a folder. Chromium and Node write some
 * signs differently in an address, such as ~ and the letter of a drive, so this compares paths.
 */
export function leadsTo(url: string, file: string): boolean {
  try {
    const path = fileURLToPath(url)
    const [found, wanted] =
      process.platform === 'win32' ? [path.toLowerCase(), file.toLowerCase()] : [path, file]
    return found === wanted || found.startsWith(wanted + sep)
  } catch {
    return false
  }
}
