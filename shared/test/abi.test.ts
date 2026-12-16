import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { toFunctionSignature } from 'viem'
import { VAULT_ABI, FACTORY_ABI } from '../src/abi.js'

/**
 * The hand-written ABIs are the thing most likely to rot: a contract gets an argument,
 * the UI keeps calling the old shape, and the failure arrives as an unexplained revert.
 * This reads the compiled artifact and checks every fragment still exists.
 */
const artifact = (name: string) =>
  new URL(`../../contracts/out/${name}.sol/${name}.json`, import.meta.url)

function signatures(name: string): Set<string> | null {
  const path = artifact(name)
  if (!existsSync(path)) return null
  const abi = (JSON.parse(readFileSync(path, 'utf8')) as { abi: unknown[] }).abi
  const out = new Set<string>()
  for (const frag of abi as { type: string }[]) {
    if (frag.type === 'function') out.add(toFunctionSignature(frag as never))
  }
  return out
}

for (const [name, ours] of [
  ['CellierVault', VAULT_ABI],
  ['CellierFactory', FACTORY_ABI],
] as const) {
  test(`every ${name} fragment we call exists in the compiled contract`, (t) => {
    const real = signatures(name)
    if (!real) {
      t.skip('no forge artifact here — run `forge build` in contracts/ first')
      return
    }
    for (const frag of ours) {
      if (frag.type !== 'function') continue
      const sig = toFunctionSignature(frag as never)
      assert.ok(real.has(sig), `${name}.${sig} is not in the compiled contract`)
    }
  })
}
