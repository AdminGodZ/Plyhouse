/**
 * The last step of a release, on the owner's Mac: checks the draft that the release workflow made,
 * signs it and makes it public. Installed copies only take a release that is signed.
 *
 *   npm run sign-release                 for the version in package.json
 *   npm run sign-release -- --reserve    with the reserve key, once this Mac or its key is gone
 *   npm run sign-release -- --new-keys   makes both keys, and writes them to resources/update.json
 *
 * The key lies in this Mac's security chip (scripts/release-key.swift). Each signature takes a
 * fingerprint. The reserve key is a text in the owner's password manager.
 */
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign
} from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { readRelease, releaseText, type Release } from '../src/main/signed-release'

const REPOSITORY = 'AdminGodZ/Plyhouse'
const DOWNLOADS = [
  'plyhouse-windows-x64.exe',
  'plyhouse-linux-x86_64.AppImage',
  'plyhouse-linux-amd64.deb',
  'plyhouse-macos-arm64.dmg',
  'plyhouse-macos-x64.dmg'
]
/** They tell installed copies about the downloads. */
const LISTS = ['latest.yml', 'latest-linux.yml', 'plyhouse-windows-x64.exe.blockmap']
const KEYS = 'resources/update.json'
const folder = join(homedir(), 'Library', 'Application Support', 'Plyhouse release')
const keyFile = join(folder, 'key')

const run = (command: string, ...args: string[]): string =>
  execFileSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 26 }).trim()
const hash = (file: string, kind: 'sha256' | 'sha512'): Buffer =>
  createHash(kind).update(readFileSync(file)).digest()

function chip(input: string, ...args: string[]): string {
  // The name that the question for the fingerprint shows.
  const program = join(folder, 'Plyhouse release')
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  run('swiftc', '-O', 'scripts/release-key.swift', '-o', program)
  const { status, stdout, stderr } = spawnSync(program, args, { input, encoding: 'utf8' })
  if (status !== 0) throw new Error(stderr.trim())
  return stdout.trim()
}

/** A window of macOS. The script comes in through a pipe, so that no list of programs shows it. */
function ask(script: string): string {
  const input = `tell current application to activate\n${script}`
  const { status, stdout, stderr } = spawnSync('osascript', ['-'], { input, encoding: 'utf8' })
  if (status !== 0) throw new Error(stderr.trim())
  return stdout.trim()
}
const askForReserve = (text: string): string =>
  ask(
    `text returned of (display dialog "${text}" default answer "" with hidden answer with title "Plyhouse reserve key" buttons {"Cancel", "OK"} default button "OK" cancel button "Cancel")`
  ).trim()

/** The reserve key is the private number of a P-256 key. The public half completes it. */
const reserveKey = (secret: string, publicKey: string): ReturnType<typeof createPrivateKey> =>
  createPrivateKey({
    key: {
      ...createPublicKey({
        key: Buffer.from(publicKey, 'base64'),
        type: 'spki',
        format: 'der'
      }).export({ format: 'jwk' }),
      d: secret
    },
    format: 'jwk'
  })

function makeKeys(): void {
  assert.ok(!existsSync(keyFile), `There is a key already: ${keyFile}`)
  const fresh = `${keyFile}.new`
  rmSync(fresh, { force: true })
  const main = chip('', 'create', fresh)
  const reserve = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const secret = reserve.privateKey.export({ format: 'jwk' }).d!
  for (;;) {
    ask(
      `set the clipboard to text returned of (display dialog "Save this reserve key in your password manager. You only need it if this Mac is ever lost or broken." & return & return & "Keep it secret. Whoever has it could sign updates for Plyhouse." default answer "${secret}" with title "Plyhouse reserve key" buttons {"Cancel", "Copy"} default button "Copy" cancel button "Cancel")`
    )
    if (
      askForReserve('Saved it? Then paste the reserve key here, out of your password manager.') ===
      secret
    )
      break
  }
  ask('set the clipboard to ""')
  renameSync(fresh, keyFile)
  const settings = JSON.parse(readFileSync(KEYS, 'utf8'))
  settings.keys = [
    main,
    reserve.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  ]
  writeFileSync(KEYS, JSON.stringify(settings, null, 2) + '\n')
  console.log(`Both keys are ready. Their public halves are in ${KEYS}.`)
}

