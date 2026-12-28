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
import type { UpdateNotice } from '../src/shared/types'

function setup(
  installer: UpdateInstaller | null,
  latest: () => Promise<string>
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
const never = (): Promise<string> => Promise.reject(new Error('should not be asked'))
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
  let latest = 'v1.1.0'
  const { updates, announced } = setup(null, async () => latest)
  assert.deepEqual(await updates.check(), { state: 'current' })
  latest = 'v1.2.0'
  assert.deepEqual(await updates.check(), { state: 'available', version: '1.2.0' })
  await updates.check()
  assert.deepEqual(announced, [{ version: '1.2.0', action: 'download' }])
  latest = 'v1.3.0'
  await updates.check()
  assert.deepEqual(updates.notice, { version: '1.3.0', action: 'download' })
})

test('an update downloads first, and only then asks for a restart', async () => {
  let finish = (): void => {}
  let starts = 0
  let installs = 0
  const { updates, announced } = setup(
    {
      start: async () => {
        starts++
        return { version: '1.2.0', downloaded: new Promise<void>((resolve) => (finish = resolve)) }
      },
      installAndRestart: () => installs++
    },
    never
  )
  assert.deepEqual(await updates.check(), { state: 'downloading', version: '1.2.0' })
  assert.deepEqual(await updates.check(), { state: 'downloading', version: '1.2.0' })
  updates.installAndRestart()
  assert.deepEqual([starts, installs, announced], [1, 0, []])
  finish()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(announced, [{ version: '1.2.0', action: 'restart' }])
  assert.deepEqual(await updates.check(), { state: 'ready', version: '1.2.0' })
  updates.installAndRestart()
  assert.deepEqual([starts, installs], [1, 1])
})

test('a failed download offers the file, and the next check tries again', () =>
  quiet(async () => {
    let works = false
    const { updates, announced } = setup(
      {
        start: async () => ({
          version: '1.2.0',
          downloaded: works ? Promise.resolve() : Promise.reject(new Error('connection lost'))
        }),
        installAndRestart: () => assert.fail('nothing to install')
      },
      never
    )
    await updates.check()
    await new Promise((resolve) => setImmediate(resolve))
    updates.installAndRestart()
    works = true
    await updates.check()
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(announced, [
      { version: '1.2.0', action: 'download' },
      { version: '1.2.0', action: 'restart' }
    ])
  }))

test('when the updater fails, the newest version is still found', () =>
  quiet(async () => {
    const installer: UpdateInstaller = {
      start: () => Promise.reject(new Error('no latest.yml')),
      installAndRestart: () => {}
    }
    const { updates } = setup(installer, async () => 'v1.2.0')
    assert.deepEqual(await updates.check(), { state: 'available', version: '1.2.0' })
    const offline = setup(installer, () => Promise.reject(new Error('offline')))
    await assert.rejects(offline.updates.check(), /offline/)
    assert.deepEqual(offline.announced, [])
  }))

test('checks at the same time ask only once', async () => {
  let asked = 0
  const { updates } = setup(null, async () => {
    asked++
    return 'v1.1.0'
  })
  await Promise.all([updates.check(), updates.check()])
  assert.equal(asked, 1)
})

test('each system gets its own file', () => {
  const latest = 'https://github.com/AdminGodZ/Plyhouse/releases/latest'
  assert.equal(downloadUrl('mac-arm64'), `${latest}/download/plyhouse-macos-arm64.dmg`)
  assert.equal(downloadUrl('mac-x64'), `${latest}/download/plyhouse-macos-x64.dmg`)
  assert.equal(downloadUrl('deb'), `${latest}/download/plyhouse-linux-amd64.deb`)
  assert.equal(downloadUrl(null), latest)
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
