import { test } from 'node:test'
import assert from 'node:assert/strict'
import { availableParallelism } from 'node:os'
import { MAX_THREADS, engineLimit, maxHash } from '../src/main/engine-limits'
import { defaultPreferences, playMoveTime, validatePreferences } from '../src/shared/validation'
import type { Preferences } from '../src/shared/types'

const GB = 1024 ** 3

test('an engine gets up to a quarter of the memory, 4 GB at most', () => {
  assert.equal(maxHash(64 * GB), 4096)
  assert.equal(maxHash(16 * GB), 4096)
  // Computers report a little less memory than they are sold with.
  assert.equal(maxHash(15.8 * GB), 2048)
  assert.equal(maxHash(8 * GB), 2048)
  assert.equal(maxHash(1 * GB), 256)
  assert.equal(maxHash(1), 1)
})

test('full strength means every core, and no more memory than the bundled Stockfish can address', () => {
  assert.equal(MAX_THREADS, availableParallelism())
  assert.equal(engineLimit('Threads', true), MAX_THREADS)
  assert.equal(engineLimit('Threads', false), MAX_THREADS)
  assert.ok(engineLimit('Hash', true) <= 1024)
  assert.equal(engineLimit('Hash', false), maxHash())
  assert.equal(engineLimit('Move Overhead', true), Infinity)
})

test('the computer takes the time you give it, and less when its clock runs low', () => {
  assert.equal(playMoveTime(10_000, null, 0), 10_000)
  assert.equal(playMoveTime(10_000, 600_000, 0), 10_000)
  assert.equal(playMoveTime(30_000, 60_000, 0), 3_000)
  assert.equal(playMoveTime(30_000, 60_000, 5), 7_000)
  assert.equal(playMoveTime(1_000, 200, 0), 50)
  // It never runs out of time, however long the game is.
  for (const increment of [0, 2]) {
    let clock = 60_000
    for (let move = 0; move < 200 && clock > 1_000; move++) {
      clock -= playMoveTime(30_000, clock, increment)
      assert.ok(clock > 0)
      clock += increment * 1000
    }
  }
})

test('the time per move is kept, and one second for old or damaged settings', () => {
  const read = (thinkSeconds: unknown): number =>
    validatePreferences({ ...defaultPreferences, thinkSeconds } as Preferences).thinkSeconds
  assert.equal(read(30), 30)
  for (const damaged of [undefined, 0, 61, 2.5, '3', null]) assert.equal(read(damaged), 1)
})
