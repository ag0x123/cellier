import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Args, CommandError } from '../src/commands.js'

test('flags parse in both forms', () => {
  const a = new Args(['--chain', '10200', '--to=0x1111111111111111111111111111111111111111', '--dry-run'])
  assert.equal(a.number('chain'), 10200)
  assert.equal(a.requireAddress('to'), '0x1111111111111111111111111111111111111111')
  assert.ok(a.flag('dry-run'))
})

test('positional arguments keep their order', () => {
  const a = new Args(['0xabc', '5', '--chain', '100'])
  assert.deepEqual(a.positional, ['0xabc', '5'])
})

test('a missing or malformed flag is a sentence, not a NaN', () => {
  assert.throws(() => new Args([]).requireNumber('chain'), CommandError)
  assert.throws(() => new Args(['--chain', 'ten']).number('chain'), CommandError)
  assert.throws(() => new Args(['--to', 'nope']).requireAddress('to'), CommandError)
})

test('an address is checksummed on the way in', () => {
  const a = new Args(['--to', '0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'])
  assert.equal(a.requireAddress('to'), '0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa')
})
