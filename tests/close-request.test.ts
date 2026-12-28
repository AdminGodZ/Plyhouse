import { test } from 'node:test'
import assert from 'node:assert/strict'
import { saveOrDiscard } from '../src/renderer/src/lib/close-request'

test('closing waits for the save and does not ask when it succeeds', async () => {
  let asked = false
  const discarded = await saveOrDiscard(
    async () => {},
    () => (asked = true)
  )
  assert.equal(asked, false)
  assert.equal(discarded, false)
})

test('a failed save lets the user close anyway instead of blocking every close', async () => {
  const failure = new Error('disk full')
  let shown: unknown
  const discarded = await saveOrDiscard(
    () => Promise.reject(failure),
    (error) => {
      shown = error
      return true
    }
  )
  assert.equal(shown, failure)
  assert.equal(discarded, true)
  await assert.rejects(
    saveOrDiscard(
      () => Promise.reject(failure),
      () => false
    ),
    /disk full/
  )
})
