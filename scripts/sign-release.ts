/**
 * The last step of a release, on the owner's Mac: checks the draft that the release workflow made,
 * signs it and makes it public. Installed copies only take a release that is signed.
 *
 *   npm run sign-release                 for the version in package.json
 *   npm run sign-release -- --reserve    with the reserve key, once this Mac or its key is gone
 *
 * The key lies in this Mac's security chip (scripts/release-key.swift). Each signature takes a
 * fingerprint. The reserve key is a text in the owner's password manager. The public halves of both
 * are in resources/update.json and have to stay there: installed copies know no other keys.
 */
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { readRelease, releaseText, type Release } from '../src/main/signed-release'
import { FILES } from '../src/main/updates'

const REPOSITORY = 'AdminGodZ/Plyhouse'
const DOWNLOADS = Object.values(FILES)
/** They tell installed copies about the downloads. */
const LISTS = ['latest.yml', 'latest-linux.yml', 'plyhouse-windows-x64.exe.blockmap']
const KEYS = 'resources/update.json'
const folder = join(homedir(), 'Library', 'Application Support', 'Plyhouse release')
const keyFile = join(folder, 'key')

const run = (command: string, ...args: string[]): string =>
  execFileSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 26 }).trim()
const hash = (file: string, kind: 'sha256' | 'sha512'): Buffer =>
  createHash(kind).update(readFileSync(file)).digest()

function signWithChip(words: string, reason: string): string {
  // The name that the question for the fingerprint shows.
  const program = join(folder, 'Plyhouse release')
  run('swiftc', '-O', 'scripts/release-key.swift', '-o', program)
  const { status, stdout, stderr } = spawnSync(program, [keyFile, reason], {
    input: words,
    encoding: 'utf8'
  })
  if (status !== 0) throw new Error(stderr.trim())
  return stdout.trim()
}

/** The reserve key is the private number of a P-256 key. The public half completes it. */
function signWithReserve(words: string, version: string, publicKey: string): string {
  const d = run(
    'osascript',
    ...['-e', 'tell current application to activate'],
    '-e',
    `text returned of (display dialog "Paste the reserve key to sign Plyhouse ${version}." default answer "" with hidden answer with title "Plyhouse reserve key" buttons {"Cancel", "OK"} default button "OK" cancel button "Cancel")`
  )
  const half = createPublicKey({
    key: Buffer.from(publicKey, 'base64'),
    type: 'spki',
    format: 'der'
  }).export({ format: 'jwk' })
  const key = createPrivateKey({ key: { ...half, d }, format: 'jwk' })
  return sign('sha256', Buffer.from(words), key).toString('base64')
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

/** The public keys that the copies of a version know. */
function keysOf(tag: string): string[] {
  const { status, stdout } = spawnSync('git', ['show', `${tag}:${KEYS}`], { encoding: 'utf8' })
  return status === 0 ? JSON.parse(stdout).keys : []
}

async function signRelease(withReserve: boolean): Promise<void> {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
  const tag = `v${version}`
  // Only what lies here, and is on master, can be signed.
  assert.equal(run('git', 'status', '--porcelain', '--untracked-files=no'), '', 'Commit first.')
  const commit = run('git', 'rev-parse', 'HEAD')
  run('git', 'fetch', '--quiet', '--tags', 'origin', 'master')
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
          ...['--signer-workflow', `${REPOSITORY}/.github/workflows/release.yml`],
          '--deny-self-hosted-runners'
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
    const signature = withReserve
      ? signWithReserve(words, version, keysOf(tag)[1])
      : signWithChip(words, `sign Plyhouse ${version}`)

    const file = join(dist, 'signature.json')
    const text = JSON.stringify({ ...release, signature }, null, 2) + '\n'
    // People skip versions. So the copies of every version have to accept it.
    for (const other of run('git', 'tag', '--list', 'v*', '--merged', commit).split('\n')) {
      const keys = keysOf(other)
      if (other === tag || keys.length) readRelease(text, keys)
    }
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
    // GitHub may need a moment to lock it.
    let { isDraft, isImmutable } = check()
    for (let wait = 0; !isImmutable && wait < 15; wait++) {
      await sleep(2000)
      ;({ isDraft, isImmutable } = check())
    }
    assert.deepEqual([isDraft, isImmutable], [false, true], 'The release can still be changed.')
    console.log(`Plyhouse ${version} is signed and public, and GitHub locked its files.`)
  } finally {
    rmSync(dist, { recursive: true, force: true })
  }
}

signRelease(process.argv[2] === '--reserve').catch((error) => {
  console.error(error)
  process.exitCode = 1
})
