import { getAddress, isAddress, parseUnits } from 'viem'
import type { Policy } from '@cellier/shared'
import { selectorFor, ZERO_ADDRESS } from '@cellier/shared'

/**
 * The custom rule set the tool offers when no recipe fits.
 *
 * Deliberately the smallest thing that is still safe: the server may send the chain's own
 * coin to addresses you named, up to a daily ceiling, and nothing else. Everything the
 * vault can express is still there — it is this form that is narrow, not the contract.
 */
export type Rules = {
  /** Where the server may send funds, and the only addresses the owner may withdraw to. */
  allowlist: string[]
  /** The server's key. It may also receive, so it can pay its own gas. */
  hotKey: string
  /** Per chain, in whole units of that chain's coin. */
  capPerDay: Record<number, string>
  /** Per chain, the most the server may move in one call. */
  maxPerCall: Record<number, string>
  /** One daily limit for every chain, rather than one field per chain. */
  same: boolean
}

export class RulesError extends Error {}

export function emptyRules(): Rules {
  return { allowlist: [], hotKey: '', capPerDay: {}, maxPerCall: {}, same: true }
}

function addresses(list: string[], what: string): `0x${string}`[] {
  const out: `0x${string}`[] = []
  for (const raw of list) {
    const value = raw.trim()
    if (!value) continue
    if (!isAddress(value, { strict: false })) throw new RulesError(`${what}: ${value} is not an address`)
    const checksummed = getAddress(value)
    if (!out.includes(checksummed)) out.push(checksummed)
  }
  return out
}

/** Compile the form into the struct the vault takes. */
export function policyFromRules(rules: Rules, chainId: number): Policy {
  const allowlist = addresses(rules.allowlist, 'withdraw allowlist')
  if (allowlist.length === 0) {
    throw new RulesError('add at least one address to the withdraw allowlist')
  }
  if (!isAddress(rules.hotKey.trim(), { strict: false })) {
    throw new RulesError('the hot key must be an address — `cellier init` prints it')
  }
  const hotKey = getAddress(rules.hotKey.trim())

  const cap = rules.capPerDay[chainId]?.trim()
  if (!cap) throw new RulesError(`set a daily cap for chain ${chainId}`)
  const perCall = rules.maxPerCall[chainId]?.trim() || cap

  // Native sends are matched by the zero selector, so each destination the server may pay
  // is one allowlist entry. The hot key is included so it can be topped up for gas.
  const targets = allowlist.includes(hotKey) ? allowlist : [...allowlist, hotKey]

  return {
    version: 1n,
    maxNativePerCall: parseUnits(perCall, 18),
    postageStamp: ZERO_ADDRESS,
    postageToken: ZERO_ADDRESS,
    calls: targets.map((target) => ({ target, selector: selectorFor('native-transfer') })),
    recipients: targets,
    caps: [{ token: ZERO_ADDRESS, perDay: parseUnits(cap, 18) }],
    limits: [],
  }
}

/** Addresses the summary should put a name to. */
export function rulesLabels(rules: Rules): Record<string, string> {
  const names: Record<string, string> = {}
  for (const raw of rules.allowlist) {
    if (isAddress(raw.trim(), { strict: false })) {
      names[raw.trim().toLowerCase()] = 'your allowlisted address'
    }
  }
  if (isAddress(rules.hotKey.trim(), { strict: false })) {
    names[rules.hotKey.trim().toLowerCase()] = 'the server'
  }
  return names
}
