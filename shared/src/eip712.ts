import type { TypedDataDomain } from 'viem'

/**
 * The four messages the Dabao signs. Each repeats `chainId` and `vault` in the body even
 * though both are already in the domain: the device has no screen, so a host that
 * displays the message is the only place those two facts can be read, and a message that
 * carries them cannot be re-shown as if it belonged to another chain or another vault.
 */
export const TYPES = {
  SetPolicy: [
    { name: 'chainId', type: 'uint256' },
    { name: 'vault', type: 'address' },
    { name: 'policyHash', type: 'bytes32' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
  SetHotKey: [
    { name: 'chainId', type: 'uint256' },
    { name: 'vault', type: 'address' },
    { name: 'hotKey', type: 'address' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
  Unfreeze: [
    { name: 'chainId', type: 'uint256' },
    { name: 'vault', type: 'address' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
  ConfirmDabao: [
    { name: 'chainId', type: 'uint256' },
    { name: 'vault', type: 'address' },
    { name: 'dabao', type: 'address' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const

export function domain(chainId: number, vault: `0x${string}`): TypedDataDomain {
  return { name: 'Cellier', version: '1', chainId, verifyingContract: vault }
}

/** The full EIP-712 payload for a policy change, ready to hand to a signer. */
export function setPolicyMessage(args: {
  chainId: number
  vault: `0x${string}`
  policyHash: `0x${string}`
  nonce: bigint
  deadline: bigint
}) {
  return {
    domain: domain(args.chainId, args.vault),
    types: { SetPolicy: TYPES.SetPolicy },
    primaryType: 'SetPolicy' as const,
    message: {
      chainId: BigInt(args.chainId),
      vault: args.vault,
      policyHash: args.policyHash,
      nonce: args.nonce,
      deadline: args.deadline,
    },
  }
}

export function setHotKeyMessage(args: {
  chainId: number
  vault: `0x${string}`
  hotKey: `0x${string}`
  nonce: bigint
  deadline: bigint
}) {
  return {
    domain: domain(args.chainId, args.vault),
    types: { SetHotKey: TYPES.SetHotKey },
    primaryType: 'SetHotKey' as const,
    message: {
      chainId: BigInt(args.chainId),
      vault: args.vault,
      hotKey: args.hotKey,
      nonce: args.nonce,
      deadline: args.deadline,
    },
  }
}

export function unfreezeMessage(args: {
  chainId: number
  vault: `0x${string}`
  nonce: bigint
  deadline: bigint
}) {
  return {
    domain: domain(args.chainId, args.vault),
    types: { Unfreeze: TYPES.Unfreeze },
    primaryType: 'Unfreeze' as const,
    message: {
      chainId: BigInt(args.chainId),
      vault: args.vault,
      nonce: args.nonce,
      deadline: args.deadline,
    },
  }
}

export function confirmDabaoMessage(args: {
  chainId: number
  vault: `0x${string}`
  dabao: `0x${string}`
  nonce: bigint
  deadline: bigint
}) {
  return {
    domain: domain(args.chainId, args.vault),
    types: { ConfirmDabao: TYPES.ConfirmDabao },
    primaryType: 'ConfirmDabao' as const,
    message: {
      chainId: BigInt(args.chainId),
      vault: args.vault,
      dabao: args.dabao,
      nonce: args.nonce,
      deadline: args.deadline,
    },
  }
}
