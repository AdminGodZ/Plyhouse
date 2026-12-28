import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { AWAY_MS, watchAway } from '../src/main/away'

test('a window is away after a minute out of sight, and back at once', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  const state = { visible: true, minimized: false }
  const window = Object.assign(new EventEmitter(), {
    isVisible: () => state.visible,
    isMinimized: () => state.minimized
  })
  // Second by second, because the mocked clock jumps to the end of a tick at once.
  const pass = (ms: number): void => {
    for (let at = 0; at < ms; at += 1000) t.mock.timers.tick(1000)
  }
  const told: boolean[] = []
  watchAway(window as unknown as BrowserWindow, (away) => told.push(away))
  pass(5 * AWAY_MS)
  assert.deepEqual(told, [], 'A visible window is never away.')

  state.minimized = true
  pass(AWAY_MS / 2)
  state.minimized = false
  window.emit('restore')
  state.visible = false
  pass(AWAY_MS)
  assert.deepEqual(told, [], 'Coming back starts a new minute.')
  pass(AWAY_MS / 2)
  assert.deepEqual(told, [true])

  state.visible = true
  window.emit('show')
  assert.deepEqual(told, [true, false])
  pass(5 * AWAY_MS)
  assert.deepEqual(told, [true, false])
  state.visible = false
  window.emit('closed')
  pass(5 * AWAY_MS)
  assert.deepEqual(told, [true, false], 'A closed window is no longer watched.')
})
