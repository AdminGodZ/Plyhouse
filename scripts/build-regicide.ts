/**
 * Builds the Regicide checkers engine from source for this platform and architecture, into
 * resources/engines/regicide/<platform>-<arch>/regicide (gitignored). Electron-builder ships that
 * folder as extraResources (engine/regicide), and the app resolves the same path in development.
 * Next to it goes checkerboard-host, the program that runs people's own checkers engines (native/).
 *
 *   npm run build:regicide
 *
 * Environment:
 *   REGICIDE_SRC           Regicide source checkout. Default: a sibling ../Regicide next to this
 *                          repository, otherwise a clone of https://github.com/AdminGodZ/Regicide
 *                          kept in node_modules/.cache/regicide/src.
 *   REGICIDE_REF           Branch, tag or commit to build in the cached clone (default: its default
 *                          branch, updated on every run). Ignored for REGICIDE_SRC and ../Regicide,
 *                          which are built as they are and never modified.
 *   REGICIDE_TARGET_FLAGS  Compiler target flags, replacing the portable defaults below.
 *   REGICIDE_ARCH          arm64 or x64, to build on one kind of Mac for the other (default: this
 *                          computer's). The new engine is then not tried out, as it may not run here.
 *
 * Target: Regicide's CMake defaults to -march=native, which builds for the host CPU and can crash
 * with an illegal instruction on another machine. This script turns that off
 * (-DREGICIDE_NATIVE=OFF) and chooses a portable baseline instead:
 *   arm64 macOS  -mcpu=apple-m1       every Apple Silicon Mac; includes the dot-product
 *                                     instructions Regicide's NEON NNUE path needs
 *   arm64 other  -march=armv8.2-a+dotprod
 *   x64          -march=x86-64-v2     SSE4.2 and POPCNT, every x64 Mac that runs macOS 12; the
 *                                     NNUE then uses its scalar code (AVX2 needs x86-64-v3)
 * macOS builds also target macOS 12, Electron's minimum.
 */
import { spawn, spawnSync, type SpawnSyncOptions } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync, copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(__dirname, '..')
const repository = 'https://github.com/AdminGodZ/Regicide.git'
const platform = process.platform
const arch = process.env.REGICIDE_ARCH || process.arch
const suffix = platform === 'win32' ? '.exe' : ''
const executable = `regicide${suffix}`
const host = `checkerboard-host${suffix}`
const cache = join(root, 'node_modules', '.cache', 'regicide')

function run(command: string, args: string[], options: SpawnSyncOptions = {}): void {
  console.log(`> ${command} ${args.join(' ')}`)
  const result = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (result.error) throw new Error(`${command} could not start: ${result.error.message}`)
  if (result.status !== 0) throw new Error(`${command} failed with exit code ${result.status}.`)
}

function output(command: string, args: string[], cwd: string): string {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' })
  return result.status === 0 ? result.stdout.trim() : ''
}

function sourceDirectory(): string {
  if (process.env.REGICIDE_SRC) {
    const source = resolve(process.env.REGICIDE_SRC)
    if (!existsSync(join(source, 'CMakeLists.txt')))
      throw new Error(`REGICIDE_SRC=${source} is not a Regicide checkout (no CMakeLists.txt).`)
    return source
  }
  const sibling = resolve(root, '..', 'Regicide')
  if (existsSync(join(sibling, 'CMakeLists.txt'))) return sibling
  const clone = join(cache, 'src')
  if (!existsSync(join(clone, '.git'))) {
    mkdirSync(cache, { recursive: true })
    run('git', ['clone', repository, clone])
  } else run('git', ['-C', clone, 'fetch', '--tags', 'origin'])
  const ref = process.env.REGICIDE_REF
  if (ref) run('git', ['-C', clone, 'checkout', '--detach', ref])
  else {
    const branch =
      output('git', ['rev-parse', '--abbrev-ref', 'origin/HEAD'], clone) || 'origin/main'
    run('git', ['-C', clone, 'checkout', '--detach', branch])
  }
  return clone
}

function targetFlags(): string {
  if (process.env.REGICIDE_TARGET_FLAGS !== undefined) return process.env.REGICIDE_TARGET_FLAGS
  if (arch === 'arm64') return platform === 'darwin' ? '-mcpu=apple-m1' : '-march=armv8.2-a+dotprod'
  if (arch === 'x64') return '-march=x86-64-v2'
  return ''
}

function smokeTest(binary: string): string {
  const result = spawnSync(binary, [], {
    input: 'position startpos\ngo depth 4\nquit\n',
    encoding: 'utf8',
    timeout: 60000
  })
  const best = result.stdout?.match(/^bestmove (\S+)/m)?.[1]
  if (!best)
    throw new Error(
      `The built engine did not answer a search.\n${result.stdout ?? ''}${result.stderr ?? ''}`
    )
  return best
}

