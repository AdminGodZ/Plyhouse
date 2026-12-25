import { existsSync, renameSync } from 'node:fs'
import { join } from 'node:path'

/** Data folder names the app used before it was renamed to Plyhouse. */
export const LEGACY_DATA_FOLDERS = ['chessium', 'Chessium']

/**
 * Electron names the user data folder after the app, so renaming Chessium to
 * Plyhouse would start everyone with an empty library. On first launch under
 * the new name, move the old folder (or, if Electron already created the new
 * one, just its library) across. Never overwrites an existing Plyhouse library.
 */
export function migrateUserData(
  appData: string,
  userData: string,
  legacyNames = LEGACY_DATA_FOLDERS
): 'moved-folder' | 'moved-library' | 'none' {
  if (existsSync(join(userData, 'library'))) return 'none'
  const legacy = legacyNames
    .map((name) => join(appData, name))
    .find((path) => path !== userData && existsSync(join(path, 'library')))
  if (!legacy) return 'none'
  if (!existsSync(userData)) {
    renameSync(legacy, userData)
    return 'moved-folder'
  }
  renameSync(join(legacy, 'library'), join(userData, 'library'))
  return 'moved-library'
}
