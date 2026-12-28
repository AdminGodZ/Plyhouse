/**
 * Fails when a release would ship an Electron without current security fixes: when a newer version
 * of the same line is more than two weeks old, or when the line no longer gets fixes.
 *
 *   node scripts/check-electron.mjs
 */
import { readFileSync } from 'node:fs'

/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JavaScript */

const DAYS = 14
/** Electron maintains its three newest lines. */
const LINES = 3

const { version } = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages[
  'node_modules/electron'
]
const response = await fetch('https://registry.npmjs.org/electron')
if (!response.ok) throw new Error(`npm answered with ${response.status}.`)
const { time, 'dist-tags': tags } = await response.json()
const numbers = (version) => version.split('.').map(Number)
const [major, minor, patch] = numbers(version)
const missed = Object.keys(time).filter((other) => {
  if (!/^\d+\.\d+\.\d+$/.test(other)) return false
  const [a, b, c] = numbers(other)
  const age = (Date.now() - Date.parse(time[other])) / 86_400_000
  return a === major && (b > minor || (b === minor && c > patch)) && age > DAYS
})
if (missed.length) {
  console.error(`Electron ${version} is outdated. Update it: npm install -D electron@^${major}`)
  process.exitCode = 1
} else if (major <= numbers(tags.latest)[0] - LINES) {
  console.error(`Electron ${major} gets no more fixes. The newest is ${tags.latest}.`)
  process.exitCode = 1
} else console.log(`Electron ${version} is current.`)
