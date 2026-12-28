import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isOwnLink, leadsTo } from '../src/main/own-link'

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

test('the page is found in every folder, and nothing beside it', () => {
  for (const name of ['plain', 'a~b [1] 100%', 'a%20c', 'ä # ? é']) {
    const folder = resolve(name)
    const page = join(folder, 'index.html')
    const url = pathToFileURL(page).href
    // Chromium leaves these signs as they are, Node does not.
    const chromium = url.replaceAll('%7E', '~').replaceAll('%5B', '[').replaceAll('%5D', ']')
    for (const address of [url, chromium, `${url}#about`]) {
      assert.equal(leadsTo(address, page), true, address)
      assert.equal(leadsTo(address, folder), true, address)
    }
    assert.equal(leadsTo(pathToFileURL(join(folder, 'assets', 'a.js')).href, folder), true)
    for (const other of [
      pathToFileURL(join(dirname(folder), 'secret.txt')).href,
      pathToFileURL(`${folder}-2/index.html`).href,
      `${pathToFileURL(folder).href}/../secret.txt`,
      `${pathToFileURL(folder).href}/%2e%2e/secret.txt`,
      `${pathToFileURL(folder).href}/%2F..%2Fsecret.txt`,
      'https://example.com/index.html',
      'nothing'
    ])
      assert.equal(leadsTo(other, folder), false, other)
  }
})

test(
  'the letter of a drive may be small or large',
  { skip: process.platform !== 'win32' && 'Only Windows has drives.' },
  () => {
    assert.equal(leadsTo('file:///C:/Plyhouse/index.html', 'c:\\Plyhouse'), true)
    assert.equal(leadsTo('file:///c:/Plyhouse/index.html', 'C:\\Plyhouse'), true)
  }
)
