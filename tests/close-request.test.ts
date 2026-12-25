import { test } from 'node:test'
import assert from 'node:assert/strict'
import { prepareToClose } from '../src/renderer/src/lib/close-request'

test('closing waits for the save and does not ask when it succeeds', async () => {
  let asked = false
  await prepareToClose(
    async () => {},
    () => (asked = true)
  )
  assert.equal(asked, false)
})

test('a failed save lets the user close anyway instead of blocking every close', async () => {
  const failure = new Error('disk full')
  let shown: unknown
  await prepareToClose(
    () => Promise.reject(failure),
    (error) => {
      shown = error
      return true
    }
  )
  assert.equal(shown, failure)
  await assert.rejects(
    prepareToClose(
      () => Promise.reject(failure),
      () => false
    ),
    /disk full/
  )
})
