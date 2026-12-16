import { createPublicClient, createWalletClient, http } from 'viem'
import type { PublicClient, WalletClient, PrivateKeyAccount } from 'viem'
import { chainFor } from '@cellier/shared'
import type { SetupCode } from '@cellier/shared'
import { chainEntry } from './state.js'

export function readerFor(code: SetupCode, chainId: number): PublicClient {
  const entry = chainEntry(code, chainId)
  return createPublicClient({ chain: chainFor(chainId, entry.rpc), transport: http(entry.rpc) })
}

export function senderFor(
  code: SetupCode,
  chainId: number,
  account: PrivateKeyAccount,
): WalletClient {
  const entry = chainEntry(code, chainId)
  return createWalletClient({
    account,
    chain: chainFor(chainId, entry.rpc),
    transport: http(entry.rpc),
  })
}
