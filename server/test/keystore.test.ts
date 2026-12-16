import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, statSync, chmodSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const sandbox = () => {
  const dir = mkdtempSync(join(tmpdir(), 'cellier-test-'))
  process.env.CELLIER_HOME = dir
  return dir
}

async function fresh() {
  // Each test gets its own module instance, because the path is read at call time but
  // the module caches nothing we want shared.
  return await import(`../src/keystore.js?${Math.random()}`)
}

test('init writes the key 0600 and returns only the address', async (t) => {
  const dir = sandbox()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const ks = await fresh()

  const address = ks.createKey()
  assert.match(address, /^0x[0-9a-fA-F]{40}$/)

  const mode = statSync(join(dir, 'key')).mode & 0o777
  assert.equal(mode.toString(8), '600')
  assert.equal((statSync(dir).mode & 0o777).toString(8), '700')

  // The key is in the file and nowhere in what was handed back.
  const onDisk = readFileSync(join(dir, 'key'), 'utf8').trim()
  assert.match(onDisk, /^0x[0-9a-f]{64}$/)
  assert.ok(!address.includes(onDisk))
})

test('init refuses to overwrite a key that already exists', async (t) => {
  // Overwriting is how a server loses access to funds it is the only hot key for.
  const dir = sandbox()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const ks = await fresh()
  ks.createKey()
  assert.throws(() => ks.createKey(), /already exists/)
})

test('a key readable by anyone else is refused rather than used', async (t) => {
  const dir = sandbox()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const ks = await fresh()
  ks.createKey()
  chmodSync(join(dir, 'key'), 0o644)
  assert.throws(() => ks.loadAccount(), /must be 0600/)
})

test('a file that is not a key says so', async (t) => {
  const dir = sandbox()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const ks = await fresh()
  writeFileSync(join(dir, 'key'), 'hunter2\n', { mode: 0o600 })
  assert.throws(() => ks.loadAccount(), /does not hold a private key/)
})

test('with no key at all the message says what to run', async (t) => {
  const dir = sandbox()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const ks = await fresh()
  assert.throws(() => ks.loadAccount(), /cellier init/)
})

test('a rotation keeps the old key working until it is finished', async (t) => {
  // The gap between "the vault knows the new key" and "the server uses it" is the one
  // place a rotation can strand a server, so the old key is not touched until told.
  const dir = sandbox()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const ks = await fresh()

  const first = ks.createKey()
  const staged = ks.stageNextKey()
  assert.notEqual(first, staged)
  assert.equal(ks.addressOf(), first)

  const promoted = ks.promoteNextKey()
  assert.equal(promoted, staged)
  assert.equal(ks.addressOf(), staged)
  assert.equal((statSync(join(dir, 'key')).mode & 0o777).toString(8), '600')
})

test('finishing a rotation that was never staged is refused', async (t) => {
  const dir = sandbox()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const ks = await fresh()
  ks.createKey()
  assert.throws(() => ks.promoteNextKey(), /no staged key/)
})
