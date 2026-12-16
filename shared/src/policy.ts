import {
  encodeAbiParameters,
  keccak256,
  parseUnits,
  toFunctionSelector,
  getAddress,
  isAddress,
} from 'viem'
import type { Policy, ParamValues, Recipe, RecipeChain, Ref, TokenValue } from './types.js'
import { ZERO_ADDRESS } from './types.js'

/**
 * The ABI type of the `Policy` struct, in the order the Solidity struct declares it.
 *
 * It has to match field for field, because `policyHash` is `keccak256(abi.encode(p))` on
 * both sides and that is the only thing tying what the Dabao signed to what the vault
 * enforces. A reordering here would produce a hash the contract never agrees with — and
 * the contract would simply reject every signature, which is a confusing way to find out.
 */
export const POLICY_ABI = [
  {
    type: 'tuple',
    components: [
      { name: 'version', type: 'uint64' },
      { name: 'maxNativePerCall', type: 'uint256' },
      { name: 'postageStamp', type: 'address' },
      { name: 'postageToken', type: 'address' },
      {
        name: 'calls',
        type: 'tuple[]',
        components: [
          { name: 'target', type: 'address' },
          { name: 'selector', type: 'bytes4' },
        ],
      },
      { name: 'recipients', type: 'address[]' },
      {
        name: 'caps',
        type: 'tuple[]',
        components: [
          { name: 'token', type: 'address' },
          { name: 'perDay', type: 'uint256' },
        ],
      },
      {
        name: 'limits',
        type: 'tuple[]',
        components: [
          { name: 'token', type: 'address' },
          { name: 'who', type: 'address' },
          { name: 'perDay', type: 'uint256' },
        ],
      },
    ],
  },
] as const

export function policyHash(p: Policy): `0x${string}` {
  return keccak256(encodeAbiParameters(POLICY_ABI, [p]))
}

/** A plain native transfer carries no calldata, so it is matched as the zero selector. */
export const NATIVE_TRANSFER = '0x00000000' as const

export function selectorFor(call: string): `0x${string}` {
  if (call === 'native-transfer') return NATIVE_TRANSFER
  return toFunctionSelector(call.startsWith('function ') ? call : `function ${call}`)
}

export class RecipeError extends Error {}

function isTokenValue(v: unknown): v is TokenValue {
  return typeof v === 'object' && v !== null && 'decimals' in v
}

/** Resolve one `Ref` to the addresses it stands for. A list parameter gives several. */
function resolve(ref: Ref, values: ParamValues, what: string): `0x${string}`[] {
  if (typeof ref === 'string') {
    if (ref === 'native') return [ZERO_ADDRESS]
    // Not strict: a recipe may carry a lowercase literal, and the checksum is restored
    // by `getAddress` on the way out.
    if (!isAddress(ref, { strict: false })) {
      throw new RecipeError(`${what}: ${ref} is not an address`)
    }
    return [getAddress(ref)]
  }
  const v = values[ref.param]
  if (v === undefined) throw new RecipeError(`${what}: nothing filled in for "${ref.param}"`)
  if (Array.isArray(v)) {
    if (v.length === 0) throw new RecipeError(`${what}: "${ref.param}" is empty`)
    return v.map((a) => getAddress(a))
  }
  if (isTokenValue(v)) return [getAddress(v.address)]
  return [getAddress(v)]
}

function one(ref: Ref, values: ParamValues, what: string): `0x${string}` {
  const all = resolve(ref, values, what)
  if (all.length !== 1) throw new RecipeError(`${what}: expected one address, got ${all.length}`)
  return all[0]!
}

/** How many decimals a `Ref` denominates its caps in. Native is always 18. */
function decimalsOf(ref: Ref, values: ParamValues): number {
  if (typeof ref === 'string') return 18
  const v = values[ref.param]
  if (isTokenValue(v)) return v.decimals
  return 18
}

/**
 * Turn a recipe plus the addresses the operator supplied into the exact struct the vault
 * will be given.
 *
 * Amounts in a recipe are decimal strings in human units, scaled here by the token's own
 * decimals. `parseUnits` does that without ever going through a float, which is the
 * whole reason the recipes carry strings.
 */
export function buildPolicy(
  recipe: Recipe,
  chainId: number,
  values: ParamValues,
  version = 1n,
): Policy {
  const chain = recipe.chains.find((c) => c.chainId === chainId)
  if (!chain) throw new RecipeError(`recipe ${recipe.id} says nothing about chain ${chainId}`)

  const calls: Policy['calls'] = []
  for (const a of chain.allow) {
    for (const target of resolve(a.to, values, `allow ${a.call}`)) {
      calls.push({ target, selector: selectorFor(a.call) })
    }
  }

  const recipients: `0x${string}`[] = []
  for (const r of chain.recipients ?? []) {
    for (const addr of resolve(r, values, 'recipients')) {
      if (!recipients.includes(addr)) recipients.push(addr)
    }
  }

  const caps: Policy['caps'] = chain.caps.map((c) => ({
    token: one(c.token, values, 'cap'),
    perDay: parseUnits(c.perDay.value, decimalsOf(c.token, values)),
  }))

  const limits: Policy['limits'] = []
  for (const l of chain.limits ?? []) {
    const token = one(l.token, values, 'limit')
    const d = decimalsOf(l.token, values)
    for (const who of resolve(l.who, values, 'limit')) {
      limits.push({ token, who, perDay: parseUnits(l.perDay.value, d) })
    }
  }

  return {
    version,
    maxNativePerCall: parseUnits(chain.maxNativePerCall?.value ?? '0', 18),
    postageStamp: chain.postageStamp ? one(chain.postageStamp, values, 'postageStamp') : ZERO_ADDRESS,
    postageToken: chain.postageToken ? one(chain.postageToken, values, 'postageToken') : ZERO_ADDRESS,
    calls,
    recipients,
    caps,
    limits,
  }
}

/** Every chain a recipe covers. */
export function chainsOf(recipe: Recipe): RecipeChain[] {
  return recipe.chains
}

/**
 * Every parameter a chain's rules need but the operator has not filled in.
 *
 * `buildPolicy` stops at the first one, which is right for a compiler and wrong for a
 * form: the UI uses this so a half-filled recipe shows every gap at once instead of one
 * per attempt.
 */
export function missingParams(
  recipe: Recipe,
  chainId: number,
  values: ParamValues,
): string[] {
  const chain = recipe.chains.find((c) => c.chainId === chainId)
  if (!chain) return []

  const needed = new Set<string>()
  const note = (ref: Ref | undefined) => {
    if (ref && typeof ref === 'object') needed.add(ref.param)
  }

  for (const a of chain.allow) note(a.to)
  for (const r of chain.recipients ?? []) note(r)
  for (const c of chain.caps) note(c.token)
  for (const l of chain.limits ?? []) {
    note(l.token)
    note(l.who)
  }
  note(chain.postageStamp)
  note(chain.postageToken)

  return [...needed].filter((key) => {
    const v = values[key]
    if (v === undefined) return true
    if (Array.isArray(v)) return v.length === 0
    return false
  })
}
