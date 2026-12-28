import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { registerHooks } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { UnsignedRelease, readRelease, releaseText, type Release } from '../src/main/signed-release'
import { FILES } from '../src/main/updates'

const owner = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const stranger = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const text = ({ publicKey }: typeof owner): string =>
  publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
const KEYS = [text(generateKeyPairSync('ec', { namedCurve: 'P-256' })), text(owner)]
const signed = (release: Release, { privateKey } = owner): string =>
  JSON.stringify({
    ...release,
    signature: sign('sha256', Buffer.from(releaseText(release)), privateKey).toString('base64')
  })
const RELEASE: Release = { version: '1.6.0', files: { 'a.exe': 'sum', 'b.dmg': 'other sum' } }

test('only what one of the keys signed counts', () => {
  assert.deepEqual(readRelease(signed(RELEASE), KEYS), RELEASE)
  const changed = (value: object): string =>
    JSON.stringify({ ...JSON.parse(signed(RELEASE)), ...value })
  for (const wrong of [
    signed(RELEASE, stranger),
    changed({ version: '9.0.0' }),
    changed({ files: { ...RELEASE.files, 'a.exe': 'bad' } }),
    changed({ files: { ...RELEASE.files, 'c.exe': 'bad' } }),
    changed({ signature: undefined }),
    changed({ signature: '' }),
    JSON.stringify(RELEASE),
    'null',
    '',
    '<html>'
  ])
    assert.throws(() => readRelease(wrong, KEYS), UnsignedRelease, wrong)
  assert.throws(() => readRelease(signed(RELEASE), []), UnsignedRelease)
})

test("Plyhouse knows the owner's key and a reserve", () => {
  const { release, keys } = JSON.parse(readFileSync('resources/update.json', 'utf8'))
  assert.equal(
    release,
    'https://github.com/AdminGodZ/Plyhouse/releases/latest/download/signature.json'
  )
  assert.equal(new Set(keys).size, 2)
  // Reading fails for another reason if one of them is no key.
  for (const key of keys) assert.match(key, /^MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE[\w+/]{86}==$/)
})

/** The real updaters of electron-updater, with a stand-in for Electron and for GitHub. */
test('the updaters take only the file that was signed', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'plyhouse-signed-'))
  const { platform, resourcesPath } = process
  const before = { ...process.env }
  const quiet = { info: console.info, warn: console.warn, error: console.error }
  after(() => {
    Object.defineProperty(process, 'platform', { value: platform })
    Object.defineProperty(process, 'resourcesPath', { value: resourcesPath, configurable: true })
    process.env = before
    Object.assign(console, quiet)
    rmSync(folder, { recursive: true, force: true })
  })
  Object.assign(console, { info: () => {}, warn: () => {}, error: () => {} })
  const image = join(folder, 'Plyhouse.AppImage')
  Object.assign(process.env, {
    XDG_CACHE_HOME: join(folder, 'cache'),
    LOCALAPPDATA: join(folder, 'cache'),
    TEST_UPDATER_ARCH: 'x64',
    APPIMAGE: image
  })
  Object.assign(globalThis, {
    electronStandIn: {
      app: {
        isPackaged: true,
        whenReady: async () => {},
        getVersion: () => '1.5.0',
        getName: () => 'plyhouse',
        getAppPath: () => folder,
        getPath: () => join(folder, 'data'),
        quit: () => {},
        once: () => {}
      },
      net: { request: (options: http.RequestOptions) => http.request(options) },
      session: { fromPartition: () => ({}) },
      autoUpdater: { emit: () => {} }
    }
  })
  const hooks = registerHooks({
    resolve: (name, context, next) =>
      name === 'electron'
        ? { url: 'stand-in:electron', shortCircuit: true, format: 'commonjs' }
        : next(name, context),
    load: (url, context, next) =>
      url === 'stand-in:electron'
        ? {
            format: 'commonjs',
            shortCircuit: true,
            source: 'module.exports = globalThis.electronStandIn'
          }
        : next(url, context)
  })
  after(() => hooks.deregister())
  const { updateInstaller } = await import('../src/main/update-installer')

  const sum = (body: string): string => createHash('sha512').update(body).digest('base64')
  const other = FILES['mac-x64']
  const files = {
    [FILES.appimage]: sum('good'),
    [FILES.windows]: sum('good'),
    [other]: sum('signed, but for another system')
  }
  const release: Release = { version: '1.6.0', files }
  let served = { list: '', body: '' }
  let asked: string[] = []
  const server = http.createServer((request, response) => {
    asked.push(request.url!.split('?')[0])
    if (request.url!.includes('.yml')) response.end(served.list)
    else if (request.url!.includes('blockmap')) response.writeHead(404).end()
    else response.end(served.body)
  })
  await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening))
  after(() => server.close())
  mkdirSync(join(folder, 'resources'))
  writeFileSync(
    join(folder, 'resources', 'app-update.yml'),
    `provider: generic\nurl: http://127.0.0.1:${(server.address() as AddressInfo).port}\nupdaterCacheDirName: plyhouse\n`
  )
  Object.defineProperty(process, 'resourcesPath', {
    value: join(folder, 'resources'),
    configurable: true
  })

  for (const kind of ['appimage', 'windows'] as const) {
    Object.defineProperty(process, 'platform', { value: kind === 'windows' ? 'win32' : 'linux' })
    const list = (value: object = {}, file: object = {}): string =>
      JSON.stringify({
        version: '1.6.0',
        files: [{ url: FILES[kind], sha512: sum('good'), ...file }],
        ...value
      })
    const get = async (offered: string, body = 'good'): Promise<string> => {
      served = { list: offered, body }
      asked = []
      rmSync(join(folder, 'cache'), { recursive: true, force: true })
      writeFileSync(image, 'old', { mode: 0o755 })
      try {
        const update = await updateInstaller(kind, () => {})!.start(release)
        await update!.downloaded
        return 'downloaded'
      } catch (error) {
        return error instanceof UnsignedRelease ? 'unsigned' : String(error).slice(0, 80)
      }
    }
    // Whatever GitHub's list says, only the signed file is fetched, and only its content counts.
    for (const offered of [
      list(),
      list({}, { sha512: sum('bad') }),
      list({}, { isAdminRightsRequired: true }),
      list({}, { url: `${FILES[kind]}?` }),
      list({ files: [{ url: other, sha512: files[other] }] }),
      list({ files: [{ url: 'another.exe', sha512: sum('bad') }], path: 'another.exe' }),
      list({ files: undefined, path: 'another.AppImage', sha512: sum('bad') }),
      list({ files: 'x' }),
      list({ files: [null] }),
      list({ packages: { x64: { path: 'more.7z', sha512: sum('bad') } } })
    ]) {
      assert.equal(await get(offered), 'downloaded', `${kind}: ${offered}`)
      const fetched = asked.filter((path) => !/\.(yml|blockmap)$/.test(path))
      assert.deepEqual([...new Set(fetched)], [`/${FILES[kind]}`], `${kind}: ${offered}`)
      assert.equal(await get(offered, 'bad'), 'unsigned', `${kind}: ${offered}`)
    }
    assert.equal(await get(list({ version: '1.7.0' })), 'unsigned', kind)
  }
})
