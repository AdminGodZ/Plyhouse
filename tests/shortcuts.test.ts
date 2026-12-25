import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shortcutFor, type ShortcutKey } from '../src/renderer/src/lib/shortcuts'

const press = (key: string, extra: Partial<ShortcutKey> = {}): ShortcutKey => ({
  key,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  defaultPrevented: false,
  target: { tagName: 'BODY' },
  ...extra
})

test('arrow keys and F move through the game in the workspace', () => {
  assert.equal(shortcutFor(press('ArrowLeft'), 'workspace'), 'previous')
  assert.equal(shortcutFor(press('ArrowRight'), 'workspace'), 'next')
  assert.equal(shortcutFor(press('Home'), 'workspace'), 'first')
  assert.equal(shortcutFor(press('End'), 'workspace'), 'last')
  assert.equal(shortcutFor(press('f'), 'workspace'), 'flip')
  assert.equal(shortcutFor(press('ArrowLeft'), 'home'), null)
  assert.equal(shortcutFor(press('o', { metaKey: true }), 'home'), 'import')
  assert.equal(shortcutFor(press('n', { ctrlKey: true }), 'workspace'), 'new')
})

test('keys a focused control already handled do not also navigate the game', () => {
  // A focused Radix slider thumb (a span) steps on ArrowRight and prevents the default;
  // tabs and select triggers do the same for their arrow keys.
  const slider = { tagName: 'SPAN' }
  assert.equal(
    shortcutFor(press('ArrowRight', { target: slider, defaultPrevented: true }), 'workspace'),
    null
  )
  assert.equal(
    shortcutFor(
      press('ArrowDown', { target: { tagName: 'BUTTON' }, defaultPrevented: true }),
      'workspace'
    ),
    null
  )
  assert.equal(
    shortcutFor(press('ArrowLeft', { target: { tagName: 'TEXTAREA' } }), 'workspace'),
    null
  )
  assert.equal(shortcutFor(press('f', { target: { isContentEditable: true } }), 'workspace'), null)
})
