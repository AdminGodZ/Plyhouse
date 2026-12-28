/**
 * Updates an installed Plyhouse. The release workflow runs it on every system, after
 * scripts/test-package.ts, and before it drafts the release.
 *
 *   node --import tsx scripts/test-update.ts <executable or AppImage> <downloads> [screenshots]
 *
 * Windows and the AppImage: a server on this computer offers the same download as version 99.0.0.
 * The installed copy, changed a little beforehand, has to fetch it, replace itself when it quits,
 * and open again after "Restart now".
 * macOS and the Debian package: the app has to offer the right file.
 * Everywhere, it first has to refuse a release that somebody else signed.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import {
  createReadStream,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { _electron, type ElectronApplication, type Locator, type Page } from 'playwright-core'
import { releaseText, type Release } from '../src/main/signed-release'

const MINUTE = 60_000
const VERSION = '99.0.0'
const [executable, downloads = 'dist', screenshots] = process.argv.slice(2)
if (!executable) throw new Error('Name the installed Plyhouse executable or the AppImage.')
const work = mkdtempSync(join(tmpdir(), 'plyhouse-update-'))
const env = { ...process.env, PLYHOUSE_USER_DATA: join(work, 'library') } as Record<string, string>
let app: ElectronApplication | undefined

async function open(path: string, extra: Record<string, string> = {}): Promise<Page> {
  app = await _electron.launch({
    executablePath: path,
    env: { ...env, ...extra },
    timeout: 2 * MINUTE
  })
  const page = await app.firstWindow({ timeout: 2 * MINUTE })
  await page.getByRole('main', { name: 'Home' }).waitFor({ timeout: MINUTE })
  return page
}

async function until(what: string, ready: () => boolean, timeout = 2 * MINUTE): Promise<void> {
  const end = Date.now() + timeout
  while (!ready()) {
    if (Date.now() > end) throw new Error(`Waited in vain: ${what}`)
    await sleep(500)
  }
  console.log(`  ${what}`)
}

/** Stands in for the owner's key. The installed copy gets to know it. */
const owner = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const stranger = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const knownKeys = [owner.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')]

/** The file `signature.json` of a release with these downloads. */
function signature(files: string[], { privateKey }: typeof owner): string {
  const sha512 = (file: string): string =>
    createHash('sha512')
      .update(readFileSync(join(downloads, file)))
      .digest('base64')
  const release: Release = {
    version: VERSION,
    files: Object.fromEntries(files.map((file) => [file, sha512(file)]))
  }
  const signed = sign('sha256', Buffer.from(releaseText(release)), privateKey)
  return JSON.stringify({ ...release, signature: signed.toString('base64') })
}

/** Offers the download as a newer version, like the files of a GitHub release. */
async function offer(
  info: string
): Promise<{ server: Server; url: string; signedBy: (who: typeof owner) => void }> {
  const text = readFileSync(join(downloads, info), 'utf8')
  const feed = text.replace(/^version: .*$/m, `version: ${VERSION}`)
  assert.notEqual(feed, text)
  const files = [...text.matchAll(/^ +- url: (.+)$/gm)].map(([, file]) => file)
  let signed = ''
  const server = createServer(async (request, response) => {
    const name = basename(new URL(request.url!, 'http://localhost').pathname)
    if (name === info) return void response.end(feed)
    if (name === 'signature.json') return void response.end(signed)
    const file = join(downloads, name)
    if (!existsSync(file)) return void response.writeHead(404).end()
    response.writeHead(200, { 'Content-Length': statSync(file).size })
    // Slowly, to see how the download goes on.
    for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 })) {
      response.write(chunk)
      await sleep(25)
    }
    response.end()
  })
  await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening))
  return {
    server,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    signedBy: (who) => (signed = signature(files, who))
  }
}

/** Processes started from a path that contains `part`. */
function processes(part: string): number[] {
  const list =
    process.platform === 'win32'
      ? execFileSync('powershell', [
          '-NoProfile',
          '-Command',
          'Get-CimInstance Win32_Process | % { "$($_.ProcessId) $($_.ExecutablePath)" }'
        ])
      : execFileSync('ps', ['-eo', 'pid,args'])
  return String(list)
    .split('\n')
    .filter((line) => line.toLowerCase().includes(part.toLowerCase()))
    .map((line) => parseInt(line))
    .filter((pid) => pid !== process.pid)
}

const kill = (part: string): void => {
  for (const pid of processes(part))
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // It ended by itself.
    }
}
const hash = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex')

/** What differs between the two systems that update themselves. */
interface Installed {
  info: string
  open: () => Promise<Page>
  /** Makes the installed copy recognizably old, and points it to the server. */
  age: (url: string) => void
  isUpdated: () => boolean
  /** Part of the path the updated app runs from. */
  runsFrom: string
}

