import { existsSync, readdirSync, renameSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'

/** Data folder names the app used before it was renamed to Plyhouse. */
export const LEGACY_DATA_FOLDERS = ['chessium', 'Chessium']

/**
 * Electron names the user data folder after the app, so renaming Chessium to
 * Plyhouse would start everyone with an empty library. On first launch under
 * the new name, move the old folder (or, if Electron already created the new
 * one, just its library) across. Never overwrites a Plyhouse library that holds anything. An empty
 * one is what is left when moving failed at an earlier start.
 */
export function migrateUserData(
  appData: string,
  userData: string,
  legacyNames = LEGACY_DATA_FOLDERS
): 'moved-folder' | 'moved-library' | 'none' {
  const library = join(userData, 'library')
  const exists = existsSync(library)
  if (exists && !isUnused(library)) return 'none'
  const legacy = legacyNames
    .map((name) => join(appData, name))
    .find((path) => path !== userData && existsSync(join(path, 'library')))
  if (!legacy) return 'none'
  if (!existsSync(userData)) {
    renameSync(legacy, userData)
    return 'moved-folder'
  }
  if (exists) {
    // These only remove empty folders.
    rmdirSync(join(library, 'games'))
    rmdirSync(library)
  }
  renameSync(join(legacy, 'library'), library)
  return 'moved-library'
}

/** Whether a library has no studies and no settings. */
function isUnused(library: string): boolean {
  if (existsSync(join(library, 'state.json'))) return false
  try {
    const files = [readdirSync(library), readdirSync(join(library, 'games'))].flat()
    return files.length === 1 && files[0] === 'games'
  } catch {
    return false
  }
}
