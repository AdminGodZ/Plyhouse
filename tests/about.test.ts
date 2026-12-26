import { test } from 'node:test'
import assert from 'node:assert/strict'
import { regicideBuild, systemName } from '../src/main/system-name'

test('the system has the name people know', () => {
  assert.equal(systemName('win32', '10.0.26100'), 'Windows 11 (build 26100)')
  assert.equal(systemName('win32', '10.0.19045'), 'Windows 10 (build 19045)')
  assert.equal(systemName('win32', ''), 'Windows')
  assert.equal(systemName('darwin', '15.2', { appleSilicon: true }), 'macOS 15.2 (Apple silicon)')
  assert.equal(systemName('darwin', '13.7'), 'macOS 13.7 (Intel)')
  const osRelease = 'NAME="Ubuntu"\nPRETTY_NAME="Ubuntu 24.04.1 LTS"\nID=ubuntu\n'
  assert.equal(systemName('linux', '6.8.0', { osRelease }), 'Ubuntu 24.04.1 LTS')
  assert.equal(systemName('linux', '6.8.0', { osRelease: 'PRETTY_NAME=Void\n' }), 'Void')
  assert.equal(systemName('linux', '6.8.0'), 'Linux')
})

test('Regicide’s build comes from its build information', () => {
  const source =
    'https://github.com/AdminGodZ/Regicide.git@74ca79c07dfa51e2094c4c8c03786c74761a1334'
  assert.equal(regicideBuild(JSON.stringify({ source }, null, 2)), '74ca79c')
  assert.equal(regicideBuild(''), null)
})
