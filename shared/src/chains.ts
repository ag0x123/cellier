import type { Chain } from 'viem'

/** The two testnets V1 targets, plus the two anvils the end-to-end script runs. */
export const CHIADO = {
  id: 10200,
  name: 'Gnosis Chiado',
  nativeCurrency: { name: 'Chiado xDAI', symbol: 'xDAI', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc.chiadochain.net'] } },
  blockExplorers: { default: { name: 'Blockscout', url: 'https://gnosis-chiado.blockscout.com' } },
  testnet: true,
} as const satisfies Chain

export const BASE_SEPOLIA = {
  id: 84532,
  name: 'Base Sepolia',
  nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://sepolia.base.org'] } },
  blockExplorers: { default: { name: 'Basescan', url: 'https://sepolia.basescan.org' } },
  testnet: true,
} as const satisfies Chain

export const KNOWN_CHAINS: Record<number, Chain> = {
  [CHIADO.id]: CHIADO,
  [BASE_SEPOLIA.id]: BASE_SEPOLIA,
}

/** A chain object for whatever id a setup code names, so a local anvil still works. */
export function chainFor(chainId: number, rpc: string): Chain {
  const known = KNOWN_CHAINS[chainId]
  if (known) return { ...known, rpcUrls: { default: { http: [rpc] } } }
  return {
    id: chainId,
    name: `chain ${chainId}`,
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [rpc] } },
  }
}
