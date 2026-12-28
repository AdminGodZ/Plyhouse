import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defaultElectronGetCacheRoot } from 'app-builder-lib/out/util/electronGet.js'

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
function pinElectron() {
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
}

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
    const by = typeof author === 'object' ? author.name : author
    texts.set(title, file ? read(folder, file).trim() : `${license}, ${by ?? 'no author named'}`)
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
export default function beforePack() {
  pinElectron()
  collectLicenses()
}
