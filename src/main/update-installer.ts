import { app } from 'electron'
import { accessSync, constants, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { AppImageUpdater, NsisUpdater } from 'electron-updater'
import { network } from './confine-page'
import { isNewer, runsFromAppImage, type PackageKind, type UpdateInstaller } from './updates'

const LATEST = 'https://api.github.com/repos/AdminGodZ/Plyhouse/releases/latest'

export async function latestVersion(): Promise<string> {
  const response = await network().fetch(LATEST, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(20_000)
  })
  if (!response.ok) throw new Error(`GitHub answered with ${response.status}.`)
  return String(((await response.json()) as { tag_name?: unknown }).tag_name)
}

/** Which of the downloads this app came from, or null when it was built by hand. */
export function packageKind(): PackageKind | null {
  if (!app.isPackaged) return null
  if (process.platform === 'win32') return 'windows'
  if (process.platform === 'darwin')
    return process.arch === 'arm64' || app.runningUnderARM64Translation ? 'mac-arm64' : 'mac-x64'
  if (runsFromAppImage(process.env, process.execPath)) return 'appimage'
  try {
    // electron-builder leaves this note in the Debian package.
    const kind = readFileSync(join(process.resourcesPath, 'package-type'), 'utf8').trim()
    return kind === 'deb' ? kind : null
  } catch {
    return null
  }
}

/**
 * Windows and the AppImage can replace themselves. macOS only lets apps with a paid certificate do
 * that, and a Debian package needs the administrator's password.
 */
export function updateInstaller(
  kind: PackageKind | null,
  /** About once a second during the download, in percent. */
  onProgress: (percent: number) => void
): UpdateInstaller | null {
  if (kind !== 'windows' && kind !== 'appimage') return null
  if (kind === 'appimage') {
    try {
      accessSync(dirname(process.env.APPIMAGE!), constants.W_OK)
    } catch {
      return null
    }
  }
  let updater: NsisUpdater | AppImageUpdater | undefined
  return {
    start: async () => {
      if (!updater) {
        const { AppImageUpdater, NsisUpdater } = await import('electron-updater')
        updater = kind === 'windows' ? new NsisUpdater() : new AppImageUpdater()
        // The library would send GitHub a random number that stays the same for this computer.
        updater.requestHeaders = { 'x-user-staging-id': '' }
        updater.on('download-progress', ({ percent }) => onProgress(percent))
        // The library itself would also take a beta.
        const { isUpdateSupported } = updater
        updater.isUpdateSupported = (info) =>
          isNewer(info.version, app.getVersion()) && isUpdateSupported(info)
      }
      const result = await updater.checkForUpdates()
      if (!result?.isUpdateAvailable || !result.downloadPromise) return null
      return { version: result.updateInfo.version, downloaded: result.downloadPromise }
    },
    installAndRestart: () => updater?.quitAndInstall(true, true)
  }
}
