import { app } from 'electron'
import { accessSync, constants, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { AppImageUpdater, AppUpdater, NsisUpdater } from 'electron-updater'
import { network } from './confine-page'
import { UnsignedRelease, keepSigned, readRelease, type Release } from './signed-release'
import { FILES, runsFromAppImage, type PackageKind, type UpdateInstaller } from './updates'

/** The newest release that scripts/sign-release.ts has signed and made public. */
export async function latestRelease(): Promise<Release> {
  const settings = readFileSync(join(__dirname, '../../resources/update.json'), 'utf8')
  const { release, keys } = JSON.parse(settings) as { release: string; keys: string[] }
  const response = await network().fetch(release, { signal: AbortSignal.timeout(20_000) })
  if (response.status === 404) throw new UnsignedRelease('The newest release has no signature.')
  if (!response.ok) throw new Error(`GitHub answered with ${response.status}.`)
  return readRelease(await response.text(), keys)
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

/** What Chromium and the library say when the connection is gone. */
const CONNECTION_LOST = /net::ERR_|aborted by the server|timed out/
/** Some networks may only let whole files through. */
const PART_TRIES = 3

/**
 * The library only loads the parts of the file that changed. But when the connection breaks, it goes
 * on with the whole file, which can be a hundred times as large. With this, the download stops
 * instead, and the next one loads the parts again.
 */
export function keepToParts(updater: AppUpdater): void {
  let lost = 0
  let whole = true
  updater.logger = {
    info: (text) => console.info(text),
    warn: (text) => console.warn(text),
    error: (text) => {
      if (String(text).startsWith('Cannot download differentially'))
        whole = !CONNECTION_LOST.test(text) || ++lost >= PART_TRIES
      console.error(text)
    }
  }
  // It isn't in the library's types. Only whole files come through here.
  const { httpExecutor } = updater as unknown as {
    httpExecutor: { download: (...file: unknown[]) => Promise<unknown> }
  }
  const download = httpExecutor.download.bind(httpExecutor)
  httpExecutor.download = async (...file) => {
    if (!whole) {
      whole = true
      throw new Error('The connection broke while the changed parts were loading.')
    }
    return download(...file)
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
  let signed: Release
  return {
    start: async (release) => {
      signed = release
      if (!updater) {
        const { AppImageUpdater, NsisUpdater } = await import('electron-updater')
        updater = kind === 'windows' ? new NsisUpdater() : new AppImageUpdater()
        // The library would send GitHub a random number that stays the same for this computer.
        updater.requestHeaders = { 'x-user-staging-id': '' }
        updater.on('download-progress', ({ percent }) => onProgress(percent))
        keepToParts(updater)
        // It asks this before it downloads anything. Later, it compares the file with the SHA-512.
        const { isUpdateSupported } = updater
        updater.isUpdateSupported = (info) => {
          keepSigned(info, signed, FILES[kind])
          return isUpdateSupported(info)
        }
      }
      const result = await updater.checkForUpdates()
      if (!result?.isUpdateAvailable || !result.downloadPromise) return null
      onProgress(0)
      return {
        downloaded: result.downloadPromise.catch((error) => {
          if (error.code !== 'ERR_CHECKSUM_MISMATCH') throw error
          throw new UnsignedRelease(error.message)
        })
      }
    },
    installAndRestart: () => updater?.quitAndInstall(true, true)
  }
}
