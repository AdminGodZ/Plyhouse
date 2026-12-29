/**
 * Updates an installed Plyhouse. The release workflow runs it on every system, after
 * scripts/test-package.ts, and before it drafts the release.
 *
 *   node --import tsx scripts/test-update.ts <executable or AppImage> <downloads> [screenshots]
 *
 * Windows and the AppImage: a server on this computer offers the same download as version 99.0.0.
 * The installed copy, changed a little beforehand, has to fetch it, replace itself when it quits,
 * and open again after "Restart now". The connection breaks both times, and the app has to try again
 * by itself, without the browser. Windows then loads only the parts of the file that changed.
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
import type { AddressInfo, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { gunzipSync, gzipSync } from 'node:zlib'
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

interface Offer {
  server: Server
  url: string
  signedBy: (who: typeof owner) => void
  /** Breaks the connection once that much of the download is on its way. */
  breakAfter: (bytes: number) => void
  /** How often somebody asked for the whole download since the last time. */
  wholeFiles: () => number
  /** How often the app has looked for a new version. */
  checks: () => number
}

/** Offers the download as a newer version, like the files of a GitHub release. */
async function offer(info: string): Promise<Offer> {
  const text = readFileSync(join(downloads, info), 'utf8')
  const feed = text.replace(/^version: .*$/m, `version: ${VERSION}`)
  assert.notEqual(feed, text)
  const files = [...text.matchAll(/^ +- url: (.+)$/gm)].map(([, file]) => file)
  let signed = ''
  let left = Infinity
  let whole = 0
  let checks = 0
  const sockets = new Set<Socket>()
  const server = createServer(async (request, response) => {
    response.on('error', () => {})
    const name = basename(new URL(request.url!, 'http://localhost').pathname)
    if (name === info) return void response.end(feed)
    if (name === 'signature.json') {
      checks++
      return void response.end(signed)
    }
    const file = join(downloads, name)
    if (!existsSync(file)) return void response.writeHead(404).end()
    const { size } = statSync(file)
    const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '')
    const [start, end] = range ? [Number(range[1]), Number(range[2])] : [0, size - 1]
    const isDownload = files.includes(name)
    if (isDownload && !range) whole++
    response.writeHead(range ? 206 : 200, {
      'Content-Length': end - start + 1,
      ...(range && { 'Content-Range': `bytes ${start}-${end}/${size}` })
    })
    // Slowly, to see how the download goes on.
    for await (const chunk of createReadStream(file, { start, end, highWaterMark: 1 << 20 })) {
      if (response.destroyed) return
      response.write(chunk)
      if (isDownload && (left -= chunk.length) < 0) {
        left = Infinity
        for (const socket of sockets) socket.destroy()
        return
      }
      await sleep(25)
    }
    response.end()
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening))
  return {
    server,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    signedBy: (who) => (signed = signature(files, who)),
    breakAfter: (bytes) => (left = bytes),
    wholeFiles: () => {
      const count = whole
      whole = 0
      return count
    },
    checks: () => checks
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
  /** Makes the next update load only a part of the file. Not every system can do that here. */
  changePart?: () => void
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
    // Like GitHub, the server hands out one part at a time.
    `provider: generic\nurl: ${url}\nuseMultipleRangeRequest: false\nupdaterCacheDirName: plyhouse-updater\n`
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
  const cache = join(process.env.LOCALAPPDATA!, 'plyhouse-updater')
  rmSync(join(cache, 'installer.exe'))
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
    changePart: () => {
      // The list of the copy's blocks. With another checksum, a block counts as changed.
      const list = join(cache, 'current.blockmap')
      const { files, ...rest } = JSON.parse(String(gunzipSync(readFileSync(list)))) as {
        files: { checksums: string[] }[]
      }
      for (const { checksums } of files) checksums.fill('changed', 100, 1500)
      writeFileSync(list, gzipSync(JSON.stringify({ ...rest, files })))
    },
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

/**
 * About Plyhouse shows how far the download is, that it stopped once the connection breaks, and after
 * "Try again" that it's ready.
 */
async function followDownload(page: Page, breakConnection: () => void): Promise<void> {
  await page.getByRole('button', { name: 'About Plyhouse' }).click()
  const about = page.getByRole('dialog', { name: 'Plyhouse', exact: true })
  const progress = about.getByText(/^Downloading 99\.0\.0, \d+%$/)
  await progress.waitFor({ timeout: MINUTE }).catch(async (error) => {
    console.log(`  About Plyhouse says: ${await about.innerText()}`)
    throw error
  })
  console.log(`  ${await progress.innerText()}`)
  if (screenshots) await page.screenshot({ path: join(screenshots, 'about-download.png') })
  breakConnection()
  await about.getByText(`The download of ${VERSION} stopped.`).waitFor()
  if (screenshots) await page.screenshot({ path: join(screenshots, 'about-stopped.png') })
  await about.getByRole('button', { name: 'Try again' }).click()
  await progress.waitFor()
  console.log('  goes on after a broken connection')
  await about.getByText(`${VERSION} is ready.`).waitFor({ timeout: 3 * MINUTE })
  if (screenshots) await page.screenshot({ path: join(screenshots, 'about-ready.png') })
  await about.getByRole('button', { name: 'Close' }).click()
  await about.waitFor({ state: 'hidden' })
}

async function selfUpdate(installed: Installed): Promise<void> {
  const { server, url, signedBy, breakAfter, wholeFiles, checks } = await offer(installed.info)
  try {
    for (const restart of [false, true]) {
      console.log(restart ? 'Restart now' : 'Quit')
      installed.age(url)
      signedBy(restart ? owner : stranger)
      if (restart) {
        installed.changePart?.()
        wholeFiles()
        breakAfter(10_000_000)
      }
      const page = await installed.open()
      if (!restart) {
        await refusesStranger(page)
        // The app also looks by itself, 5 seconds after it opens. Right after the broken connection,
        // that would start the download again before "Try again" does. When About Plyhouse asks at
        // the same moment, both share one answer.
        for (let wait = 0; checks() < 2 && wait < 100; wait++) await sleep(100)
        await sleep(500)
        signedBy(owner)
        await followDownload(page, () => breakAfter(0))
      }
      // After the broken connection, the button on Home is there to go on.
      const about = await openHint(page, 3 * MINUTE)
      await about.getByText(`${VERSION} is ready.`).waitFor({ timeout: MINUTE })
      console.log('  downloaded')
      if (restart && installed.changePart) {
        assert.equal(wholeFiles(), 0, 'A changed part is enough, also after a broken connection.')
        console.log('  only the changed part')
      }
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
