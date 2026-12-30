import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import http from 'node:http'
import { registerHooks } from 'node:module'
import { Socket, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as turn } from 'node:timers/promises'
import type { AppUpdater } from 'electron-updater'
import {
  Updates,
  downloadUrl,
  isNewer,
  runsFromAppImage,
  type UpdateInstaller
} from '../src/main/updates'
import { UnsignedRelease, type Release } from '../src/main/signed-release'
import type { UpdateNotice } from '../src/shared/types'

const release = (version: string): Release => ({ version, files: {} })

function setup(
  installer: UpdateInstaller | null,
  latest: () => Promise<Release> = async () => release('1.2.0')
): { updates: Updates; announced: UpdateNotice[] } {
  const announced: UpdateNotice[] = []
  const updates = new Updates({
    current: '1.1.0',
    installer,
    latest,
    announce: (notice) => announced.push(notice)
  })
  return { updates, announced }
}
const quiet = async (run: () => Promise<void>): Promise<void> => {
  const { error } = console
  console.error = () => {}
  try {
    await run()
  } finally {
    console.error = error
  }
}

test('only a higher, finished version counts as newer', () => {
  assert.equal(isNewer('1.1.1', '1.1.0'), true)
  assert.equal(isNewer('v1.10.0', '1.9.9'), true)
  assert.equal(isNewer('2.0.0', '1.9.9'), true)
  for (const version of ['1.1.0', '1.0.9', '0.9.0', '1.2.0-beta.1', '1.2', 'undefined', ''])
    assert.equal(isNewer(version, '1.1.0'), false, version)
})

test('a system that cannot update itself offers the download, once per version', async () => {
  let latest = '1.1.0'
  const { updates, announced } = setup(null, async () => release(latest))
  assert.deepEqual(await updates.check(), { state: 'current' })
  latest = '1.2.0'
  assert.deepEqual(await updates.check(), { state: 'available', version: '1.2.0' })
  await updates.check()
  assert.deepEqual(announced, [{ version: '1.2.0', action: 'download' }])
  latest = '1.3.0'
  await updates.check()
  assert.deepEqual(updates.notice, { version: '1.3.0', action: 'download' })
})

test('an update downloads first, and only then asks for a restart', async () => {
  let finish = (): void => {}
  let starts = 0
  let installs = 0
  const { updates, announced } = setup({
    start: async ({ version }) => {
      assert.equal(version, '1.2.0')
      starts++
      return { downloaded: new Promise<void>((resolve) => (finish = resolve)) }
    },
    installAndRestart: () => installs++
  })
  assert.deepEqual(await updates.check(), { state: 'downloading', version: '1.2.0' })
  assert.deepEqual(await updates.check(), { state: 'downloading', version: '1.2.0' })
  updates.installAndRestart()
  const wait = { version: '1.2.0', action: 'wait' }
  assert.deepEqual([starts, installs, announced], [1, 0, [wait]])
  finish()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(announced, [wait, { version: '1.2.0', action: 'restart' }])
  assert.deepEqual(await updates.check(), { state: 'ready', version: '1.2.0' })
  updates.installAndRestart()
  assert.deepEqual([starts, installs], [1, 1])
})

test('a stopped download starts again, by itself only a few times', () =>
  quiet(async () => {
    let starts = 0
    let works = false
    const { updates, announced } = setup({
      start: async () => {
        starts++
        return { downloaded: works ? Promise.resolve() : Promise.reject(new Error('no network')) }
      },
      installAndRestart: () => assert.fail('nothing to install')
    })
    const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
    // Nothing has stopped yet.
    await updates.retry()
    assert.equal(starts, 0)
    await updates.check()
    await settle()
    updates.installAndRestart()
    for (let minute = 0; minute < 10; minute++) {
      await updates.retry()
      await settle()
    }
    assert.equal(starts, 4)
    const [wait, retry, restart] = ['wait', 'retry', 'restart'].map((action) => ({
      version: '1.2.0',
      action
    }))
    assert.deepEqual(announced, [wait, retry, wait, retry, wait, retry, wait, retry])
    works = true
    assert.deepEqual(await updates.check(), { state: 'downloading', version: '1.2.0' })
    await settle()
    assert.deepEqual(announced.slice(8), [wait, restart])
  }))

