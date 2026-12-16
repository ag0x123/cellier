import { isAddress, getAddress } from 'viem'
import type { SetupCode } from './types.js'

export class SetupCodeError extends Error {}

/**
 * The string the operator pastes into `cellier connect`.
 *
 * It is deliberately only public data — chain ids, RPC URLs, vault addresses and the
 * policy hash. Nothing in it is a secret, so it can be mailed, pasted into a terminal
 * over someone's shoulder, or kept in a note. The server verifies the policy hash on
 * chain anyway, so a tampered code fails closed rather than quietly pointing somewhere
 * else.
 */
export function encodeSetupCode(code: SetupCode): string {
  validate(code)
  const json = JSON.stringify(code)
  return Buffer.from(json, 'utf8').toString('base64url')
}

export function decodeSetupCode(s: string): SetupCode {
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(s.trim(), 'base64url').toString('utf8'))
  } catch {
    throw new SetupCodeError('this is not a setup code')
  }
  const code = parsed as SetupCode
  validate(code)
  return code
}

function validate(code: SetupCode): void {
  if (!code || code.v !== 1) throw new SetupCodeError('unknown setup code version')
  if (!Array.isArray(code.chains) || code.chains.length === 0) {
    throw new SetupCodeError('a setup code with no chains in it is not useful')
  }
  const seen = new Set<number>()
  for (const c of code.chains) {
    if (!Number.isInteger(c.chainId) || c.chainId <= 0) {
      throw new SetupCodeError(`bad chain id: ${String(c.chainId)}`)
    }
    if (seen.has(c.chainId)) throw new SetupCodeError(`chain ${c.chainId} appears twice`)
    seen.add(c.chainId)

    if (!isAddress(c.vault)) throw new SetupCodeError(`bad vault address on chain ${c.chainId}`)
    c.vault = getAddress(c.vault)

    if (!/^0x[0-9a-fA-F]{64}$/.test(c.policyHash)) {
      throw new SetupCodeError(`bad policy hash on chain ${c.chainId}`)
    }
    // An RPC URL is the one field that decides who the server believes about the chain,
    // so a code carrying `file:` or a bare host is refused rather than normalised.
    let url: URL
    try {
      url = new URL(c.rpc)
    } catch {
      throw new SetupCodeError(`bad rpc url on chain ${c.chainId}`)
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new SetupCodeError(`rpc for chain ${c.chainId} must be http(s)`)
    }

    for (const a of c.assets ?? []) {
      if (!isAddress(a.address)) throw new SetupCodeError(`bad token address on chain ${c.chainId}`)
      a.address = getAddress(a.address)
      if (!Number.isInteger(a.decimals) || a.decimals < 0 || a.decimals > 36) {
        throw new SetupCodeError(`bad decimals for ${a.symbol} on chain ${c.chainId}`)
      }
    }
  }
}
