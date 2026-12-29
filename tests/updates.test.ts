import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