test('a file that is not the signed one is refused, and the next check tries again', () =>
  quiet(async () => {
    let arrives: Promise<unknown> = Promise.reject(new UnsignedRelease('another file'))
    const { updates, announced } = setup({
      start: async () => ({ downloaded: arrives }),
      installAndRestart: () => assert.fail('nothing to install')
    })
    await updates.check()
    await new Promise((resolve) => setImmediate(resolve))
    const refused = { version: '1.2.0', action: 'refuse' }
    const wait = { version: '1.2.0', action: 'wait' }
    assert.deepEqual([announced, updates.notice], [[wait, refused], refused])
    arrives = new Promise(() => {})
    await updates.retry()
    assert.deepEqual(updates.notice, refused)
    assert.deepEqual(await updates.check(), { state: 'downloading', version: '1.2.0' })
    assert.deepEqual(updates.notice, wait)
  }))

test('the updater only starts for a newer version', async () => {
  const { updates } = setup(
    { start: () => assert.fail('nothing to download'), installAndRestart: () => {} },
    async () => release('1.1.0')
  )
  assert.deepEqual(await updates.check(), { state: 'current' })
})

test('what nobody signed is neither installed nor offered', () =>
  quiet(async () => {
    const refuse = (): Promise<never> => Promise.reject(new UnsignedRelease('no'))
    const installer = { start: refuse, installAndRestart: () => assert.fail('must not install') }
    for (const { updates, announced } of [setup(null, refuse), setup(installer)]) {
      assert.deepEqual(await updates.check(), { state: 'unsigned' })
      updates.installAndRestart()
      assert.deepEqual([announced, updates.notice], [[], null])
    }
  }))

test('when the updater cannot start, it can try again', () =>
  quiet(async () => {
    const installer: UpdateInstaller = {
      start: () => Promise.reject(new Error('no latest.yml')),
      installAndRestart: () => {}
    }
    const { updates } = setup(installer)
    assert.deepEqual(await updates.check(), { state: 'stopped', version: '1.2.0' })
    assert.deepEqual(updates.notice, { version: '1.2.0', action: 'retry' })
    const offline = setup(installer, () => Promise.reject(new Error('offline')))
    await assert.rejects(offline.updates.check(), /offline/)
    assert.deepEqual(offline.announced, [])
  }))

