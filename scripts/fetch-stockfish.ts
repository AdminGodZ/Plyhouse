/**
 * Puts Stockfish for this platform and architecture into
 * resources/engines/stockfish/<platform>-<arch>/ (gitignored): the official build of the Stockfish
 * developers, unchanged, and Stockfish Lite from the npm package next to it. Electron-builder ships
 * that folder as engine/stockfish, and the app uses the same one in development. Runs after every
 * `npm ci`; what is already there is not downloaded again.
 *
 *   npm run fetch:stockfish
 *
 * For a newer Stockfish, change the version and the checksums, which GitHub shows next to the files
 * of the release. The numbers in `bundledEngines` and the engine's name in the tests change with it.
 *
 * Environment:
 *   ENGINE_ARCH   arm64 or x64, to package on one kind of Mac for the other (default: this
 *                 computer's).
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { bundledEngines } from '../src/main/bundled-engines'

const VERSION = 'sf_19'
/** The builds run on every processor of their kind and use the best instructions it has. */
const BUILDS: Record<string, { file: string; sha256: string }> = {
  'darwin-arm64': {
    file: 'stockfish-macos-universal.tar.gz',
    sha256: 'a1f0e3bcc5a6927a11fe6fc8e54a779754645f3c2bae2cf13420fd1957adaa77'
  },
  'darwin-x64': {
    file: 'stockfish-macos-universal.tar.gz',
    sha256: 'a1f0e3bcc5a6927a11fe6fc8e54a779754645f3c2bae2cf13420fd1957adaa77'
  },
  'linux-arm64': {
    file: 'stockfish-linux-arm64-universal.tar.gz',
    sha256: 'fe26cfd1d9db4c8af3d21e24d9ff34cacb31c1f940085a7583da11796f2bac01'
  },
  'linux-x64': {
    file: 'stockfish-linux-x86-64-universal.tar.gz',
    sha256: '9defc0d4e55d49c65a6d042f3e571a39fcea499ade6dbe741b53b8c65e03611f'
  },
  'win32-arm64': {
    file: 'stockfish-windows-arm64-universal.zip',
    sha256: '8372ad3f0d7276deb2c70f801f541ec7db463219fc6d9c7592864e542aa4f401'
  },
  'win32-x64': {
    file: 'stockfish-windows-x86-64-universal.zip',
    sha256: '3c8bf1f9ea66a09350a40df4f632288285ac206d99f33ab5842c408fc30b48a7'
  }
}

const root = resolve(__dirname, '..')
const system = `${process.platform}-${process.env.ENGINE_ARCH || process.arch}`
const folder = join(root, 'resources', 'engines', 'stockfish', system)
const suffix = process.platform === 'win32' ? '.exe' : ''
const executable = join(folder, `stockfish${suffix}`)
/** Says which download the executable comes from. */
const receipt = join(folder, 'download.txt')

async function download({ file, sha256 }: { file: string; sha256: string }): Promise<void> {
  const url = `https://github.com/official-stockfish/Stockfish/releases/download/${VERSION}/${file}`
  console.log(`Downloading ${url}`)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${url}.`)
  const bytes = Buffer.from(await response.arrayBuffer())
  const found = createHash('sha256').update(bytes).digest('hex')
  if (found !== sha256)
    throw new Error(`${file} is not the expected file. Its SHA-256 is ${found}.`)
  const archive = join(folder, file)
  await writeFile(archive, bytes)
  const program = file.replace(/\.(tar\.gz|zip)$/, '') + suffix
  // Windows has a tar that opens .zip files. The one of Git or MSYS2, which may come first, doesn't.
  const tar = suffix ? join(process.env.SystemRoot!, 'System32', 'tar.exe') : 'tar'
  const files = [program, 'Copying.txt'].map((name) => `stockfish/${name}`)
  const { status, error } = spawnSync(tar, ['-xf', file, '--strip-components=1', ...files], {
    cwd: folder,
    stdio: 'inherit'
  })
  if (status !== 0) throw new Error(`${file} could not be unpacked. ${error?.message ?? ''}`)
  renameSync(join(folder, program), executable)
  rmSync(archive)
  await writeFile(receipt, sha256)
}

async function main(): Promise<void> {
  mkdirSync(folder, { recursive: true })
  const [, lite] = bundledEngines
  for (const file of [lite.file, lite.file.replace(/js$/, 'wasm')])
    copyFileSync(join(root, 'node_modules', 'stockfish', 'bin', file), join(folder, file))
  const build = BUILDS[system]
  if (!build) return console.log(`There is no Stockfish for ${system}. Lite takes its place.`)
  if (existsSync(executable) && existsSync(receipt))
    if (readFileSync(receipt, 'utf8') === build.sha256) return
  await download(build)
  console.log(`Stockfish is in ${folder}`)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
