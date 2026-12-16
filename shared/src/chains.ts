import type { Chain } from 'viem'

/** The three testnets the demo runs on, plus Chiado for the Swarm recipes. */
export const SEPOLIA = {
  id: 11155111,
  name: 'Sepolia',
  nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://ethereum-sepolia-rpc.publicnode.com'] } },
  blockExplorers: { default: { name: 'Etherscan', url: 'https://sepolia.etherscan.io' } },
  testnet: true,
} as const satisfies Chain

export const ARBITRUM_SEPOLIA = {
  id: 421614,
  name: 'Arbitrum Sepolia',
  nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://sepolia-rollup.arbitrum.io/rpc'] } },
  blockExplorers: { default: { name: 'Arbiscan', url: 'https://sepolia.arbiscan.io' } },
  testnet: true,
} as const satisfies Chain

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
  [SEPOLIA.id]: SEPOLIA,
  [BASE_SEPOLIA.id]: BASE_SEPOLIA,
  [ARBITRUM_SEPOLIA.id]: ARBITRUM_SEPOLIA,
  [CHIADO.id]: CHIADO,
}

/** The chains the setup tool offers, in the order it offers them. */
export const DEMO_CHAINS = [SEPOLIA, BASE_SEPOLIA, ARBITRUM_SEPOLIA] as const

/** A block explorer link for a transaction, or null if we do not know the explorer. */
export function txUrl(chainId: number, hash: `0x${string}`): string | null {
  const base = KNOWN_CHAINS[chainId]?.blockExplorers?.default.url
  return base ? `${base}/tx/${hash}` : null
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
