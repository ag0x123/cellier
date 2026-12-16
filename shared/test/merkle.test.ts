import { test } from 'node:test'
import assert from 'node:assert/strict'
import { policyLeaf, buildTree, rootFrom, hashPair } from '../src/merkle.js'

const VAULT = '0x1111111111111111111111111111111111111111' as const
const HASH = `0x${'ab'.repeat(32)}` as const

const leafOn = (chainId: number) => policyLeaf({ chainId, vault: VAULT, policyHash: HASH, nonce: 0n })

test('one leaf is its own root, with nothing to prove', () => {
  // The single-chain case has to be the same code path as the three-chain case, or it is
  // a second thing to get wrong.
  const tree = buildTree([leafOn(11155111)])
  assert.equal(tree.root, tree.leaves[0])
  assert.deepEqual(tree.proofs[0], [])
  assert.equal(rootFrom(tree.leaves[0]!, []), tree.root)
})

test('every proof in a three-chain tree leads back to the root', () => {
  const leaves = [leafOn(11155111), leafOn(84532), leafOn(421614)]
  const tree = buildTree(leaves)
  leaves.forEach((leaf, i) => {
    assert.equal(rootFrom(leaf, tree.proofs[i]!), tree.root, `chain ${i}`)
  })
})

test('a leaf that is not in the tree does not reach the root', () => {
  const tree = buildTree([leafOn(11155111), leafOn(84532)])
  const outsider = leafOn(421614)
  assert.notEqual(rootFrom(outsider, tree.proofs[0]!), tree.root)
})

test('the chain id is what makes the leaves differ', () => {
  // This is the property the whole scheme rests on: a signature covering three chains
  // cannot move one chain's rules onto another, because the leaf names the chain.
  assert.notEqual(leafOn(11155111), leafOn(84532))
  assert.notEqual(leafOn(84532), leafOn(421614))
})

test('the nonce and the vault are in the leaf too', () => {
  const other = policyLeaf({ chainId: 1, vault: VAULT, policyHash: HASH, nonce: 1n })
  const sameButVault = policyLeaf({
    chainId: 1,
    vault: '0x2222222222222222222222222222222222222222',
    policyHash: HASH,
    nonce: 0n,
  })
  const base = policyLeaf({ chainId: 1, vault: VAULT, policyHash: HASH, nonce: 0n })
  assert.notEqual(base, other)
  assert.notEqual(base, sameButVault)
})

test('pairs hash in sorted order, so a proof needs no direction', () => {
  const a = `0x${'11'.repeat(32)}` as const
  const b = `0x${'22'.repeat(32)}` as const
  assert.equal(hashPair(a, b), hashPair(b, a))
})

test('an odd node is carried up, not duplicated', () => {
  // Duplicating the last node is the classic way to make two different leaf sets hash to
  // the same root.
  const leaves = [leafOn(1), leafOn(2), leafOn(3)]
  const tree = buildTree(leaves)
  const expected = hashPair(hashPair(leaves[0]!, leaves[1]!), leaves[2]!)
  assert.equal(tree.root, expected)
})

test('an empty tree is refused rather than given a zero root', () => {
  assert.throws(() => buildTree([]), /at least one leaf/)
})

test('trees of many sizes all verify', () => {
  for (let n = 1; n <= 9; n++) {
    const leaves = Array.from({ length: n }, (_, i) => leafOn(1000 + i))
    const tree = buildTree(leaves)
    leaves.forEach((leaf, i) => {
      assert.equal(rootFrom(leaf, tree.proofs[i]!), tree.root, `n=${n} i=${i}`)
    })
  }
})

test('the fixture matches Solidity, leaf for leaf and root for root', () => {
  // Pinned on both sides: contracts/test/PolicyHash.t.sol asserts these same values. The
  // root is what one Dabao press covers, so a disagreement is a signature no vault takes.
  const h = `0x${'cd'.repeat(32)}` as const
  const leaves = [
    policyLeaf({ chainId: 11155111, vault: '0x00000000000000000000000000000000000000a1', policyHash: h, nonce: 0n }),
    policyLeaf({ chainId: 84532, vault: '0x00000000000000000000000000000000000000a2', policyHash: h, nonce: 0n }),
    policyLeaf({ chainId: 421614, vault: '0x00000000000000000000000000000000000000a3', policyHash: h, nonce: 0n }),
  ]
  assert.deepEqual(leaves, [
    '0x9dabc6dc6131e506223b408439f2214d439b699a478e6bdb8cb28d4b7e5e7676',
    '0xfeb1d053cad44e4259d6ba2d317e7e1e6ae0508366cb64eeaa43337dbea04ab6',
    '0x5f3f091d8328a0a88696721992ebf661978b81e826f295e68f03b61d1938dbe0',
  ])
  assert.equal(
    buildTree(leaves).root,
    '0x551dea49bf8f0ffcf6de36fb25aad01babe6d1c83830711b59c4d230e8505cf9',
  )
})
