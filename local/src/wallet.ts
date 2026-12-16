import { createWalletClient, createPublicClient, custom, http, getAddress } from 'viem'
import type { WalletClient, PublicClient, EIP1193Provider } from 'viem'
import { chainFor } from '@cellier/shared'
import { settingsFor } from './settings.js'

export class WalletError extends Error {}

function provider(): EIP1193Provider {
  const injected = (globalThis as { ethereum?: EIP1193Provider }).ethereum
  if (!injected) throw new WalletError('no wallet found — install MetaMask, or unlock it')
  return injected
}

export async function connectWallet(): Promise<`0x${string}`> {
  const accounts = (await provider().request({ method: 'eth_requestAccounts' })) as string[]
  const first = accounts[0]
  if (!first) throw new WalletError('the wallet returned no account')
  return getAddress(first)
}

export async function currentAccount(): Promise<`0x${string}` | null> {
  try {
    const accounts = (await provider().request({ method: 'eth_accounts' })) as string[]
    return accounts[0] ? getAddress(accounts[0]) : null
  } catch {
    return null
  }
}

/**
 * Put the wallet on the right chain before a transaction.
 *
 * Sending the owner's transaction to whichever chain the wallet happened to be on is how
 * a vault ends up deployed once and a policy set on the other chain — with a signature
 * that will not verify there.
 */
export async function ensureChain(chainId: number): Promise<void> {
  const hex = `0x${chainId.toString(16)}`
  try {
    await provider().request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] })
  } catch (e) {
    const code = (e as { code?: number }).code
    if (code !== 4902) throw e
    const settings = settingsFor(chainId)
    if (!settings) throw new WalletError(`no RPC configured for chain ${chainId}`)
    await provider().request({
      method: 'wallet_addEthereumChain',
      params: [
        {
          chainId: hex,
          chainName: settings.label,
          rpcUrls: [settings.rpc],
          nativeCurrency: { name: 'Ether', symbol: chainId === 10200 ? 'xDAI' : 'ETH', decimals: 18 },
        },
      ],
    })
  }
}

export async function walletFor(chainId: number): Promise<WalletClient> {
  await ensureChain(chainId)
  const account = await connectWallet()
  const settings = settingsFor(chainId)
  return createWalletClient({
    account,
    chain: chainFor(chainId, settings?.rpc ?? ''),
    transport: custom(provider()),
  })
}

/** Reads go through the configured RPC, not the wallet: it is faster and it keeps
 *  working when the wallet is on another chain. */
export function readerFor(chainId: number): PublicClient {
  const settings = settingsFor(chainId)
  if (!settings?.rpc) throw new WalletError(`no RPC configured for chain ${chainId}`)
  return createPublicClient({
    chain: chainFor(chainId, settings.rpc),
    transport: http(settings.rpc),
  })
}
