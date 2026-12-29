import { realpathSync } from 'node:fs'
import { sep } from 'node:path'
import type { UpdateCheck, UpdateNotice } from '../shared/types'
import { UnsignedRelease, type Release } from './signed-release'

/** The system's way to install updates by itself: the Windows installer or the AppImage updater. */
export interface UpdateInstaller {
  /**
   * Starts to download a newer release. Null when it doesn't run on this system. This and the download
   * reject with an UnsignedRelease when GitHub has something else than what was signed.
   */
  start(release: Release): Promise<{ downloaded: Promise<unknown> } | null>
  /** Installs the downloaded version and opens it. Only while the app quits. */
  installAndRestart(): void
}

/** `1.2.0` and `v1.2.0` as numbers. Anything else, such as a beta, isn't offered as an update. */
function parts(version: string): number[] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version)
  return match ? match.slice(1).map(Number) : null
}

export function isNewer(candidate: string, current: string): boolean {
  const [a, b] = [parts(candidate), parts(current)]
  if (!a || !b) return false
  const at = a.findIndex((number, index) => number !== b[index])
  return at >= 0 && a[at] > b[at]
}

/** How often a stopped download starts again by itself. Some never work, such as with a full disk. */
const RETRIES = 3

/**
 * Looks for a newer Plyhouse. Where the system allows it, the update downloads in the background
 * and installs when the app quits. Everywhere else, the app offers the download.
 */
export class Updates {
  notice: UpdateNotice | null = null
  private checking: Promise<UpdateCheck> | null = null
  private stops = 0

  constructor(
    private readonly deps: {
      current: string
      installer: UpdateInstaller | null
      /** The newest release. Rejects without a connection, or with an UnsignedRelease. */
      latest: () => Promise<Release>
      announce: (notice: UpdateNotice) => void
    }
  ) {}

  /** Rejects when GitHub can't be reached. */
  check(): Promise<UpdateCheck> {
    this.checking ??= this.run().finally(() => (this.checking = null))
    return this.checking
  }

  /** Starts a stopped download again. Call it now and then. */
  async retry(): Promise<void> {
    if (this.notice?.action === 'retry' && this.stops <= RETRIES) await this.check()
  }

  /** Call it once every window is closed and saved. */
  installAndRestart(): void {
    if (this.notice?.action === 'restart') this.deps.installer?.installAndRestart()
  }

  private async run(): Promise<UpdateCheck> {
    if (this.notice?.action === 'restart') return { state: 'ready', version: this.notice.version }
    if (this.notice?.action === 'wait')
      return { state: 'downloading', version: this.notice.version }
    try {
      return await this.offer(await this.deps.latest())
    } catch (error) {
      if (!(error instanceof UnsignedRelease)) throw error
      console.error('Refused an update:', error)
      return { state: 'unsigned' }
    }
  }

  private async offer(release: Release): Promise<UpdateCheck> {
    const { version } = release
    if (!isNewer(version, this.deps.current)) return { state: 'current' }
    if (this.deps.installer) {
      try {
        const update = await this.deps.installer.start(release)
        if (!update) return { state: 'current' }
        this.announce({ version, action: 'wait' })
        void update.downloaded.then(
          () => this.announce({ version, action: 'restart' }),
          (error) => {
            console.error('Could not download the update:', error)
            if (error instanceof UnsignedRelease) this.announce({ version, action: 'refuse' })
            else this.stop(version)
          }
        )
        return { state: 'downloading', version }
      } catch (error) {
        if (error instanceof UnsignedRelease) throw error
        console.error('Could not start the update:', error)
        this.stop(version)
        return { state: 'stopped', version }
      }
    }
    this.announce({ version, action: 'download' })
    return { state: 'available', version }
  }

  private stop(version: string): void {
    this.stops++
    this.announce({ version, action: 'retry' })
  }

  private announce(notice: UpdateNotice): void {
    if (this.notice?.version === notice.version && this.notice.action === notice.action) return
    this.notice = notice
    this.deps.announce(notice)
  }
}

const RELEASES = 'https://github.com/AdminGodZ/Plyhouse/releases'

export const FILES = {
  windows: 'plyhouse-windows-x64.exe',
  'mac-arm64': 'plyhouse-macos-arm64.dmg',
  'mac-x64': 'plyhouse-macos-x64.dmg',
  appimage: 'plyhouse-linux-x86_64.AppImage',
  deb: 'plyhouse-linux-amd64.deb'
}
export type PackageKind = keyof typeof FILES

/**
 * An AppImage passes its variables on to every program it starts. So they only count when this app
 * lies in there too. Otherwise an update would replace somebody else's file.
 */
export function runsFromAppImage(
  { APPIMAGE, APPDIR }: NodeJS.ProcessEnv,
  executable: string
): boolean {
  if (!APPIMAGE || !APPDIR) return false
  try {
    return executable.startsWith(realpathSync(APPDIR) + sep)
  } catch {
    return false
  }
}

/**
 * A release's file for this computer, or its page when Plyhouse was built by hand. GitHub locks the
 * files of a version once it is public. "Latest" could become another one.
 */
export function downloadUrl(kind: PackageKind | null, version: string): string {
  return kind ? `${RELEASES}/download/v${version}/${FILES[kind]}` : `${RELEASES}/tag/v${version}`
}
