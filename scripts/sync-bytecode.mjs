#!/usr/bin/env node
/**
 * Rewrites shared/src/bytecode.ts from the freshly compiled factory.
 *
 * Run it after any change to contracts/src/CellierFactory.sol or to the compiler settings
 * in foundry.toml. shared/test/bytecode.test.ts fails if you forget, but only on a machine
 * that has foundry and has run `forge build` — on a fresh clone it skips, which is exactly
 * why the bytes are checked in.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
const contracts = fileURLToPath(new URL('contracts', root))
const target = fileURLToPath(new URL('shared/src/bytecode.ts', root))
const artifact = fileURLToPath(
  new URL('contracts/out/CellierFactory.sol/CellierFactory.json', root),
)

execFileSync('forge', ['build'], { cwd: contracts, stdio: 'inherit' })
const code = JSON.parse(readFileSync(artifact, 'utf8')).bytecode.object
if (!/^0x[0-9a-f]+$/i.test(code)) throw new Error('the artifact has no bytecode')

const source = readFileSync(target, 'utf8')
const next = source.replace(
  /export const CELLIER_FACTORY_BYTECODE =\n  '0x[0-9a-fA-F]*'/,
  `export const CELLIER_FACTORY_BYTECODE =\n  '${code}'`,
)
if (next === source && !source.includes(code)) {
  throw new Error('could not find the bytecode constant to replace')
}
writeFileSync(target, next)
console.log(next === source ? 'already up to date' : `updated — ${code.length} chars`)