/** Lets the host run the small engine that is built with it. */
async function hostSmokeTest(binary: string, engine: string): Promise<void> {
  const child = spawn(binary, [engine], { stdio: ['pipe', 'pipe', 'inherit'], timeout: 60000 })
  let said = ''
  child.stdout.setEncoding('utf8').on('data', (text) => {
    // As Plyhouse does, it says nothing before the engine is ready. Loading must not wait for that.
    if (!said)
      child.stdin.end(
        `cmd set hashsize 99\ngo b 0 0 ${'b'.repeat(12)}${'.'.repeat(8)}${'w'.repeat(12)}\n`
      )
    said += text
  })
  await once(child, 'close')
  // It moves 12-16.
  if (!said.includes(`done 3 ${'b'.repeat(11)}....b....${'w'.repeat(12)}`))
    throw new Error(`The built host did not run an engine.\n${said}`)
  // An engine that hangs while it loads must not keep the host from ending.
  const hanging = spawnSync(binary, [engine], {
    input: 'quit\n',
    env: { ...process.env, TEST_ENGINE_HANGS: '1' },
    timeout: 20000
  })
  if (hanging.status !== 0) throw new Error('The built host did not end while its engine hung.')
  // The engine saves its setting in the registry. Outside of the host nobody may see it.
  if (platform !== 'win32') return
  const key = ['query', 'HKCU\\Software\\PlyhouseTestEngine']
  if (spawnSync('reg', key).status === 0)
    throw new Error("The built host let an engine change the user's settings.")
}

const source = sourceDirectory()
const flags = targetFlags()
// One build directory per source checkout, so switching REGICIDE_SRC never confuses CMake's cache.
const key = createHash('sha256').update(source).digest('hex').slice(0, 12)
const build = join(cache, `build-${platform}-${arch}-${key}`)
const configure = (source: string, build: string, options: string[]): string[] => [
  '-S',
  source,
  '-B',
  build,
  '-G',
  'Ninja',
  '-DCMAKE_BUILD_TYPE=Release',
  `-DCMAKE_CXX_FLAGS=${flags}`,
  ...(platform === 'darwin'
    ? [
        '-DCMAKE_OSX_DEPLOYMENT_TARGET=12.0',
        `-DCMAKE_OSX_ARCHITECTURES=${arch === 'arm64' ? 'arm64' : 'x86_64'}`
      ]
    : []),
  ...options
]
run('cmake', configure(source, build, ['-DREGICIDE_NATIVE=OFF', '-DREGICIDE_TOOLS=OFF']))
run('cmake', ['--build', build, '--target', 'regicide'])
// Not in Regicide's own build: this one is Plyhouse's.
const hostBuild = join(cache, `host-${platform}-${arch}`)
run('cmake', configure(join(root, 'native'), hostBuild, []))
run('cmake', ['--build', hostBuild])

const destination = join(root, 'resources', 'engines', 'regicide', `${platform}-${arch}`)
mkdirSync(destination, { recursive: true })
const binary = join(destination, executable)
// Old development checkouts predate Regicide's LICENSE. Never reuse a different build's notice.
const license = join(destination, 'LICENSE.txt')
if (existsSync(join(source, 'LICENSE'))) copyFileSync(join(source, 'LICENSE'), license)
else {
  rmSync(license, { force: true })
  console.warn('This Regicide checkout has no LICENSE. Use a licensed revision for distribution.')
}
copyFileSync(join(build, executable), binary)
const hostBinary = join(destination, host)
copyFileSync(join(hostBuild, host), hostBinary)
if (platform !== 'win32') for (const file of [binary, hostBinary]) chmodSync(file, 0o755)
const commit = output('git', ['rev-parse', 'HEAD'], source)
const dirty = commit && output('git', ['status', '--porcelain', '--untracked-files=no'], source)
writeFileSync(
  join(destination, 'build-info.json'),
  JSON.stringify(
    {
      source: commit ? `${repository}@${commit}${dirty ? ' (with local changes)' : ''}` : source,
      platform,
      arch,
      targetFlags: flags,
      builtAt: new Date().toISOString()
    },
    null,
    2
  ) + '\n'
)

async function tryOut(): Promise<string> {
  if (arch !== process.arch) return `for ${arch}, not tried out on this ${process.arch} computer`
  await hostSmokeTest(
    hostBinary,
    join(hostBuild, platform === 'win32' ? 'test-engine.dll' : 'test-engine.so')
  )
  return `first move from the start: ${smokeTest(binary)}`
}
void tryOut().then((proof) => console.log(`Regicide built: ${binary} (${proof})`))
