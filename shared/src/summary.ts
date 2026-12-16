import { formatUnits } from 'viem'
import type { Policy } from './types.js'
import { ZERO_ADDRESS } from './types.js'
import { NATIVE_TRANSFER } from './policy.js'

export type Labels = {
  /** address → what to call it, e.g. "the server", "your payout address". */
  names?: Record<string, string>
  /** address → how to print amounts of it. The zero address is the chain's own coin. */
  assets?: Record<string, { symbol: string; decimals: number }>
  /** selector → function name, for the allowlist lines. */
  calls?: Record<string, string>
  nativeSymbol?: string
}

const lower = (a: string) => a.toLowerCase()

/**
 * The sentences shown before a signature.
 *
 * Built from the `Policy` itself, never from the recipe it came from, so what the
 * operator reads is what the Dabao is about to sign. A summary generated from the form
 * inputs would stay convincing after a bug stopped them matching.
 */
export function describe(policy: Policy, labels: Labels = {}): string[] {
  const native = labels.nativeSymbol ?? 'the chain’s own coin'
  const name = (a: string) => labels.names?.[lower(a)] ?? a
  const asset = (a: string) =>
    lower(a) === lower(ZERO_ADDRESS)
      ? { symbol: native, decimals: 18 }
      : (labels.assets?.[lower(a)] ?? { symbol: `token ${a.slice(0, 10)}…`, decimals: 18 })

  const amount = (token: string, v: bigint) => {
    const { symbol, decimals } = asset(token)
    return `${formatUnits(v, decimals)} ${symbol}`
  }

  const out: string[] = []

  if (policy.calls.length === 0) {
    out.push('The server may make no calls at all. Nothing can be spent under this policy.')
  } else {
    out.push('The server may make exactly these calls, and no others:')
    for (const c of policy.calls) {
      const what =
        c.selector === NATIVE_TRANSFER
          ? `send ${native} to ${name(c.target)}`
          : `call ${labels.calls?.[c.selector] ?? c.selector} on ${name(c.target)}`
      out.push(`  · ${what}`)
    }
  }

  out.push(
    policy.maxNativePerCall === 0n
      ? `It may not move ${native} at all.`
      : `In one call it may move at most ${amount(ZERO_ADDRESS, policy.maxNativePerCall)}.`,
  )

  if (policy.caps.length === 0) {
    out.push('No daily budget is set, which means nothing may be spent: an asset with no cap is refused.')
  } else {
    out.push('Each day it may spend at most:')
    for (const c of policy.caps) out.push(`  · ${amount(c.token, c.perDay)}`)
  }

  for (const l of policy.limits) {
    out.push(`  · and at most ${amount(l.token, l.perDay)} of that to ${name(l.who)}`)
  }

  if (policy.recipients.length === 0) {
    out.push('No recipient is allowlisted, so no token can be sent and you cannot withdraw.')
  } else {
    out.push('Tokens may only be sent to, and you may only withdraw to:')
    for (const r of policy.recipients) out.push(`  · ${name(r)}`)
  }

  if (lower(policy.postageStamp) !== lower(ZERO_ADDRESS)) {
    out.push(
      `Swarm postage: top-ups are allowed on ${name(policy.postageStamp)}, but only for batches this vault or the server owns.`,
    )
  }

  out.push('Changing any of this needs your Dabao. You can freeze the server on your own, at any time.')
  out.push('Daily budgets reset at UTC midnight.')

  return out
}

/**
 * The same policy in three to six lines, for the card shown before signing.
 *
 * `describe` is the long form and stays the reference; this is what someone actually
 * reads. Both are generated from the `Policy`, never from the form that produced it, so
 * neither can drift away from what the Dabao signs. Anything this leaves out is still in
 * `describe` one click away.
 */
export function headline(policy: Policy, labels: Labels = {}): string[] {
  const native = labels.nativeSymbol ?? 'the chain’s own coin'
  const name = (a: string) => labels.names?.[lower(a)] ?? `${a.slice(0, 6)}…${a.slice(-4)}`
  const nativeCap = policy.caps.find((c) => lower(c.token) === lower(ZERO_ADDRESS))
  const out: string[] = []

  const sends = policy.calls.filter((c) => c.selector === NATIVE_TRANSFER)
  const others = policy.calls.filter((c) => c.selector !== NATIVE_TRANSFER)
  if (policy.calls.length === 0) {
    out.push('The server can do nothing at all.')
  } else {
    if (sends.length > 0) {
      out.push(
        sends.length === 1
          ? `The server may send ${native} to ${name(sends[0]!.target)}, and nothing else.`
          : `The server may send ${native} to ${sends.length} named addresses, and nothing else.`,
      )
    }
    for (const c of others) {
      out.push(`It may call ${labels.calls?.[c.selector] ?? c.selector} on ${name(c.target)}.`)
    }
  }

  if (policy.maxNativePerCall > 0n) {
    out.push(`At most ${formatUnits(policy.maxNativePerCall, 18)} ${native} in one go.`)
  }
  if (nativeCap) {
    out.push(
      `At most ${formatUnits(nativeCap.perDay, 18)} ${native} a day, counted from UTC midnight.`,
    )
  } else if (policy.caps.length === 0) {
    out.push(`No daily budget, so no ${native} can move at all.`)
  }

  out.push(
    policy.recipients.length === 0
      ? 'No address is allowlisted, so you could not withdraw either.'
      : 'You can only withdraw to those same addresses.',
  )
  out.push('Changing any of this needs your Dabao. Freezing it needs only you.')

  return out
}
