import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isOwnLink } from '../src/main/own-link'

test("the window opens Plyhouse's own pages and nothing else", () => {
  for (const url of [
    'https://plyhouse.admingod.ch',
    'https://plyhouse.admingod.ch/',
    'https://github.com/AdminGodZ/Plyhouse/releases/tag/v1.5.0'
  ])
    assert.equal(isOwnLink(url), true, url)
  for (const url of [
    'https://plyhouse.admingod.ch.example.com/',
    'https://plyhouse.admingod.ch@example.com/',
    'https://github.com/AdminGodZ/Plyhouse.example',
    'https://example.com/?data=anything',
    'http://plyhouse.admingod.ch/',
    'file:///etc/hosts',
    'mailto:somebody'
  ])
    assert.equal(isOwnLink(url), false, url)
})
