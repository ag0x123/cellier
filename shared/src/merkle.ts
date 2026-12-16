import { encodeAbiParameters, keccak256, encodePacked } from 'viem'

/**
 * The tree that lets one Dabao press authorise every chain.
 *
 * Each chain gets a leaf naming that chain, that vault, the policy hash and that vault's
 * nonce. The Dabao signs the root, once. Every vault then accepts only the leaf that
 * describes itself, so a signature covering three chains still cannot move one chain's
 * rules onto another — the leaf would be a different leaf.
 *
 * Sorted-pair hashing, matching `CellierVault._rootOf`: a proof carries no left/right
 * flags, and a leaf cannot be reinterpreted at another position in the tree.
 */
export type Leaf = {
  chainId: number
  vault: `0x${string}`
  policyHash: `0x${string}`
  nonce: bigint
}

export function policyLeaf(leaf: Leaf): `0x${string}` {
  return keccak256(
    encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'address' }, { type: 'bytes32' }, { type: 'uint256' }],
      [BigInt(leaf.chainId), leaf.vault, leaf.policyHash, leaf.nonce],
    ),
  )
}

export function hashPair(a: `0x${string}`, b: `0x${string}`): `0x${string}` {
  return a.toLowerCase() < b.toLowerCase()
    ? keccak256(encodePacked(['bytes32', 'bytes32'], [a, b]))
    : keccak256(encodePacked(['bytes32', 'bytes32'], [b, a]))
}

export type Tree = {
  root: `0x${string}`
  /** Proof per leaf, in the order the leaves were given. */
  proofs: `0x${string}`[][]
  leaves: `0x${string}`[]
}

/**
 * Build the tree and every proof in it.
 *
 * Odd nodes at a level are carried up unpaired rather than duplicated. Duplicating the
 * last node is the classic way to make two different leaf sets hash to one root, and
 * while the leaves here are domain-separated enough that it would not matter, the carry
 * is no harder to write and has nothing to argue about.
 */
export function buildTree(leaves: `0x${string}`[]): Tree {
  if (leaves.length === 0) throw new Error('a tree needs at least one leaf')

  const proofs: `0x${string}`[][] = leaves.map(() => [])
  // Which leaf indices sit under each node of the current level.
  let level = leaves.slice()
  let groups: number[][] = leaves.map((_, i) => [i])

  while (level.length > 1) {
    const next: `0x${string}`[] = []
    const nextGroups: number[][] = []

    for (let i = 0; i < level.length; i += 2) {
      const left = level[i]!
      const right = level[i + 1]
      if (right === undefined) {
        next.push(left)
        nextGroups.push(groups[i]!)
        continue
      }
      for (const idx of groups[i]!) proofs[idx]!.push(right)
      for (const idx of groups[i + 1]!) proofs[idx]!.push(left)
      next.push(hashPair(left, right))
      nextGroups.push([...groups[i]!, ...groups[i + 1]!])
    }

    level = next
    groups = nextGroups
  }

  return { root: level[0]!, proofs, leaves }
}

/** Recompute a root from a leaf and its proof — the check the vault makes. */
export function rootFrom(leaf: `0x${string}`, proof: `0x${string}`[]): `0x${string}` {
  return proof.reduce<`0x${string}`>((node, sibling) => hashPair(node, sibling), leaf)
}
