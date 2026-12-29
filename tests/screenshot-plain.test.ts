/** The tests of the screenshot reader once more, as on a computer without WebAssembly. */
import assert from 'node:assert/strict'
import test from 'node:test'

Reflect.deleteProperty(globalThis, 'WebAssembly')

test('without WebAssembly there are no fast loops', async () => {
  const { startSimd } = await import('../src/shared/screenshot/simd')
  assert.equal(startSimd(), undefined)
})

void import('./screenshot.test')
