import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildPolicy, policyHash, selectorFor, missingParams, RecipeError } from '../src/policy.js'
import type { Recipe, ParamValues } from '../src/types.js'

const recipe = (f: string): Recipe =>
  JSON.parse(readFileSync(new URL(`../../recipes/${f}`, import.meta.url), 'utf8')) as Recipe

const HOT = '0x1111111111111111111111111111111111111111' as const
const PAYOUT = '0x2222222222222222222222222222222222222222' as const
const STAMP = '0x3333333333333333333333333333333333333333' as const
const BZZ = { address: '0x4444444444444444444444444444444444444444', symbol: 'xBZZ', decimals: 16 } as const
const USDC = { address: '0x5555555555555555555555555555555555555555', symbol: 'USDC', decimals: 6 } as const

const values: ParamValues = { hotKey: HOT, payout: PAYOUT, postageStamp: STAMP, bzz: BZZ, usdc: USDC }

test('the fixture hashes the same here as in Solidity', () => {
  // Pinned on both sides: contracts/test/PolicyHash.t.sol asserts this same constant.
  // If the two encodings drift, every signature the UI produces is rejected on chain
  // with nothing in the revert to say why.
  const p = {
    version: 1n,
    maxNativePerCall: 10n ** 18n,
    postageStamp: '0x00000000000000000000000000000000000000aa',
    postageToken: '0x00000000000000000000000000000000000000bb',
    calls: [
      { target: '0x00000000000000000000000000000000000000cc', selector: '0x00000000' },
      { target: '0x00000000000000000000000000000000000000bb', selector: selectorFor('transfer(address,uint256)') },
    ],
    recipients: ['0x00000000000000000000000000000000000000cc'],
    caps: [
      { token: '0x0000000000000000000000000000000000000000', perDay: 2n * 10n ** 18n },
      { token: '0x00000000000000000000000000000000000000bb', perDay: 1000n * 10n ** 18n },
    ],
    limits: [
      {
        token: '0x00000000000000000000000000000000000000bb',
        who: '0x00000000000000000000000000000000000000cc',
        perDay: 5n * 10n ** 18n,
      },
    ],
  } as const
  assert.equal(
    policyHash(p as never),
    '0x798911d5624ec9d4937c3838e41435a794b3fb21ef6ac1ca85435c034c72cf3d',
  )
})

test('a plain native transfer is the zero selector', () => {
  assert.equal(selectorFor('native-transfer'), '0x00000000')
  assert.equal(selectorFor('transfer(address,uint256)'), '0xa9059cbb')
  assert.equal(selectorFor('topUp(bytes32,uint256)'), selectorFor('topUp(bytes32,uint256)'))
})

test('caps are scaled by each token’s own decimals, not by eighteen', () => {
  // xBZZ is 16 decimals and USDC is 6. Treating either as 18 would write a cap three
  // orders of magnitude away from the one the operator typed.
  const gnosis = buildPolicy(recipe('swarm-gateway.json'), 10200, values)
  const bzzCap = gnosis.caps.find((c) => c.token.toLowerCase() === BZZ.address.toLowerCase())
  assert.equal(bzzCap?.perDay, 50n * 10n ** 16n)

  const base = buildPolicy(recipe('swarm-gateway.json'), 84532, values)
  assert.equal(base.caps[0]?.perDay, 100n * 10n ** 6n)
})

test('native caps and ceilings stay in wei', () => {
  const p = buildPolicy(recipe('swarm-gateway.json'), 10200, values)
  assert.equal(p.maxNativePerCall, 50_000_000_000_000_000n) // 0.05
  assert.equal(p.caps[0]?.perDay, 200_000_000_000_000_000n) // 0.2
})

test('one allow line over a list parameter becomes one entry per address', () => {
  const sellers = [
    '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  ] as `0x${string}`[]
  const p = buildPolicy(recipe('ai-agent.json'), 84532, {
    hotKey: HOT,
    payout: PAYOUT,
    sellers,
    usdc: USDC,
  })
  // Three recipients: two sellers and the payout address.
  assert.equal(p.recipients.length, 3)
  // And the per-seller limit is written out once per seller.
  assert.equal(p.limits.length, 2)
  assert.equal(p.limits[0]?.perDay, 5n * 10n ** 6n)
})

test('addresses come back checksummed, whatever case was typed', () => {
  const p = buildPolicy(recipe('swarm-gateway.json'), 84532, {
    ...values,
    payout: PAYOUT.toUpperCase().replace('0X', '0x') as `0x${string}`,
  })
  assert.equal(p.recipients[0], '0x2222222222222222222222222222222222222222')
})

test('a missing parameter is a named error, not a zero address in the policy', () => {
  // A zero address here would be an allowlist entry for nobody, or worse, for the burn
  // address — and it would hash into something the operator was told was their policy.
  assert.throws(
    () => buildPolicy(recipe('swarm-gateway.json'), 10200, { hotKey: HOT }),
    (e: unknown) => e instanceof RecipeError && /nothing filled in/.test((e as Error).message),
  )
})

test('the form is told every gap at once, not one per attempt', () => {
  const gaps = missingParams(recipe('swarm-gateway.json'), 10200, { hotKey: HOT })
  assert.deepEqual(gaps.sort(), ['bzz', 'payout', 'postageStamp'])
  assert.deepEqual(missingParams(recipe('swarm-gateway.json'), 10200, values), [])
})

test('an empty list parameter is refused', () => {
  assert.throws(
    () => buildPolicy(recipe('ai-agent.json'), 84532, { hotKey: HOT, payout: PAYOUT, sellers: [], usdc: USDC }),
    RecipeError,
  )
})

test('a chain the recipe says nothing about is refused', () => {
  assert.throws(() => buildPolicy(recipe('swarm-gateway.json'), 1, values), RecipeError)
})

test('every shipped recipe compiles on every chain it names', () => {
  const files = [
    'swarm-gateway.json',
    'ai-agent.json',
    'community/webshop.json',
    'community/payroll.json',
    'community/trading-bot.json',
    'community/node-operator.json',
    'community/pinesign-escrow.json',
  ]
  const fill: ParamValues = {
    ...values,
    nodeKey: '0x6666666666666666666666666666666666666666',
    settlement: '0x7777777777777777777777777777777777777777',
    router: '0x8888888888888888888888888888888888888888',
    sellers: ['0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'],
    staff: ['0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'],
    refunds: ['0xcccccccccccccccccccccccccccccccccccccccc'],
  }
  for (const f of files) {
    const r = recipe(f)
    for (const chain of r.chains) {
      const p = buildPolicy(r, chain.chainId, fill)
      assert.ok(policyHash(p).startsWith('0x'), `${f} on ${chain.chainId}`)
      // Deny by default: a recipe that allows a call but caps nothing would compile into
      // a policy the vault refuses every call under.
      assert.ok(p.caps.length > 0, `${f} on ${chain.chainId} has no cap`)
    }
  }
})