const silence = 'a server that goes silent counts as a broken connection, a slow one does not'
/** The library's own requests, with a stand-in for Electron: its requests never show their socket. */
test(silence, { timeout: 20_000 }, async (t) => {
  let request!: http.ClientRequest
  let stopped = 0
  const net = {
    request: (options: http.RequestOptions) => {
      const made = (request = http.request(options))
      const { emit } = made
      made.emit = (name: string, ...args: unknown[]) =>
        !(args[0] instanceof Socket) && emit.call(made, name, ...args)
      return made.on('abort', () => stopped++)
    }
  }
  Object.assign(globalThis, { electronStandIn: { net, session: { fromPartition: () => ({}) } } })
  const url = 'stand-in:electron'
  const source = 'module.exports = globalThis.electronStandIn'
  const hooks = registerHooks({
    resolve: (name, context, next) =>
      name === 'electron' ? { url, shortCircuit: true, format: 'commonjs' } : next(name, context),
    load: (from, context, next) =>
      from === url ? { format: 'commonjs', shortCircuit: true, source } : next(from, context)
  })
  const folder = mkdtempSync(join(tmpdir(), 'plyhouse-silent-'))
  const server = http.createServer()
  t.after(() => {
    hooks.deregister()
    server.closeAllConnections()
    server.close()
    rmSync(folder, { recursive: true, force: true })
  })
  const { noticeSilence } = await import('../src/main/update-installer')
  const { CancellationToken } = await import('electron-updater')
  const { ElectronHttpExecutor } = await import('electron-updater/out/electronHttpExecutor')
  const httpExecutor = new ElectronHttpExecutor()
  noticeSilence({ httpExecutor } as unknown as AppUpdater)
  await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening))
  const { port } = server.address() as AddressInfo
  const address = new URL(`http://127.0.0.1:${port}/file`)
  const file = join(folder, 'file')
  t.mock.timers.enable({ apis: ['setInterval'] })
  const pass = (seconds: number): void => t.mock.timers.tick(seconds * 1000)

  const options = { cancellationToken: new CancellationToken() }
  const lists = { protocol: 'http:', hostname: '127.0.0.1', port, path: '/list' }
  for (const [what, load] of Object.entries({
    list: () => httpExecutor.request(lists),
    'block map': async () => String(await httpExecutor.downloadToBuffer(address, options)),
    file: async () => readFileSync(await httpExecutor.download(address, file, options), 'utf8')
  })) {
    const ask = async (): Promise<[Promise<string | null>, http.ServerResponse]> => {
      const loaded = load()
      const [, response] = await once(server, 'request')
      return [loaded, response]
    }
    const send = async (response: http.ServerResponse, text: string): Promise<void> => {
      const before = request.socket!.bytesRead
      response.write(text)
      while (request.socket!.bytesRead === before) await turn()
    }
    stopped = 0
    const [unanswered] = await ask()
    pass(60)
    await assert.rejects(unanswered, /timed out/, what)

    const [half, stops] = await ask()
    await send(stops, 'half')
    pass(60)
    await assert.rejects(half, /timed out/, what)

    // Four minutes for a few letters, but never a whole one without any.
    const [slow, goesOn] = await ask()
    for (const letter of 'slow') {
      pass(50)
      await send(goesOn, letter)
    }
    pass(50)
    goesOn.end()
    assert.equal(await slow, 'slow', what)
    pass(600)
    await turn()
    assert.equal(stopped, 2, what)
  }
})

test('checks at the same time ask only once', async () => {
  let asked = 0
  const { updates } = setup(null, async () => {
    asked++
    return release('1.1.0')
  })
  await Promise.all([updates.check(), updates.check()])
  assert.equal(asked, 1)
})

test('each system gets its own file', () => {
  const releases = 'https://github.com/AdminGodZ/Plyhouse/releases'
  const file = (name: string): string => `${releases}/download/v1.2.0/${name}`
  assert.equal(downloadUrl('mac-arm64', '1.2.0'), file('plyhouse-macos-arm64.dmg'))
  assert.equal(downloadUrl('mac-x64', '1.2.0'), file('plyhouse-macos-x64.dmg'))
  assert.equal(downloadUrl('deb', '1.2.0'), file('plyhouse-linux-amd64.deb'))
  assert.equal(downloadUrl(null, '1.2.0'), `${releases}/tag/v1.2.0`)
})

test("another program's AppImage is not taken for Plyhouse's own", () => {
  const mounted = realpathSync(mkdtempSync(join(tmpdir(), 'plyhouse-mounted-')))
  const link = mounted + '-link'
  symlinkSync(mounted, link)
  try {
    const own = join(mounted, 'plyhouse')
    const APPIMAGE = '/home/someone/Some.AppImage'
    assert.equal(runsFromAppImage({ APPIMAGE, APPDIR: mounted }, own), true)
    assert.equal(runsFromAppImage({ APPIMAGE, APPDIR: link }, own), true)
    // The Debian package, started from an editor that is an AppImage.
    assert.equal(runsFromAppImage({ APPIMAGE, APPDIR: mounted }, '/opt/Plyhouse/plyhouse'), false)
    assert.equal(runsFromAppImage({ APPIMAGE, APPDIR: mounted }, `${mounted}-2/plyhouse`), false)
    assert.equal(runsFromAppImage({ APPIMAGE, APPDIR: join(mounted, 'gone') }, own), false)
    assert.equal(runsFromAppImage({ APPIMAGE }, own), false)
    assert.equal(runsFromAppImage({}, own), false)
  } finally {
    rmSync(link)
    rmSync(mounted, { recursive: true })
  }
})
