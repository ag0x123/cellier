import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describe, headline } from '../src/summary.js'
import { NATIVE_TRANSFER, selectorFor } from '../src/policy.js'
import { ZERO_ADDRESS } from '../src/types.js'
import type { Policy } from '../src/types.js'

const HOT = '0x1111111111111111111111111111111111111111' as const
const USDC = '0x5555555555555555555555555555555555555555' as const
const PAYOUT = '0x9999999999999999999999999999999999999999' as const

const policy: Policy = {
  version: 1n,
  maxNativePerCall: 50_000_000_000_000_000n,
  postageStamp: '0x0000000000000000000000000000000000000000',
  postageToken: '0x0000000000000000000000000000000000000000',
  calls: [
    { target: HOT, selector: '0x00000000' },
    { target: USDC, selector: selectorFor('transfer(address,uint256)') },
  ],
  recipients: [HOT],
  caps: [
    { token: '0x0000000000000000000000000000000000000000', perDay: 200_000_000_000_000_000n },
    { token: USDC, perDay: 100_000_000n },
  ],
  limits: [{ token: USDC, who: HOT, perDay: 25_000_000n }],
}

const labels = {
  names: { [HOT.toLowerCase()]: 'the server', [USDC.toLowerCase()]: 'USDC' },
  assets: { [USDC.toLowerCase()]: { symbol: 'USDC', decimals: 6 } },
  calls: { [selectorFor('transfer(address,uint256)')]: 'transfer' },
  nativeSymbol: 'xDAI',
}

test('the summary states the amounts in the units a person typed', () => {
  const lines = describe(policy, labels).join('\n')
  assert.match(lines, /0\.05 xDAI/)
  assert.match(lines, /0\.2 xDAI/)
  assert.match(lines, /100 USDC/)
  assert.match(lines, /25 USDC/)
})

test('it names addresses the operator gave names to', () => {
  const lines = describe(policy, labels).join('\n')
  assert.match(lines, /send xDAI to the server/)
  assert.match(lines, /call transfer on USDC/)
})

test('an empty policy says plainly that nothing can be spent', () => {
  // The dangerous reading of a blank summary is "no restrictions".
  const empty: Policy = { ...policy, calls: [], caps: [], recipients: [], limits: [] }
  const lines = describe(empty, labels).join('\n')
  assert.match(lines, /no calls at all/)
  assert.match(lines, /nothing may be spent/i)
  assert.match(lines, /cannot withdraw/)
})

test('it always says who can change it and who can stop it', () => {
  const lines = describe(policy, labels).join('\n')
  assert.match(lines, /needs your Dabao/)
  assert.match(lines, /freeze the server on your own/)
  assert.match(lines, /UTC midnight/)
})

test('an unlabelled address is shown in full rather than hidden', () => {
  const lines = describe(policy, { nativeSymbol: 'xDAI' }).join('\n')
  assert.match(lines, new RegExp(HOT, 'i'))
})

test('the swarm hook is only mentioned when it is on', () => {
  assert.ok(!describe(policy, labels).join('\n').includes('postage'))
  const withStamp: Policy = { ...policy, postageStamp: '0x3333333333333333333333333333333333333333' }
  assert.match(describe(withStamp, labels).join('\n'), /only for batches this vault or the server owns/)
})

test('the short summary is three to six lines, and says the numbers', () => {
  const simple: Policy = {
    version: 1n,
    maxNativePerCall: 2n * 10n ** 15n,
    postageStamp: ZERO_ADDRESS,
    postageToken: ZERO_ADDRESS,
    calls: [{ target: PAYOUT, selector: NATIVE_TRANSFER }],
    recipients: [PAYOUT],
    caps: [{ token: ZERO_ADDRESS, perDay: 10n ** 15n }],
    limits: [],
  }
  const out = headline(simple, { names: { [PAYOUT.toLowerCase()]: 'your payout address' }, nativeSymbol: 'ETH' })
  assert.ok(out.length >= 3 && out.length <= 6, `got ${out.length} lines`)
  assert.ok(out.some((l) => l.includes('your payout address')))
  assert.ok(out.some((l) => l.includes('0.002 ETH in one go')))
  assert.ok(out.some((l) => l.includes('0.001 ETH a day')))
  assert.ok(out.some((l) => l.includes('Dabao')))
})

test('the short summary refuses to look harmless when nothing is allowed', () => {
  const empty: Policy = {
    version: 1n,
    maxNativePerCall: 0n,
    postageStamp: ZERO_ADDRESS,
    postageToken: ZERO_ADDRESS,
    calls: [],
    recipients: [],
    caps: [],
    limits: [],
  }
  const out = headline(empty, { nativeSymbol: 'ETH' })
  assert.ok(out.some((l) => l.includes('nothing at all')))
  assert.ok(out.some((l) => l.includes('No address is allowlisted')))
})
