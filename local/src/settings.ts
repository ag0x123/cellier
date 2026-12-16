import { DEMO_CHAINS } from '@cellier/shared'

/**
 * Per-chain settings the operator has to supply because nothing is deployed yet: the RPC
 * to use and where the factory is.
 *
 * Kept in `localStorage` because this page is opened on one machine by one person, and
 * because none of it is a secret — the worst an attacker with write access to it could do
 * is point the UI at their own RPC, which the Dabao signature and the on-chain checks
 * make useless.
 */
export type ChainSettings = { chainId: number; label: string; rpc: string; factory: string }

const KEY = 'cellier.settings.v1'

export const DEFAULTS: ChainSettings[] = DEMO_CHAINS.map((chain) => ({
  chainId: chain.id,
  label: chain.name,
  rpc: chain.rpcUrls.default.http[0]!,
  factory: '',
}))

export function loadSettings(): ChainSettings[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return structuredClone(DEFAULTS)
    const parsed = JSON.parse(raw) as ChainSettings[]
    if (!Array.isArray(parsed) || parsed.length === 0) return structuredClone(DEFAULTS)
    return parsed
  } catch {
    return structuredClone(DEFAULTS)
  }
}

export function saveSettings(s: ChainSettings[]): void {
  localStorage.setItem(KEY, JSON.stringify(s))
}

export function settingsFor(chainId: number): ChainSettings | undefined {
  return loadSettings().find((s) => s.chainId === chainId)
}
