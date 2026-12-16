/**
 * Driven by `dabao-check.sh`. See that file for what this proves.
 *
 * The signing itself goes through `tools/eth_client.py --hid`, the firmware repo's own
 * host client, rather than through this project's TypeScript transport. That is on
 * purpose: if the two ever disagree about the wire format, this check keeps working and
 * `local/test/dabao.test.ts` is the thing that fails.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  createPublicClient,
  createWalletClient,
  http,
  getAddress,
  keccak256,
  toHex,
  hashTypedData,
  recoverTypedDataAddress,
  parseEther,
} from 'viem'
import type { Abi, Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import {
  buildPolicy,
  policyHash,
  policyLeaf,
  buildTree,
  setPolicyRootMessage,
  chainFor,
  VAULT_ABI,
  FACTORY_ABI,
} from '@cellier/shared'
import type { Recipe, ParamValues } from '@cellier/shared'

const ROOT = new URL('..', import.meta.url)
const RPC = process.env.RPC!
const WORK = process.env.WORK!
const PYTHON = process.env.PYTHON!
const CLIENT = process.env.ETH_CLIENT!

const owner = privateKeyToAccount('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80')
const HOT_KEY = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as const
const PAYOUT = '0x90F79bf6EB2c4f870365E785982E1f101E93b906' as const

const chain = chainFor(10200, RPC)
const reader = createPublicClient({ chain, transport: http(RPC) })
const wallet = createWalletClient({ account: owner, chain, transport: http(RPC) })

function python(args: string[]): string {
  return execFileSync(PYTHON, [CLIENT, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
}

function artifact(file: string, name: string): { abi: Abi; bytecode: Hex } {
  const json = JSON.parse(
    readFileSync(fileURLToPath(new URL(`contracts/out/${file}/${name}.json`, ROOT)), 'utf8'),
  ) as { abi: Abi; bytecode: { object: Hex } }
  return { abi: json.abi, bytecode: json.bytecode.object }
}

async function deploy(file: string, name: string, args: unknown[] = []): Promise<`0x${string}`> {
  const { abi, bytecode } = artifact(file, name)
  const hash = await wallet.deployContract({ abi, bytecode, args, account: owner, chain: null } as never)
  const receipt = await reader.waitForTransactionReceipt({ hash })
  if (!receipt.contractAddress) throw new Error(`${name} did not deploy`)
  return getAddress(receipt.contractAddress)
}

async function main(): Promise<void> {
  console.log('\n1. what the device says it is')
  const version = python(['--hid', 'get-version']).trim()
  console.log(`  ${version}`)

  const addressOut = python(['--hid', 'get-address'])
  const match = /address\s+(0x[0-9a-fA-F]{40})/.exec(addressOut)
  if (!match) throw new Error(`could not read an address out of:\n${addressOut}`)
  const dabao = getAddress(match[1]!)
  console.log(`  dabao ${dabao}`)

  console.log('\n2. a vault that answers to it')
  const factory = await deploy('CellierFactory.sol', 'CellierFactory')
  const token = await deploy('Mocks.sol', 'MockERC20')
  const postage = await deploy('Mocks.sol', 'MockPostageStamp')

  const args = [owner.address, dabao, HOT_KEY, 60n, keccak256(toHex('dabao-check'))] as const
  const vault = await reader.readContract({
    address: factory,
    abi: FACTORY_ABI,
    functionName: 'vaultFor',
    args,
  })
  const deployTx = await wallet.writeContract({
    address: factory,
    abi: FACTORY_ABI,
    functionName: 'deploy',
    args,
    account: owner,
    chain: null,
  })
  await reader.waitForTransactionReceipt({ hash: deployTx })
  const fund = await wallet.sendTransaction({ to: vault, value: parseEther('1'), account: owner, chain: null })
  await reader.waitForTransactionReceipt({ hash: fund })
  console.log(`  vault ${vault}`)

  console.log('\n3. the policy the device is asked to sign')
  const recipe = JSON.parse(
    readFileSync(fileURLToPath(new URL('recipes/swarm-gateway.json', ROOT)), 'utf8'),
  ) as Recipe
  const values: ParamValues = {
    hotKey: HOT_KEY,
    payout: PAYOUT,
    postageStamp: postage,
    bzz: { address: token, symbol: 'xBZZ', decimals: 18 },
  }
  const policy = buildPolicy(recipe, 10200, values)
  const hash = policyHash(policy)
  const nonce = await reader.readContract({ address: vault, abi: VAULT_ABI, functionName: 'nonce' })
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600)

  // One chain here, so the tree is one leaf: root == leaf, proof empty.
  const tree = buildTree([policyLeaf({ chainId: 10200, vault, policyHash: hash, nonce })])
  const typed = setPolicyRootMessage({ root: tree.root, deadline })
  const payload = JSON.parse(
    JSON.stringify(typed, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)),
  ) as Record<string, unknown>
  const file = `${WORK}/setpolicy.json`
  writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`)

  console.log(`  policy hash ${hash}`)
  console.log(`  digest      ${hashTypedData(typed)}`)
  console.log(`  written to  ${file}`)

  console.log('\n4. press the button if your firmware asks for one')
  const signOut = python(['--hid', 'sign-typed-data', file, '--expect', dabao])
  const sigMatch = /signature\s+([0-9a-fA-F]{130})/.exec(signOut)
  if (!sigMatch) throw new Error(`no signature in:\n${signOut}`)
  const signature = `0x${sigMatch[1]!}` as const

  const recovered = await recoverTypedDataAddress({ ...typed, signature })
  console.log(`  recovered locally ${recovered}`)
  if (recovered !== dabao) throw new Error('the signature does not recover to the device address')

  console.log('\n5. the chain checks it')
  const tx = await wallet.writeContract({
    address: vault,
    abi: VAULT_ABI,
    functionName: 'setPolicy',
    args: [policy, nonce, deadline, tree.root, tree.proofs[0]!, signature],
    account: owner,
    chain: null,
  })
  const receipt = await reader.waitForTransactionReceipt({ hash: tx })
  const onChain = await reader.readContract({ address: vault, abi: VAULT_ABI, functionName: 'currentPolicyHash' })

  if (receipt.status !== 'success' || onChain !== hash) {
    throw new Error('setPolicy did not take')
  }
  console.log('  ok — the vault accepted a signature made on the device')
  console.log('\nThe device signed, the chain verified. One real Dabao, one real policy.')
}

await main()
