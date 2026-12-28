import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  defaultElectronGetCacheRoot,
  resolveSeededChecksums
} from 'app-builder-lib/out/util/electronGet.js'

/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JavaScript */
const modules = join(import.meta.dirname, '..', 'node_modules')
const read = (...path) => readFileSync(join(...path), 'utf8')

/** What the app is made of. Their own dependencies are found from here. */
export const BUNDLED = [
  '@electron-toolkit/utils',
  '@fontsource-variable/geist',
  'chess.js',
  'class-variance-authority',
  'cn',
  'electron-updater',
  'lucide-react',
  'radix-ui',
  'react',
  'react-dom',
  'react-resizable-panels',
  'tailwindcss',
  'tw-animate-css'
]

/**
 * Electron's archive has to be the one that package-lock.json stands for. Otherwise electron-builder
 * would compare it with a list from the same place as the archive.
 */
async function pinElectron() {
  const { version } = JSON.parse(read(modules, 'electron', 'package.json'))
  const checksums = JSON.parse(read(modules, 'electron', 'checksums.json'))
  const cache = defaultElectronGetCacheRoot()
  mkdirSync(cache, { recursive: true })
  writeFileSync(
    join(cache, `SHASUMS256.txt-${version}`),
    Object.entries(checksums)
      .map(([file, sum]) => `${sum} *${file}\n`)
      .join('')
  )
  // Another electron-builder could look elsewhere, and would then say nothing.
  const [archive] = Object.keys(checksums)
  if (!(await resolveSeededChecksums(cache, version, archive)))
    throw new Error("electron-builder does not take Electron's checksums from package-lock.json.")
}

/** Some packages only name their license. This is the text of the MIT license after its author. */
const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute,
sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES
OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`

/** The license texts of everything in the app that has no license file of its own there. */
function collectLicenses() {
  const texts = new Map()
  const visit = (name, from) => {
    let folder = join(from, 'node_modules', name)
    if (!existsSync(folder)) folder = join(modules, name)
    const { version, license, author, dependencies } = JSON.parse(read(folder, 'package.json'))
    const title = `${name} ${version}`
    if (texts.has(title)) return
    const file = readdirSync(folder).find((file) => /^licen[cs]e(\.\w+)?$/i.test(file))
    const by = (typeof author === 'object' ? author.name : author) ?? 'its authors'
    if (!file && license !== 'MIT') throw new Error(`${title} has no license text.`)
    texts.set(
      title,
      file ? read(folder, file).trim() : `MIT License\n\nCopyright (c) ${by}\n\n${MIT}`
    )
    for (const dependency of Object.keys(dependencies ?? {})) visit(dependency, folder)
  }
  for (const name of BUNDLED) visit(name, modules)
  // Many share one text.
  const packages = new Map()
  for (const [title, text] of texts) packages.set(text, [...(packages.get(text) ?? []), title])
  const own = read(import.meta.dirname, '..', 'build', 'piece-licenses.txt').trim()
  const parts = [own, ...[...packages].map(([text, titles]) => `${titles.join('\n')}\n\n${text}`)]
  const folder = join(modules, '.cache', 'plyhouse')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'LICENSES.txt'), parts.join(`\n\n${'-'.repeat(80)}\n\n`) + '\n')
}

/** Called by electron-builder before it puts an app together. */
export default async function beforePack() {
  await pinElectron()
  collectLicenses()
}
