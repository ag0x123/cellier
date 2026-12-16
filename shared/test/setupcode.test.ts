import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encodeSetupCode, decodeSetupCode, SetupCodeError } from '../src/setupcode.js'
import type { SetupCode } from '../src/types.js'

const code: SetupCode = {
  v: 1,
  chains: [
    {
      chainId: 10200,
      rpc: 'https://rpc.chiadochain.net',
      vault: '0x1111111111111111111111111111111111111111',
      policyHash: `0x${'ab'.repeat(32)}`,
    },
    {
      chainId: 84532,
      rpc: 'https://sepolia.base.org',
      vault: '0x2222222222222222222222222222222222222222',
      policyHash: `0x${'cd'.repeat(32)}`,
    },
  ],
}

test('a setup code round-trips', () => {
  const decoded = decodeSetupCode(encodeSetupCode(code))
  assert.deepEqual(decoded, code)
})

test('a setup code carries no secret', () => {
  // This string gets pasted into terminals and mailed to servers. If anything in it were
  // a key, that would be the weakest point in the whole design.
  const json = Buffer.from(encodeSetupCode(code), 'base64url').toString('utf8')
  for (const word of ['key', 'private', 'seed', 'mnemonic', 'secret']) {
    assert.ok(!json.toLowerCase().includes(word), `setup code mentions "${word}"`)
  }
})

test('the encoding is the same base64url everything else means by it', () => {
  // Written out by hand because `Buffer` does not exist in a browser, so this pins it
  // against the implementation Node ships.
  const mine = encodeSetupCode(code)
  const node = Buffer.from(JSON.stringify(code), 'utf8').toString('base64url')
  assert.equal(mine, node)
  assert.deepEqual(decodeSetupCode(node), code)
})

test('it survives whitespace from a copy-paste', () => {
  assert.doesNotThrow(() => decodeSetupCode(`  ${encodeSetupCode(code)}\n`))
})

test('rubbish is refused with a sentence, not a stack trace', () => {
  assert.throws(() => decodeSetupCode('not-a-code'), SetupCodeError)
  assert.throws(() => decodeSetupCode(''), SetupCodeError)
})

test('an rpc that is not http is refused', () => {
  // The RPC decides what the server believes about the chain, so `file:` or a bare host
  // is a refusal rather than something to normalise.
  for (const rpc of ['file:///etc/passwd', 'rpc.chiadochain.net', 'ws://localhost:8545']) {
    const bad = { ...code, chains: [{ ...code.chains[0]!, rpc }] }
    assert.throws(() => encodeSetupCode(bad as SetupCode), SetupCodeError)
  }
})

test('a malformed vault or policy hash is refused', () => {
  assert.throws(
    () => encodeSetupCode({ ...code, chains: [{ ...code.chains[0]!, vault: '0x1234' as never }] }),
    SetupCodeError,
  )
  assert.throws(
    () => encodeSetupCode({ ...code, chains: [{ ...code.chains[0]!, policyHash: '0xabc' as never }] }),
    SetupCodeError,
  )
})

test('the same chain twice is refused', () => {
  // Otherwise which of the two entries the server uses is down to iteration order.
  assert.throws(
    () => encodeSetupCode({ ...code, chains: [code.chains[0]!, code.chains[0]!] }),
    SetupCodeError,
  )
})

test('an unknown version is refused rather than guessed at', () => {
  assert.throws(() => decodeSetupCode(Buffer.from('{"v":2,"chains":[]}').toString('base64url')), SetupCodeError)
})
