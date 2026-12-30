/**
 * Compiles `kernels.rs`, the fast loops of the screenshot reader, into `src/shared/screenshot`.
 * Only needed after a change to that file, with Rust from https://rustup.rs and once
 *
 *   rustup toolchain install 1.100.0 --profile minimal --target wasm32-unknown-unknown
 *   node --import tsx scripts/board-reader/build-kernels.ts
 *
 * With `--check` it changes nothing and fails if the module in the repository is another one.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/** Always the same version, so that the same source gives the same bytes. */
const RUST = '1.100.0'
const SOURCE = resolve(__dirname, 'kernels.rs')
const TARGET = resolve(__dirname, '../../src/shared/screenshot/kernels.ts')

function compile(): Buffer {
  const folder = mkdtempSync(join(tmpdir(), 'plyhouse-kernels-'))
  try {
    const output = join(folder, 'kernels.wasm')
    const options = [
      ['--edition', '2021', '--target', 'wasm32-unknown-unknown', '--crate-type', 'cdylib'],
      ['opt-level=3', 'panic=abort', 'strip=symbols', 'target-feature=+simd128'],
      // The page makes the memory, and has to know where the module's own part of it ends.
      ['--import-memory', '--export=__heap_base', '-zstack-size=65536'].map((x) => `link-arg=${x}`)
    ]
    const [target, ...code] = options
    const flags = code.flat().flatMap((option) => ['-C', option])
    execFileSync('rustup', ['run', RUST, 'rustc', ...target, ...flags, '-o', output, SOURCE], {
      stdio: 'inherit'
    })
    return readFileSync(output)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

const source = readFileSync(SOURCE, 'utf8').replaceAll('\r\n', '\n')
const module = compile()
const text = `/** Compiled by scripts/board-reader/build-kernels.ts from kernels.rs beside it. */
export const KERNELS =
  '${module.toString('base64')}'
/** The SHA-256 of that file. A test compares them. */
export const SOURCE = '${createHash('sha256').update(source).digest('hex')}'
`
if (!process.argv.includes('--check')) {
  writeFileSync(TARGET, text)
  console.log(`Wrote ${module.length} bytes of WebAssembly to ${TARGET}`)
} else if (readFileSync(TARGET, 'utf8').replaceAll('\r\n', '\n') !== text) {
  console.error('kernels.ts does not come from this kernels.rs. Run this script without --check.')
  process.exitCode = 1
} else console.log('kernels.ts comes from this kernels.rs.')
