import { CHIADO, BASE_SEPOLIA } from '@cellier/shared'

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

export const DEFAULTS: ChainSettings[] = [
  { chainId: CHIADO.id, label: CHIADO.name, rpc: CHIADO.rpcUrls.default.http[0]!, factory: '' },
  {
    chainId: BASE_SEPOLIA.id,
    label: BASE_SEPOLIA.name,
    rpc: BASE_SEPOLIA.rpcUrls.default.http[0]!,
    factory: '',
  },
  { chainId: 10200, label: 'local anvil (Chiado id)', rpc: 'http://127.0.0.1:8545', factory: '' },
  { chainId: 84532, label: 'local anvil (Base id)', rpc: 'http://127.0.0.1:8546', factory: '' },
]

export function loadSettings(): ChainSettings[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return structuredClone(DEFAULTS).slice(0, 2)
    const parsed = JSON.parse(raw) as ChainSettings[]
    if (!Array.isArray(parsed)) return structuredClone(DEFAULTS).slice(0, 2)
    return parsed
  } catch {
    return structuredClone(DEFAULTS).slice(0, 2)
  }
}

export function saveSettings(s: ChainSettings[]): void {
  localStorage.setItem(KEY, JSON.stringify(s))
}

export function settingsFor(chainId: number): ChainSettings | undefined {
  return loadSettings().find((s) => s.chainId === chainId)
}
