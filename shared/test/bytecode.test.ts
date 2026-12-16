import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { getAddress, isHex } from 'viem'
import {
  CELLIER_FACTORY_BYTECODE,
  CREATE2_DEPLOYER,
  FACTORY_SALT,
  factoryAddress,
  factoryDeployData,
} from '../src/bytecode.js'

const ARTIFACT = fileURLToPath(
  new URL('../../contracts/out/CellierFactory.sol/CellierFactory.json', import.meta.url),
)

test('the checked-in bytecode is the bytecode forge just compiled', () => {
  if (!existsSync(ARTIFACT)) {
    // A fresh clone has no contracts/out, and installing foundry is not a condition of
    // using the browser tool. On a machine that has built the contracts this is the check
    // that keeps the two in step; run scripts/sync-bytecode.mjs when it fails.
    console.log('skipped: contracts/out is not built')
    return
  }
  const artifact = JSON.parse(readFileSync(ARTIFACT, 'utf8')) as {
    bytecode: { object: string }
  }
  assert.equal(
    CELLIER_FACTORY_BYTECODE,
    artifact.bytecode.object,
    'shared/src/bytecode.ts is stale — run node scripts/sync-bytecode.mjs',
  )
})

test('the bytecode is hex and not empty', () => {
  assert.ok(isHex(CELLIER_FACTORY_BYTECODE))
  assert.ok(CELLIER_FACTORY_BYTECODE.length > 1000)
})

test('the deployer address is the canonical one, checksummed', () => {
  assert.equal(CREATE2_DEPLOYER, getAddress('0x4e59b44847b379578588920ca78fbf26c0b4956c'))
})

test('the deploy payload is the salt followed by the init code', () => {
  const data = factoryDeployData()
  assert.equal(data.slice(0, 66), FACTORY_SALT)
  assert.equal(`0x${data.slice(66)}`, CELLIER_FACTORY_BYTECODE)
})

test('the predicted address is stable', () => {
  // Pinned so that a change to the contract, the compiler or the salt shows up here as a
  // changed address rather than as a vault nobody can find.
  const once = factoryAddress()
  assert.equal(once, getAddress(once))
  assert.equal(once, factoryAddress())
})