interface Assets {
  isDraft: boolean
  isImmutable: boolean
  assets: { name: string; digest: string }[]
}
const look = (tag: string): Assets =>
  JSON.parse(
    run('gh', 'release', 'view', tag, '-R', REPOSITORY, '--json', 'isDraft,isImmutable,assets')
  )

/** The keys that the copies of the version before know. They have to accept this one. */
function olderKeys(): string[] | null {
  const tag = run('gh', 'release', 'view', '-R', REPOSITORY, '--json', 'tagName', '-q', '.tagName')
  run('git', 'fetch', '--quiet', 'origin', 'tag', tag)
  const { status, stdout } = spawnSync('git', ['show', `${tag}:${KEYS}`], { encoding: 'utf8' })
  return status === 0 ? JSON.parse(stdout).keys : null
}

async function signRelease(withReserve: boolean): Promise<void> {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
  const { keys } = JSON.parse(readFileSync(KEYS, 'utf8')) as { keys: string[] }
  const tag = `v${version}`
  // Only what lies here, and is on master, can be signed.
  const commit = run('git', 'rev-parse', 'HEAD')
  run('git', 'fetch', '--quiet', 'origin', 'master', 'tag', tag)
  assert.equal(run('git', 'rev-parse', `${tag}^{commit}`), commit, `${tag} is another commit.`)
  run('git', 'merge-base', '--is-ancestor', commit, 'origin/master')
  assert.ok(look(tag).isDraft, `${tag} is public already.`)

  const dist = mkdtempSync(join(tmpdir(), 'plyhouse-release-'))
  try {
    run('gh', 'release', 'download', tag, '-R', REPOSITORY, '-D', dist)
    const names = [...DOWNLOADS, ...LISTS]
    // GitHub notes down which workflow made a file, and from which commit.
    await Promise.all(
      names.map((name) =>
        promisify(execFile)('gh', [
          'attestation',
          'verify',
          join(dist, name),
          ...['--repo', REPOSITORY, '--source-ref', `refs/tags/${tag}`, '--source-digest', commit],
          ...['--signer-workflow', `${REPOSITORY}/.github/workflows/release.yml`]
        ])
      )
    )
    console.log(`GitHub built all ${names.length} files from ${commit.slice(0, 7)}.`)
    const release: Release = {
      version,
      files: Object.fromEntries(
        DOWNLOADS.map((name) => [name, hash(join(dist, name), 'sha512').toString('base64')])
      )
    }
    const words = releaseText(release)
    let signature: string
    if (withReserve) {
      const secret = askForReserve(`Paste the reserve key to sign Plyhouse ${version}.`)
      signature = sign('sha256', Buffer.from(words), reserveKey(secret, keys[1])).toString('base64')
    } else signature = chip(words, 'sign', keyFile, `sign Plyhouse ${version}`)

    const file = join(dist, 'signature.json')
    const text = JSON.stringify({ ...release, signature }, null, 2) + '\n'
    readRelease(text, keys)
    const older = olderKeys()
    if (older) readRelease(text, older)
    writeFileSync(file, text)
    run('gh', 'release', 'upload', tag, file, '-R', REPOSITORY, '--clobber')

    // Nobody may have changed a file since the download.
    const sums = Object.fromEntries(
      [...names, 'signature.json'].map((name) => [
        name,
        `sha256:${hash(join(dist, name), 'sha256').toString('hex')}`
      ])
    )
    const check = (): Assets => {
      const found = look(tag)
      assert.deepEqual(
        Object.fromEntries(found.assets.map(({ name, digest }) => [name, digest])),
        sums
      )
      return found
    }
    check()
    run('gh', 'release', 'edit', tag, '-R', REPOSITORY, '--draft=false', '--latest')
    const { isDraft, isImmutable } = check()
    assert.deepEqual([isDraft, isImmutable], [false, true], 'The release can still be changed.')
    console.log(`Plyhouse ${version} is signed and public, and GitHub locked its files.`)
  } finally {
    rmSync(dist, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  const [option] = process.argv.slice(2)
  if (option === '--new-keys') makeKeys()
  else await signRelease(option === '--reserve')
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