/** Points an installed copy to the server, and to the key that signs there. */
function pointTo(url: string, resources: string): void {
  const settings = join(resources, 'app.asar.unpacked', 'resources', 'update.json')
  assert.ok(existsSync(settings), 'The package has no update.json.')
  writeFileSync(settings, JSON.stringify({ release: `${url}/signature.json`, keys: knownKeys }))
  writeFileSync(
    join(resources, 'app-update.yml'),
    `provider: generic\nurl: ${url}\nupdaterCacheDirName: plyhouse-updater\n`
  )
}

function windows(): Installed {
  const folder = dirname(resolve(executable))
  const license = join(folder, 'resources', 'LICENSE.txt')
  const config = join(folder, 'resources', 'app-update.yml')
  const original = readFileSync(config, 'utf8')
  assert.match(original, /owner: AdminGodZ\s+repo: Plyhouse/)
  // The installer keeps a copy of itself, and the app only downloads what differs from it. Here
  // that's nothing. Without the copy, the first update is a whole download to follow.
  rmSync(join(process.env.LOCALAPPDATA!, 'plyhouse-updater', 'installer.exe'))
  return {
    info: 'latest.yml',
    open: () => open(resolve(executable)),
    age: (url) => {
      writeFileSync(license, 'old')
      pointTo(url, join(folder, 'resources'))
    },
    isUpdated: () =>
      existsSync(license) &&
      statSync(license).size > 3 &&
      existsSync(config) &&
      readFileSync(config, 'utf8') === original &&
      existsSync(executable),
    runsFrom: folder
  }
}

function appImage(): Installed {
  // The running app can't be changed inside its file. So an unpacked copy runs, for the file.
  execFileSync(resolve(executable), ['--appimage-extract'], { cwd: work, stdio: 'ignore' })
  const folder = join(work, 'squashfs-root')
  const file = join(work, 'Plyhouse.AppImage')
  const config = join(folder, 'resources', 'app-update.yml')
  assert.match(readFileSync(config, 'utf8'), /owner: AdminGodZ\s+repo: Plyhouse/)
  const wanted = hash(resolve(executable))
  return {
    info: 'latest-linux.yml',
    open: () => open(join(folder, 'AppRun'), { APPIMAGE: file, APPDIR: folder }),
    age: (url) => {
      writeFileSync(file, 'old', { mode: 0o755 })
      pointTo(url, join(folder, 'resources'))
    },
    isUpdated: () => existsSync(file) && statSync(file).size > 3 && hash(file) === wanted,
    runsFrom: '/.mount_Plyhou'
  }
}

/** About Plyhouse says that somebody else signed this release. */
async function refusesStranger(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'About Plyhouse' }).click()
  const about = page.getByRole('dialog', { name: 'Plyhouse', exact: true })
  await about.getByText('Unsigned update. Don’t install it.').waitFor()
  await about.getByRole('button', { name: 'Check again' }).waitFor()
  if (screenshots) await page.screenshot({ path: join(screenshots, 'about-unsigned.png') })
  await about.getByRole('button', { name: 'Close' }).click()
  await about.waitFor({ state: 'hidden' })
  assert.equal(await page.getByRole('status').filter({ hasText: VERSION }).count(), 0)
  console.log('  refuses what somebody else signed')
}

/** Home says that there is a new version, and leads to what to do about it. */
async function openHint(page: Page, timeout?: number): Promise<Locator> {
  const hint = page.getByRole('status').getByRole('button', { name: `Update to ${VERSION}` })
  await hint.waitFor({ timeout })
  if (screenshots) await page.screenshot({ path: join(screenshots, 'update.png') })
  await hint.click()
  return page.getByRole('dialog', { name: 'Plyhouse', exact: true })
}

/** About Plyhouse shows how far the download is, and then that it's ready. */
async function followDownload(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'About Plyhouse' }).click()
  const about = page.getByRole('dialog', { name: 'Plyhouse', exact: true })
  const progress = about.getByText(/^Downloading 99\.0\.0, \d+%$/)
  await progress.waitFor({ timeout: MINUTE }).catch(async (error) => {
    console.log(`  About Plyhouse says: ${await about.innerText()}`)
    throw error
  })
  console.log(`  ${await progress.innerText()}`)
  if (screenshots) await page.screenshot({ path: join(screenshots, 'about-download.png') })
  await about.getByText(`${VERSION} is ready.`).waitFor({ timeout: 3 * MINUTE })
  if (screenshots) await page.screenshot({ path: join(screenshots, 'about-ready.png') })
  await about.getByRole('button', { name: 'Close' }).click()
  await about.waitFor({ state: 'hidden' })
}

