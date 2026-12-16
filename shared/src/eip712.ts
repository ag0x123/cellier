import type { TypedDataDomain } from 'viem'

/**
 * The four messages the Dabao signs.
 *
 * `SetPolicyRoot` is the odd one out, and deliberately so: one press has to authorise
 * every chain, so it is signed under a domain that names no chain and no contract — name
 * and version only, which EIP-712 allows. What pins it down is the leaf, which carries the
 * chain id, the vault, the policy hash and that vault's nonce, and which each vault checks
 * against the signed root itself.
 *
 * The other three stay per-chain, and repeat `chainId` and `vault` in the body even though
 * both are already in their domain: the device has no screen, so a host that displays the
 * message is the only place those facts can be read.
 */
export const TYPES = {
  SetPolicyRoot: [
    { name: 'root', type: 'bytes32' },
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

/** Chain-agnostic, so one signature is valid on every chain. */
export const ROOT_DOMAIN: TypedDataDomain = { name: 'Cellier', version: '1' }

/**
 * The one payload the Dabao is asked to sign for a policy, however many chains it covers.
 */
export function setPolicyRootMessage(args: { root: `0x${string}`; deadline: bigint }) {
  return {
    domain: ROOT_DOMAIN,
    types: { SetPolicyRoot: TYPES.SetPolicyRoot },
    primaryType: 'SetPolicyRoot' as const,
    message: { root: args.root, deadline: args.deadline },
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
