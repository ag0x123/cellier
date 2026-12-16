/**
 * The end-to-end run.
 *
 * Deliberately uses the shipped pieces rather than reimplementing them: the policy comes
 * out of `@cellier/shared`'s compiler, the signature out of the software Dabao the UI
 * uses, and every server action goes through the real `cellier` binary as a child
 * process. What it proves is that those parts agree with the contracts — which is exactly
 * what no unit test on either side can show.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  createPublicClient,
  createWalletClient,
  http,
  encodeFunctionData,
  parseEther,
  getAddress,
  keccak256,
  toHex,
} from 'viem'
import type { Abi, Hex, PublicClient, WalletClient } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import {
  buildPolicy,
  policyHash,
  describe as describePolicy,
  encodeSetupCode,
  selectorFor,
  setPolicyRootMessage,
  policyLeaf,
  buildTree,
  setHotKeyMessage,
  unfreezeMessage,
  confirmDabaoMessage,
  chainFor,
  VAULT_ABI,
  FACTORY_ABI,
  ERC20_ABI,
} from '@cellier/shared'
import type { Recipe, ParamValues, SetupCode } from '@cellier/shared'

const ROOT = new URL('..', import.meta.url)
const CELLIER = fileURLToPath(new URL('server/cellier', ROOT))

// anvil's own accounts, published in its banner. Nothing of value is ever on them.
const OWNER_PK = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80' as const
const DABAO_PK = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' as const
const NEW_DABAO_PK = '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a' as const
const PAYOUT = '0x90F79bf6EB2c4f870365E785982E1f101E93b906' as const
const STRANGER = '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65' as const

const owner = privateKeyToAccount(OWNER_PK)
const dabao = privateKeyToAccount(DABAO_PK)
const newDabao = privateKeyToAccount(NEW_DABAO_PK)

const REPLACE_DELAY = 60n
const SALT = keccak256(toHex('cellier-e2e'))

type Chain = {
  id: number
  rpc: string
  reader: PublicClient
  wallet: WalletClient
  factory: `0x${string}`
  vault: `0x${string}`
}

let failures = 0
let checks = 0

function ok(what: string, condition: boolean, detail = ''): void {
  checks++
  if (condition) {
    console.log(`  ok   ${what}`)
  } else {
    failures++
    console.log(`  FAIL ${what}${detail ? ` — ${detail}` : ''}`)
  }
}

async function reverts(what: string, body: () => Promise<unknown>, expect?: RegExp): Promise<void> {
  checks++
  try {
    await body()
    failures++
    console.log(`  FAIL ${what} — it went through, and it should not have`)
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    if (expect && !expect.test(message)) {
      failures++
      console.log(`  FAIL ${what} — reverted, but with: ${message.split('\n')[0]}`)
    } else {
      console.log(`  ok   ${what} (refused)`)
    }
  }
}

function artifact(file: string, name: string): { abi: Abi; bytecode: Hex } {
  const json = JSON.parse(
    readFileSync(fileURLToPath(new URL(`contracts/out/${file}/${name}.json`, ROOT)), 'utf8'),
  ) as { abi: Abi; bytecode: { object: Hex } }
  return { abi: json.abi, bytecode: json.bytecode.object }
}

async function deploy(chain: Omit<Chain, 'factory' | 'vault'>, file: string, name: string, args: unknown[] = []) {
  const { abi, bytecode } = artifact(file, name)
  const hash = await chain.wallet.deployContract({
    abi,
    bytecode,
    args,
    account: owner,
    chain: null,
  } as never)
  const receipt = await chain.reader.waitForTransactionReceipt({ hash })
  if (!receipt.contractAddress) throw new Error(`${name} did not deploy`)
  return getAddress(receipt.contractAddress)
}

function connectTo(id: number, rpc: string): Omit<Chain, 'factory' | 'vault'> {
  const viemChain = chainFor(id, rpc)
  return {
    id,
    rpc,
    reader: createPublicClient({ chain: viemChain, transport: http(rpc) }),
    wallet: createWalletClient({ account: owner, chain: viemChain, transport: http(rpc) }),
  }
}

function cellier(args: string[], expectFailure = false): string {
  try {
    return execFileSync(CELLIER, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string }
    const output = `${err.stdout ?? ''}${err.stderr ?? ''}`
    if (expectFailure) return output
    throw new Error(`cellier ${args.join(' ')} failed:\n${output}`)
  }
}

const recipe = (name: string): Recipe =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`recipes/${name}`, ROOT)), 'utf8')) as Recipe

async function main(): Promise<void> {
  const chiadoRpc = process.env.CHIADO_RPC ?? 'http://127.0.0.1:8545'
  const baseRpc = process.env.BASE_RPC ?? 'http://127.0.0.1:8546'

  // A fresh server every run, so `init` is exercised rather than skipped.
  rmSync(process.env.CELLIER_HOME!, { recursive: true, force: true })

  console.log('\n1. the server makes its own key')
  const initOutput = cellier(['init'])
  const hotKey = getAddress(initOutput.trim().split('\n')[0]!.trim())
  ok('`cellier init` printed an address', /^0x[0-9a-fA-F]{40}$/.test(hotKey))
  ok(
    'and did not print the private key',
    !/0x[0-9a-fA-F]{64}/.test(initOutput),
    'a 32-byte hex string appeared in the output',
  )

  console.log('\n2. the same vault address on both chains')
  const chiadoBase = connectTo(10200, chiadoRpc)
  const baseBase = connectTo(84532, baseRpc)

  const chiadoFactory = await deploy(chiadoBase, 'CellierFactory.sol', 'CellierFactory')
  const baseFactory = await deploy(baseBase, 'CellierFactory.sol', 'CellierFactory')
  ok('the factory lands at one address on both chains', chiadoFactory === baseFactory, `${chiadoFactory} vs ${baseFactory}`)

  const deployArgs = [owner.address, dabao.address, hotKey, REPLACE_DELAY, SALT] as const
  const predictions = await Promise.all(
    [chiadoBase, baseBase].map((c, i) =>
      c.reader.readContract({
        address: i === 0 ? chiadoFactory : baseFactory,
        abi: FACTORY_ABI,
        functionName: 'vaultFor',
        args: deployArgs,
      }),
    ),
  )
  ok('and so does the vault', predictions[0] === predictions[1], predictions.join(' vs '))

  for (const [chain, factory] of [
    [chiadoBase, chiadoFactory],
    [baseBase, baseFactory],
  ] as const) {
    const hash = await chain.wallet.writeContract({
      address: factory,
      abi: FACTORY_ABI,
      functionName: 'deploy',
      args: deployArgs,
      account: owner,
      chain: null,
    })
    await chain.reader.waitForTransactionReceipt({ hash })
  }

  const chiado: Chain = { ...chiadoBase, factory: chiadoFactory, vault: predictions[0]! }
  const base: Chain = { ...baseBase, factory: baseFactory, vault: predictions[1]! }

  console.log('\n3. tokens and a postage contract to point the policy at')
  const bzz = await deploy(chiado, 'Mocks.sol', 'MockERC20')
  const postage = await deploy(chiado, 'Mocks.sol', 'MockPostageStamp')
  const usdc = await deploy(base, 'Mocks.sol', 'MockERC20')

  for (const [chain, token] of [
    [chiado, bzz],
    [base, usdc],
  ] as const) {
    const mint = await chain.wallet.writeContract({
      address: token,
      abi: [
        {
          type: 'function',
          name: 'mint',
          stateMutability: 'nonpayable',
          inputs: [
            { name: 'to', type: 'address' },
            { name: 'amount', type: 'uint256' },
          ],
          outputs: [],
        },
      ] as const,
      functionName: 'mint',
      args: [chain.vault, parseEther('1000000')],
      account: owner,
      chain: null,
    })
    await chain.reader.waitForTransactionReceipt({ hash: mint })
  }

  // The vault needs native funds to send, and the hot key needs gas of its own.
  for (const chain of [chiado, base]) {
    for (const [to, value] of [
      [chain.vault, parseEther('10')],
      [hotKey, parseEther('1')],
    ] as const) {
      const hash = await chain.wallet.sendTransaction({ to, value, account: owner, chain: null })
      await chain.reader.waitForTransactionReceipt({ hash })
    }
  }

  console.log('\n4. the policy is compiled, signed and set')
  const values: ParamValues = {
    hotKey,
    payout: PAYOUT,
    postageStamp: postage,
    bzz: { address: bzz, symbol: 'xBZZ', decimals: 18 },
    usdc: { address: usdc, symbol: 'USDC', decimals: 18 },
  }

  const gateway = recipe('swarm-gateway.json')
  const signed: Record<number, { hash: `0x${string}`; nonce: bigint; deadline: bigint }> = {}

  // One tree over both chains, one signature over its root. This is the whole point of the
  // scheme: the operator presses once, and both vaults are authorised.
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600)
  const plans = []
  for (const chain of [chiado, base]) {
    const policy = buildPolicy(gateway, chain.id, values)
    const hash = policyHash(policy)
    const nonce = await chain.reader.readContract({
      address: chain.vault,
      abi: VAULT_ABI,
      functionName: 'nonce',
    })
    plans.push({ chain, policy, hash, nonce })
  }

  const tree = buildTree(
    plans.map((plan) =>
      policyLeaf({
        chainId: plan.chain.id,
        vault: plan.chain.vault,
        policyHash: plan.hash,
        nonce: plan.nonce,
      }),
    ),
  )
  const sig = await dabao.signTypedData(setPolicyRootMessage({ root: tree.root, deadline }))
  ok('one signature covers every chain', typeof sig === 'string' && sig.length === 132)

  for (const [i, plan] of plans.entries()) {
    const tx = await plan.chain.wallet.writeContract({
      address: plan.chain.vault,
      abi: VAULT_ABI,
      functionName: 'setPolicy',
      args: [plan.policy, plan.nonce, deadline, tree.root, tree.proofs[i]!, sig],
      account: owner,
      chain: null,
    })
    await plan.chain.reader.waitForTransactionReceipt({ hash: tx })

    const onChain = await plan.chain.reader.readContract({
      address: plan.chain.vault,
      abi: VAULT_ABI,
      functionName: 'currentPolicyHash',
    })
    ok(`chain ${plan.chain.id}: the hash on chain is the one that was signed`, onChain === plan.hash)
    signed[plan.chain.id] = { hash: plan.hash, nonce: plan.nonce, deadline }
  }

  // And a leaf from that same tree is refused by the wrong vault.
  await reverts(
    'the other chain’s leaf is not accepted here',
    () =>
      plans[0]!.chain.wallet.writeContract({
        address: plans[0]!.chain.vault,
        abi: VAULT_ABI,
        functionName: 'setPolicy',
        args: [plans[1]!.policy, plans[0]!.nonce, deadline, tree.root, tree.proofs[1]!, sig],
        account: owner,
        chain: null,
      }),
    /NotInRoot|revert/i,
  )

  // The summary a person would have read before signing.
  console.log('\n  what the operator was shown for chain 10200:')
  for (const line of describePolicy(buildPolicy(gateway, 10200, values), {
    names: {
      [hotKey.toLowerCase()]: 'the server',
      [PAYOUT.toLowerCase()]: 'the payout address',
      [postage.toLowerCase()]: 'PostageStamp',
      [bzz.toLowerCase()]: 'xBZZ',
    },
    assets: { [bzz.toLowerCase()]: { symbol: 'xBZZ', decimals: 18 } },
    calls: Object.fromEntries(
      gateway.chains
        .flatMap((c) => c.allow)
        .filter((a) => a.call !== 'native-transfer')
        .map((a) => [selectorFor(a.call), a.call]),
    ),
    nativeSymbol: 'xDAI',
  })) {
    console.log(`    ${line}`)
  }

  console.log('\n5. the server adopts the setup')
  const setup: SetupCode = {
    v: 1,
    chains: [
      {
        chainId: 10200,
        rpc: chiadoRpc,
        vault: chiado.vault,
        policyHash: signed[10200]!.hash,
        assets: [{ address: bzz, symbol: 'xBZZ', decimals: 18 }],
      },
      {
        chainId: 84532,
        rpc: baseRpc,
        vault: base.vault,
        policyHash: signed[84532]!.hash,
        assets: [{ address: usdc, symbol: 'USDC', decimals: 18 }],
      },
    ],
  }
  const code = encodeSetupCode(setup)
  const connected = cellier(['connect', code])
  ok('`cellier connect` accepted it', /policy matches/.test(connected), connected)

  const statusOut = cellier(['status'])
  ok('`cellier status` reports a budget', /left today/.test(statusOut), statusOut)
  ok('and knows it is not frozen', /frozen\s+no/.test(statusOut), statusOut)

  console.log('\n6. spending inside the rules, and not outside them')
  // The gateway recipe allows native funds to go to one place: the server, for gas. The
  // vault's balance is what is measured, because the hot key's own balance also moves by
  // whatever the gas cost.
  const before = await chiado.reader.getBalance({ address: chiado.vault })
  cellier(['exec', '--chain', '10200', '--to', hotKey, '--value', parseEther('0.05').toString()])
  const after = await chiado.reader.getBalance({ address: chiado.vault })
  ok('an allowed call goes through', before - after === parseEther('0.05'), `${before - after}`)

  // The cap is 0.2/day at 0.05 a call, so the fifth is one too many.
  for (let i = 0; i < 3; i++) {
    cellier(['exec', '--chain', '10200', '--to', hotKey, '--value', parseEther('0.05').toString()])
  }
  const overCap = cellier(
    ['exec', '--chain', '10200', '--to', hotKey, '--value', parseEther('0.05').toString()],
    true,
  )
  ok('the day’s cap stops the next one', /DailyCapExceeded/i.test(overCap), overCap)

  const tooBig = cellier(
    ['exec', '--chain', '10200', '--to', hotKey, '--value', parseEther('0.5').toString()],
    true,
  )
  ok('a call over the per-call ceiling is refused', /NativeValueTooLarge/i.test(tooBig), tooBig)

  const payoutDirect = cellier(
    ['exec', '--chain', '10200', '--to', PAYOUT, '--value', parseEther('0.01').toString()],
    true,
  )
  ok(
    'even the payout address is refused when the policy did not name it for native funds',
    /CallNotAllowed/i.test(payoutDirect),
    payoutDirect,
  )

  const notAllowed = cellier(['exec', '--chain', '10200', '--to', STRANGER, '--value', '1'], true)
  ok('an address the policy never named is refused', /CallNotAllowed/i.test(notAllowed), notAllowed)

  const badRecipient = cellier(
    [
      'exec',
      '--chain',
      '84532',
      '--to',
      usdc,
      '--data',
      encodeFunctionData({ abi: ERC20_ABI, functionName: 'transfer', args: [STRANGER, 1n] }),
    ],
    true,
  )
  ok('a token transfer to a stranger is refused', /RecipientNotAllowed/i.test(badRecipient), badRecipient)

  const goodRecipient = cellier([
    'exec',
    '--chain',
    '84532',
    '--to',
    usdc,
    '--data',
    encodeFunctionData({ abi: ERC20_ABI, functionName: 'transfer', args: [PAYOUT, parseEther('1')] }),
  ])
  ok('and to the payout address it is not', /^ok /m.test(goodRecipient), goodRecipient)

  console.log('\n7. the owner can stop it on their own')
  const freeze = await chiado.wallet.writeContract({
    address: chiado.vault,
    abi: VAULT_ABI,
    functionName: 'freeze',
    account: owner,
    chain: null,
  })
  await chiado.reader.waitForTransactionReceipt({ hash: freeze })

  const whileFrozen = cellier(['exec', '--chain', '10200', '--to', PAYOUT, '--value', '1'], true)
  ok('nothing moves while frozen', /IsFrozen/i.test(whileFrozen), whileFrozen)
  ok('and status says so', /frozen\s+YES/.test(cellier(['status', '--chain', '10200'])))

  const nonceNow = await chiado.reader.readContract({
    address: chiado.vault,
    abi: VAULT_ABI,
    functionName: 'nonce',
  })
  const unfreezeSig = await dabao.signTypedData(
    unfreezeMessage({ chainId: 10200, vault: chiado.vault, nonce: nonceNow, deadline }),
  )
  const unfreeze = await chiado.wallet.writeContract({
    address: chiado.vault,
    abi: VAULT_ABI,
    functionName: 'unfreeze',
    args: [nonceNow, deadline, unfreezeSig],
    account: owner,
    chain: null,
  })
  await chiado.reader.waitForTransactionReceipt({ hash: unfreeze })
  ok(
    'unfreezing needs the Dabao, and works with it',
    (await chiado.reader.readContract({ address: chiado.vault, abi: VAULT_ABI, functionName: 'frozen' })) === false,
  )

  console.log('\n8. rotating the hot key')
  const staged = getAddress(cellier(['rotate']).trim().split('\n')[0]!.trim())
  ok('`cellier rotate` staged a new address', staged !== hotKey)

  for (const chain of [chiado, base]) {
    const n = await chain.reader.readContract({ address: chain.vault, abi: VAULT_ABI, functionName: 'nonce' })
    const d = BigInt(Math.floor(Date.now() / 1000) + 3600)
    const sig = await dabao.signTypedData(
      setHotKeyMessage({ chainId: chain.id, vault: chain.vault, hotKey: staged, nonce: n, deadline: d }),
    )
    const tx = await chain.wallet.writeContract({
      address: chain.vault,
      abi: VAULT_ABI,
      functionName: 'setHotKey',
      args: [staged, n, d, sig],
      account: owner,
      chain: null,
    })
    await chain.reader.waitForTransactionReceipt({ hash: tx })
    const fund = await chain.wallet.sendTransaction({
      to: staged,
      value: parseEther('1'),
      account: owner,
      chain: null,
    })
    await chain.reader.waitForTransactionReceipt({ hash: fund })
  }

  const beforeFinish = cellier(['exec', '--chain', '84532', '--to', usdc, '--data', encodeFunctionData({ abi: ERC20_ABI, functionName: 'transfer', args: [PAYOUT, 1n] })], true)
  ok('the old key stops working the moment the vault is told', /NotHotKey/i.test(beforeFinish), beforeFinish)

  cellier(['rotate', '--finish'])
  const afterFinish = cellier([
    'exec',
    '--chain',
    '84532',
    '--to',
    usdc,
    '--data',
    encodeFunctionData({ abi: ERC20_ABI, functionName: 'transfer', args: [PAYOUT, parseEther('1')] }),
  ])
  ok('and the new one works once promoted', /^ok /m.test(afterFinish), afterFinish)

  console.log('\n9. replacing a lost Dabao')
  const propose = await chiado.wallet.writeContract({
    address: chiado.vault,
    abi: VAULT_ABI,
    functionName: 'proposeDabao',
    args: [newDabao.address],
    account: owner,
    chain: null,
  })
  await chiado.reader.waitForTransactionReceipt({ hash: propose })

  const nBefore = await chiado.reader.readContract({ address: chiado.vault, abi: VAULT_ABI, functionName: 'nonce' })
  const dBefore = BigInt(Math.floor(Date.now() / 1000) + 7200)
  const earlySig = await newDabao.signTypedData(
    confirmDabaoMessage({ chainId: 10200, vault: chiado.vault, dabao: newDabao.address, nonce: nBefore, deadline: dBefore }),
  )
  await reverts(
    'confirming before the timelock is refused',
    () =>
      chiado.wallet.writeContract({
        address: chiado.vault,
        abi: VAULT_ABI,
        functionName: 'confirmDabao',
        args: [nBefore, dBefore, earlySig],
        account: owner,
        chain: null,
      }),
    /TimelockPending|revert/i,
  )

  await fetch(chiadoRpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'evm_increaseTime', params: [Number(REPLACE_DELAY) + 1] }),
  })
  await fetch(chiadoRpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'evm_mine', params: [] }),
  })

  const confirm = await chiado.wallet.writeContract({
    address: chiado.vault,
    abi: VAULT_ABI,
    functionName: 'confirmDabao',
    args: [nBefore, dBefore, earlySig],
    account: owner,
    chain: null,
  })
  await chiado.reader.waitForTransactionReceipt({ hash: confirm })
  ok(
    'after the timelock the new device takes over',
    getAddress(
      await chiado.reader.readContract({ address: chiado.vault, abi: VAULT_ABI, functionName: 'dabao' }),
    ) === getAddress(newDabao.address),
  )

  const nAfter = await chiado.reader.readContract({ address: chiado.vault, abi: VAULT_ABI, functionName: 'nonce' })
  const dAfter = BigInt(Math.floor(Date.now() / 1000) + 7200)
  const policy = buildPolicy(gateway, 10200, values)
  const staleTree = buildTree([
    policyLeaf({ chainId: 10200, vault: chiado.vault, policyHash: policyHash(policy), nonce: nAfter }),
  ])
  const staleSig = await dabao.signTypedData(
    setPolicyRootMessage({ root: staleTree.root, deadline: dAfter }),
  )
  await reverts(
    'and the old one is revoked',
    () =>
      chiado.wallet.writeContract({
        address: chiado.vault,
        abi: VAULT_ABI,
        functionName: 'setPolicy',
        args: [policy, nAfter, dAfter, staleTree.root, staleTree.proofs[0]!, staleSig],
        account: owner,
        chain: null,
      }),
    /BadSignature|revert/i,
  )

  console.log(`\n${checks - failures}/${checks} checks passed`)
  if (failures > 0) process.exit(1)
}

await main()