async function selfUpdate(installed: Installed): Promise<void> {
  const { server, url, signedBy } = await offer(installed.info)
  try {
    for (const restart of [false, true]) {
      console.log(restart ? 'Restart now' : 'Quit')
      installed.age(url)
      signedBy(restart ? owner : stranger)
      const page = await installed.open()
      if (!restart) {
        await refusesStranger(page)
        signedBy(owner)
        await followDownload(page)
      }
      const about = await openHint(page, 3 * MINUTE)
      await about.getByText(`${VERSION} is ready.`).waitFor()
      console.log('  downloaded')
      // Not Playwright's "close": on Linux the reopened app holds the old one's connections, and
      // Playwright waits for those too.
      const old = app!.process()
      if (restart) await about.getByRole('button', { name: 'Restart now' }).click()
      else await app!.close()
      await until('closed', () => old.exitCode !== null || old.signalCode !== null, MINUTE)
      await until('replaced', installed.isUpdated)
      if (restart) {
        await until('opened again', () => processes(installed.runsFrom).length > 0)
        // It would be gone again if the old app still held the lock on the library.
        await sleep(8000)
        assert.ok(processes(installed.runsFrom).length > 0, 'The updated app closed again.')
        console.log('  still open')
      } else {
        await sleep(5000)
        assert.deepEqual(processes(installed.runsFrom), [], 'Quitting must not open the app again.')
      }
      kill(installed.runsFrom)
      await sleep(1000)
    }
  } finally {
    server.close()
    // A reopened app would keep this script from ending.
    kill(installed.runsFrom)
  }
}

async function offersDownload(file: string): Promise<void> {
  const page = await open(resolve(executable))
  // Answers for GitHub and the browser, and lets the app know the owner's key. The file with the keys
  // can't change here: the Mac's signature covers it, and the Debian package belongs to root.
  const answer = (signed: string): Promise<void> =>
    app!.evaluate(
      ({ session, shell }, [text, settings]) => {
        const seen: string[] = []
        // The connection that Plyhouse uses (network() in confine-page.ts).
        const network = session.fromPartition('electron-updater', { cache: false })
        Object.assign(globalThis, { seen, network })
        network.fetch = async (address) => {
          if (address !== JSON.parse(settings).release) throw new Error(`Asked for ${address}`)
          return new Response(text)
        }
        shell.openExternal = async (url) => void seen.push(url)
        const fs = process.getBuiltinModule('fs')
        const read = fs.readFileSync
        fs.readFileSync = ((file: string, ...rest: []) =>
          String(file).endsWith('update.json')
            ? settings
            : read(file, ...rest)) as typeof fs.readFileSync
        process.getBuiltinModule('module').syncBuiltinESMExports()
      },
      [
        signed,
        JSON.stringify({
          release: 'https://github.com/AdminGodZ/Plyhouse/releases/latest/download/signature.json',
          keys: knownKeys
        })
      ] as const
    )
  await answer(signature([file], stranger))
  await refusesStranger(page)
  await answer(signature([file], owner))
  await app!.evaluate(({ Menu }) => {
    const items = Menu.getApplicationMenu()!.items.flatMap((menu) => menu.submenu?.items ?? [])
    items.find((item) => item.label.startsWith('Check for updates'))!.click()
  })
  const about = page.getByRole('dialog', { name: 'Plyhouse', exact: true })
  await about.getByRole('status').getByText(`Version ${VERSION} is available.`).waitFor()
  if (screenshots) await page.screenshot({ path: join(screenshots, 'about-update.png') })
  // Home says the same once About Plyhouse is closed.
  await about.getByRole('button', { name: 'Close' }).click()
  await about.waitFor({ state: 'hidden' })
  await openHint(page)
  await about.getByRole('button', { name: 'Download' }).click()
  await about.getByText('Quit Plyhouse, then open the download.').waitFor()
  const seen = await app!.evaluate(() => (globalThis as unknown as { seen: string[] }).seen)
  assert.deepEqual(seen, [
    `https://github.com/AdminGodZ/Plyhouse/releases/download/v${VERSION}/${file}`
  ])
  await app!.close()
  console.log(`Offers ${file}`)
}

async function main(): Promise<void> {
  if (process.platform === 'win32') await selfUpdate(windows())
  else if (executable.endsWith('.AppImage')) await selfUpdate(appImage())
  else if (process.platform === 'linux') await offersDownload('plyhouse-linux-amd64.deb')
  else await offersDownload(`plyhouse-macos-${process.arch}.dmg`)
  console.log('Updates work.')
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
    app?.process().kill('SIGKILL')
  })
  .finally(() => rmSync(work, { recursive: true, force: true, maxRetries: 5 }))
