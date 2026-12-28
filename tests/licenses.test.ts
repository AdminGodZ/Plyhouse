import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { isBuiltin } from 'node:module'

test('the license text of every package in the app is collected', async () => {
  // Plain JavaScript, which electron-builder loads.
  const path = '../scripts/before-pack.mjs'
  const { BUNDLED } = (await import(path)) as { BUNDLED: string[] }
  const used = new Set<string>()
  for (const file of readdirSync('src', { recursive: true, encoding: 'utf8' })) {
    if (!/\.(tsx?|css)$/.test(file)) continue
    const source = readFileSync(join('src', file), 'utf8')
    for (const [, name] of source.matchAll(/(?:from|import|import\() ?'([@a-z][\w./@-]*)'/g)) {
      const [scope, rest] = name.split('/')
      if (!isBuiltin(name) && scope !== '@' && scope !== '@renderer')
        used.add(scope.startsWith('@') ? `${scope}/${rest}` : scope)
    }
  }
  // Electron brings its own, and shadcn only lends its style sheet to the build.
  for (const other of ['electron', 'shadcn']) used.delete(other)
  assert.deepEqual([...used].sort(), [...BUNDLED].sort())
})
