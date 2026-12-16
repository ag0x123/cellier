import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createPublicClient, createWalletClient, http, getAddress } from 'viem'
import type { Abi, Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { chainFor } from '@cellier/shared'
import { startAnvil, writeState, RPC } from './anvil.js'

const ROOT = new URL('../../', import.meta.url)
const owner = privateKeyToAccount('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80')

function artifact(file: string, name: string): { abi: Abi; bytecode: Hex } {
  const json = JSON.parse(
    readFileSync(fileURLToPath(new URL(`contracts/out/${file}/${name}.json`, ROOT)), 'utf8'),
  ) as { abi: Abi; bytecode: { object: Hex } }
  return { abi: json.abi, bytecode: json.bytecode.object }
}

export default async function globalSetup(): Promise<void> {
  execFileSync('forge', ['build'], { cwd: fileURLToPath(new URL('contracts', ROOT)), stdio: 'ignore' })
  const pid = await startAnvil()

  const chain = chainFor(11155111, RPC)
  const reader = createPublicClient({ chain, transport: http(RPC) })
  const wallet = createWalletClient({ account: owner, chain, transport: http(RPC) })

  const deploy = async (file: string, name: string) => {
    const { abi, bytecode } = artifact(file, name)
    const hash = await wallet.deployContract({ abi, bytecode, account: owner, chain: null } as never)
    const receipt = await reader.waitForTransactionReceipt({ hash })
    return getAddress(receipt.contractAddress!)
  }

  writeState({
    pid,
    factory: await deploy('CellierFactory.sol', 'CellierFactory'),
    token: await deploy('Mocks.sol', 'MockERC20'),
    postage: await deploy('Mocks.sol', 'MockPostageStamp'),
  })
}
