import { formatEther, getAddress, isAddress, keccak256, parseEther, toHex } from 'viem'
import {
  VAULT_ABI,
  FACTORY_ABI,
  buildPolicy,
  policyHash,
  policyLeaf,
  buildTree,
  describe,
  encodeSetupCode,
  setPolicyRootMessage,
  setHotKeyMessage,
  unfreezeMessage,
  confirmDabaoMessage,
  txUrl,
  DEMO_CHAINS,
  ZERO_ADDRESS,
} from '@cellier/shared'
import type { Recipe, Policy, SetupCode } from '@cellier/shared'
import { el, text, clear, field, input, button, copyable, status } from './dom.js'
import { builtInRecipes, importRecipe, RecipeImportError } from './recipes.js'
import { loadSettings, saveSettings, settingsFor } from './settings.js'
import { connectWallet, currentAccount, walletFor, readerFor } from './wallet.js'
import { HardwareDabao, SoftwareDabao, devKeyFromEnv } from './signer.js'
import type { DabaoSigner } from './signer.js'
import { emptyRules, policyFromRules, rulesLabels, RulesError } from './rules.js'
import type { Rules } from './rules.js'

type Tab = 'setup' | 'manage' | 'recipes' | 'chains'
type Step = 'connect' | 'vault' | 'fund' | 'rules' | 'review' | 'sign' | 'send' | 'code'

const STEPS: [Step, string][] = [
  ['connect', 'Connect'],
  ['vault', 'Vault'],
  ['fund', 'Fund'],
  ['rules', 'Rules'],
  ['review', 'Review'],
  ['sign', 'Sign'],
  ['send', 'Send'],
  ['code', 'Server'],
]

type Signed = {
  root: `0x${string}`
  deadline: bigint
  sig: `0x${string}`
  byDev: boolean
  perChain: Record<number, { hash: `0x${string}`; nonce: bigint; proof: `0x${string}`[] }>
}

type State = {
  tab: Tab
  step: Step
  account: `0x${string}` | null
  dabao: DabaoSigner | null
  dabaoAddress: `0x${string}` | null
  chains: number[]
  vaults: Record<number, `0x${string}`>
  funded: Record<number, `0x${string}`>
  salt: string
  replaceDelay: string
  fundAmount: string
  source: 'custom' | string
  rules: Rules
  recipeValues: Record<string, string>
  signed: Signed | null
  txs: Record<number, `0x${string}`>
  log: { line: string; kind: 'ok' | 'err' | 'note' }[]
  manage: { chainId: number; vault: string }
  loaded: HTMLElement | null
}

const state: State = {
  tab: 'setup',
  step: 'connect',
  account: null,
  dabao: null,
  dabaoAddress: null,
  chains: [DEMO_CHAINS[0].id],
  vaults: {},
  funded: {},
  salt: 'cellier-v1',
  replaceDelay: '86400',
  fundAmount: '0.003',
  source: 'custom',
  rules: emptyRules(),
  recipeValues: {},
  signed: null,
  txs: {},
  log: [],
  manage: { chainId: DEMO_CHAINS[0].id, vault: '' },
  loaded: null,
}

const recipes = builtInRecipes()

let root: HTMLElement
let chipsRoot: HTMLElement
let tabsRoot: HTMLElement
/** The Next button and its reason, refreshed as fields change so that typing a valid
 *  value enables the button without rebuilding the field being typed into. */
let nextButton: HTMLButtonElement | null = null
let navHint: HTMLElement | null = null

export function mount(): void {
  root = document.getElementById('view')!
  chipsRoot = document.getElementById('chips')!
  tabsRoot = document.getElementById('tabs')!
  void currentAccount().then((a) => {
    state.account = a
    render()
  })
  render()
}

// --- plumbing -----------------------------------------------------------------------

function note(line: string, kind: 'ok' | 'err' | 'note' = 'note'): void {
  state.log.unshift({ line, kind })
  state.log = state.log.slice(0, 10)
  render()
}

async function guarded(what: string, body: () => Promise<void>): Promise<void> {
  try {
    await body()
  } catch (e) {
    note(`${what}: ${e instanceof Error ? e.message : String(e)}`, 'err')
  }
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`
const chainName = (id: number) =>
  DEMO_CHAINS.find((c) => c.id === id)?.name ?? settingsFor(id)?.label ?? `chain ${id}`

function render(): void {
  if (!root) return
  renderChips()
  renderTabs()
  clear(root)
  if (state.tab === 'setup') renderSetup()
  if (state.tab === 'manage') renderManage()
  if (state.tab === 'recipes') renderRecipes()
  if (state.tab === 'chains') renderChains()
  if (state.log.length > 0) {
    const card = el('div', { class: 'card' }, [text('h3', 'What happened')])
    for (const entry of state.log) card.append(status(entry.line, entry.kind))
    root.append(card)
  }
}

function renderChips(): void {
  clear(chipsRoot)
  chipsRoot.append(
    el('span', { class: `chip ${state.account ? 'on' : ''}` }, [
      state.account ? `wallet ${short(state.account)}` : 'wallet not connected',
    ]),
    el('span', { class: `chip ${state.dabao ? (state.dabao.isDev ? 'dev' : 'on') : ''}` }, [
      state.dabaoAddress
        ? `${state.dabao?.isDev ? 'DEV key' : 'Dabao'} ${short(state.dabaoAddress)}`
        : 'no Dabao',
    ]),
    el('span', { class: 'chip' }, [
      state.chains.length === 1
        ? chainName(state.chains[0]!)
        : `${state.chains.length} chains`,
    ]),
  )
}

function renderTabs(): void {
  clear(tabsRoot)
  for (const [id, label] of [
    ['setup', 'Set up a vault'],
    ['manage', 'Open a vault'],
    ['recipes', 'Recipes'],
    ['chains', 'Chains'],
  ] as [Tab, string][]) {
    const b = el('button', { type: 'button', role: 'tab', 'aria-selected': String(state.tab === id) }, [label])
    b.addEventListener('click', () => {
      state.tab = id
      render()
    })
    tabsRoot.append(b)
  }
}

// --- the wizard ---------------------------------------------------------------------

function renderSetup(): void {
  const at = STEPS.findIndex(([id]) => id === state.step)
  const list = el('ol', { class: 'steps' })
  STEPS.forEach(([id, label], i) => {
    const li = el('li', { 'data-done': i < at ? 'yes' : 'no' }, [
      el('span', { class: 'n' }, [String(i + 1)]),
      label,
    ])
    if (id === state.step) li.setAttribute('aria-current', 'step')
    list.append(li)
  })
  root.append(list)

  const body = el('div', { class: 'step-body' })
  root.append(body)

  const steps: Record<Step, (into: HTMLElement) => void> = {
    connect: stepConnect,
    vault: stepVault,
    fund: stepFund,
    rules: stepRules,
    review: stepReview,
    sign: stepSign,
    send: stepSend,
    code: stepCode,
  }
  steps[state.step](body)

  const nav = el('div', { class: 'step-nav' })
  if (at > 0) {
    nav.append(
      button('Back', () => {
        state.step = STEPS[at - 1]![0]
        render()
      }, 'action secondary'),
    )
  }
  nextButton = null
  navHint = null
  if (at < STEPS.length - 1) {
    const next = button('Next', () => {
      state.step = STEPS[at + 1]![0]
      render()
    })
    nextButton = next
    nav.append(next)
  }
  root.append(nav)
  navHint = text('p', '', 'hint')
  root.append(navHint)
  refreshNav()
}

/** Recompute whether this step is finished, without touching anything else on the page. */
function refreshNav(): void {
  const blocker = cannotAdvance()
  if (nextButton) nextButton.disabled = blocker !== null
  if (navHint) navHint.textContent = blocker ?? ''
}

/** What, if anything, stops this step being finished. */
function cannotAdvance(): string | null {
  switch (state.step) {
    case 'connect':
      if (!state.account) return 'Connect a wallet to continue.'
      if (!state.dabaoAddress) return 'Connect the Dabao — its address goes into the vault itself.'
      if (state.chains.length === 0) return 'Pick at least one chain.'
      return null
    case 'vault':
      return state.chains.every((c) => state.vaults[c])
        ? null
        : 'Deploy, or load, a vault on every chain you picked.'
    case 'fund':
      return null
    case 'rules':
      try {
        for (const chainId of state.chains) policyFor(chainId)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : String(e)
      }
    case 'review':
      return null
    case 'sign':
      return state.signed ? null : 'Sign the rules with the Dabao.'
    case 'send':
      return state.chains.every((c) => state.txs[c]) ? null : 'Send the rules to each vault.'
    default:
      return null
  }
}

// a. connect ---------------------------------------------------------------------------

function stepConnect(into: HTMLElement): void {
  into.append(
    text('h2', 'Connect'),
    text('p', 'Your wallet owns the vault and pays for everything. The Dabao signs the rules and can never send a transaction.', 'hint'),
  )

  into.append(
    button('Connect wallet', async () => {
      await guarded('wallet', async () => {
        state.account = await connectWallet()
        note(`wallet ${state.account}`, 'ok')
      })
    }, state.account ? 'action secondary' : 'action'),
    button('Connect Dabao', async () => {
      await guarded('dabao', async () => {
        const dabao = await HardwareDabao.connect()
        state.dabao = dabao
        state.dabaoAddress = await dabao.address()
        note(`Dabao ${state.dabaoAddress}`, 'ok')
      })
    }, state.dabaoAddress ? 'action secondary' : 'action'),
  )

  const devKey = devKeyFromEnv()
  const devBox = input({ placeholder: '0x… 32-byte dev key', value: devKey ?? '' })
  into.append(
    el('details', {}, [
      el('summary', {}, ['Developer: sign with a key in this page instead']),
      text('p', 'For tests and for driving this tool without a board. A policy signed this way is governed by a key that was in a browser tab, and every summary will say so.', 'hint'),
      devBox,
      button('Use software Dabao (DEV)', async () => {
        await guarded('dev key', async () => {
          const dabao = new SoftwareDabao(devBox.value.trim())
          state.dabao = dabao
          state.dabaoAddress = await dabao.address()
          note(`DEV key ${state.dabaoAddress} — this is not a hardware signature`, 'err')
        })
      }, 'action danger'),
    ]),
  )

  into.append(text('h3', 'Chains'))
  for (const chain of DEMO_CHAINS) {
    const box = input({ type: 'checkbox' })
    box.checked = state.chains.includes(chain.id)
    box.addEventListener('change', () => {
      state.chains = box.checked
        ? DEMO_CHAINS.filter((c) => c.id === chain.id || state.chains.includes(c.id)).map((c) => c.id)
        : state.chains.filter((c) => c !== chain.id)
      state.signed = null
      render()
    })
    const label = el('label', { for: `chain-${chain.id}` }, [box, ` ${chain.name} (${chain.id})`])
    box.id = `chain-${chain.id}`
    label.style.display = 'flex'
    label.style.gap = '8px'
    label.style.alignItems = 'center'
    into.append(label)
  }
  into.append(
    text('p', 'One Dabao press will authorise every chain you pick here — the signature covers a root, and each vault checks its own entry under it.', 'hint'),
  )
}

// b. vault ------------------------------------------------------------------------------

function deployArgs(): readonly [`0x${string}`, `0x${string}`, `0x${string}`, bigint, `0x${string}`] {
  const owner = state.account
  const dabao = state.dabaoAddress
  if (!owner || !dabao) throw new Error('connect the wallet and the Dabao first')
  // The hot key is part of the vault's address, so it is fixed at deployment. An operator
  // who has not run `cellier init` yet gets the zero address and rotates later.
  const hotKey = isAddress(state.rules.hotKey.trim(), { strict: false })
    ? getAddress(state.rules.hotKey.trim())
    : ZERO_ADDRESS
  return [owner, dabao, hotKey, BigInt(state.replaceDelay), keccak256(toHex(state.salt))] as const
}

function stepVault(into: HTMLElement): void {
  into.append(
    text('h2', 'The vault'),
    text('p', 'One address on every chain: the factory derives it from your wallet, the Dabao and the salt, so the server has one address to know.', 'hint'),
  )

  const hotBox = input({ placeholder: '0x… from `cellier init`', value: state.rules.hotKey })
  hotBox.addEventListener('input', () => {
    state.rules.hotKey = hotBox.value
    state.vaults = {}
    refreshNav()
  })
  const saltBox = input({ value: state.salt })
  saltBox.addEventListener('input', () => {
    state.salt = saltBox.value
    state.vaults = {}
  })
  const delayBox = input({ value: state.replaceDelay, inputmode: 'numeric' })
  delayBox.addEventListener('input', () => {
    state.replaceDelay = delayBox.value
    state.vaults = {}
  })

  into.append(
    el('div', { class: 'grid2' }, [
      field('Server hot key', hotBox, 'Run `cellier init` on the server; it prints one address and keeps the key.'),
      field('Salt', saltBox, 'Changes the address. Keep it identical on every chain.'),
      field('Dabao replacement delay (s)', delayBox, 'How long between proposing a replacement device and being able to use it.'),
    ]),
  )

  for (const chainId of state.chains) {
    const card = el('div', { class: 'card' }, [text('h3', chainName(chainId))])
    const settings = settingsFor(chainId)
    if (!settings?.factory) {
      card.append(status(`no factory address for ${chainName(chainId)} — set one in the Chains tab`, 'err'))
      into.append(card)
      continue
    }
    const at = state.vaults[chainId]
    if (at) card.append(text('p', `vault ${at}`, 'ok'))
    card.append(
      button('Show the address', async () => {
        await guarded(`predict ${chainId}`, async () => {
          const predicted = await readerFor(chainId).readContract({
            address: getAddress(settings.factory),
            abi: FACTORY_ABI,
            functionName: 'vaultFor',
            args: deployArgs(),
          })
          note(`${chainName(chainId)}: vault would be ${predicted}`, 'note')
        })
      }, 'action secondary'),
      button(`Deploy on ${chainName(chainId)}`, async () => {
        await guarded(`deploy ${chainId}`, () => deployVault(chainId))
      }),
    )
    into.append(card)
  }
}

async function deployVault(chainId: number): Promise<void> {
  const settings = settingsFor(chainId)
  if (!settings?.factory) throw new Error('no factory configured for this chain')
  const factory = getAddress(settings.factory)
  const args = deployArgs()
  const reader = readerFor(chainId)

  const predicted = await reader.readContract({
    address: factory,
    abi: FACTORY_ABI,
    functionName: 'vaultFor',
    args,
  })

  const existing = await reader.getCode({ address: predicted })
  if (existing && existing !== '0x') {
    state.vaults[chainId] = predicted
    note(`${chainName(chainId)}: vault already at ${predicted}`, 'ok')
    return
  }

  const wallet = await walletFor(chainId)
  const hash = await wallet.writeContract({
    address: factory,
    abi: FACTORY_ABI,
    functionName: 'deploy',
    args,
    chain: null,
    account: args[0],
  })
  await reader.waitForTransactionReceipt({ hash })
  state.vaults[chainId] = predicted
  note(`${chainName(chainId)}: deployed ${predicted}`, 'ok')
}

// c. fund ---------------------------------------------------------------------------------

function stepFund(into: HTMLElement): void {
  into.append(
    text('h2', 'Fund it'),
    text('p', 'Your wallet sends the vault its working balance. You can skip this and do it later; the rules do not depend on it.', 'hint'),
  )

  const amount = input({ value: state.fundAmount, inputmode: 'decimal' })
  amount.addEventListener('input', () => {
    state.fundAmount = amount.value
  })
  into.append(field('Amount per chain', amount, 'In the chain’s own coin.'))

  for (const chainId of state.chains) {
    const vault = state.vaults[chainId]
    const card = el('div', { class: 'card' }, [text('h3', chainName(chainId))])
    if (!vault) {
      card.append(status('no vault on this chain yet', 'err'))
      into.append(card)
      continue
    }
    card.append(el('p', { class: 'mono' }, [vault]))
    const sent = state.funded[chainId]
    if (sent) card.append(txLine(chainId, sent, 'funded'))
    card.append(
      button('Check balance', async () => {
        await guarded(`balance ${chainId}`, async () => {
          const balance = await readerFor(chainId).getBalance({ address: vault })
          note(`${chainName(chainId)}: vault holds ${formatEther(balance)}`, 'note')
        })
      }, 'action secondary'),
      button(`Send ${state.fundAmount}`, async () => {
        await guarded(`fund ${chainId}`, async () => {
          const wallet = await walletFor(chainId)
          const hash = await wallet.sendTransaction({
            to: vault,
            value: parseEther(state.fundAmount),
            chain: null,
            account: state.account ?? (await connectWallet()),
          })
          await readerFor(chainId).waitForTransactionReceipt({ hash })
          state.funded[chainId] = hash
          note(`${chainName(chainId)}: funded`, 'ok')
        })
      }),
    )
    into.append(card)
  }
}

// d. rules ----------------------------------------------------------------------------------

function stepRules(into: HTMLElement): void {
  into.append(text('h2', 'Rules'))

  const picker = el('select', {}) as HTMLSelectElement
  picker.append(el('option', { value: 'custom' }, ['Custom — allowlist and a daily cap']))
  for (const recipe of recipes) {
    picker.append(el('option', { value: recipe.id }, [`${recipe.title} (${recipe.status})`]))
  }
  picker.value = state.source
  picker.addEventListener('change', () => {
    state.source = picker.value
    state.signed = null
    render()
  })
  into.append(field('Start from', picker))

  if (state.source === 'custom') {
    const hot = input({ value: state.rules.hotKey, placeholder: '0x…' })
    hot.addEventListener('input', () => {
      state.rules.hotKey = hot.value
      state.signed = null
      refreshNav()
    })
    const list = el('textarea', { placeholder: '0x…\n0x…' }) as HTMLTextAreaElement
    list.value = state.rules.allowlist.join('\n')
    list.addEventListener('input', () => {
      state.rules.allowlist = list.value.split(/[\s,]+/).filter(Boolean)
      state.signed = null
      refreshNav()
    })
    into.append(
      field('Server hot key', hot, 'The only address allowed to spend.'),
      field('Withdraw allowlist', list, 'One address per line. The server may send here, and these are the only addresses you can withdraw to. Changing the list needs the Dabao.'),
    )

    const grid = el('div', { class: 'grid2' })
    for (const chainId of state.chains) {
      const cap = input({ value: state.rules.capPerDay[chainId] ?? '0.001', inputmode: 'decimal' })
      cap.addEventListener('input', () => {
        state.rules.capPerDay[chainId] = cap.value
        state.signed = null
        refreshNav()
      })
      state.rules.capPerDay[chainId] ??= '0.001'
      const perCall = input({ value: state.rules.maxPerCall[chainId] ?? '', inputmode: 'decimal', placeholder: 'same as the daily cap' })
      perCall.addEventListener('input', () => {
        state.rules.maxPerCall[chainId] = perCall.value
        state.signed = null
        refreshNav()
      })
      grid.append(
        field(`Daily cap — ${chainName(chainId)}`, cap),
        field(`Most per call — ${chainName(chainId)}`, perCall),
      )
    }
    into.append(grid)
  } else {
    const recipe = recipes.find((r) => r.id === state.source)
    if (!recipe) return
    if (recipe.status === 'community') {
      into.append(
        el('div', { class: 'card warn' }, [
          text('h3', 'Community recipe'),
          text('p', 'Nobody has checked this one. Read every line of the summary before you sign it.'),
        ]),
      )
    }
    const grid = el('div', { class: 'grid2' })
    for (const p of recipe.params) {
      const box = input({ value: state.recipeValues[p.key] ?? '', placeholder: '0x…' })
      box.addEventListener('input', () => {
        state.recipeValues[p.key] = box.value
        state.signed = null
        refreshNav()
      })
      grid.append(field(p.label, box, p.description))
    }
    into.append(grid)
    into.append(
      text('p', 'Recipe caps are taken from the file. Edit them in the Review step if the tool offers it, or start from Custom.', 'hint'),
    )
  }
}

function policyFor(chainId: number): Policy {
  if (state.source === 'custom') return policyFromRules(state.rules, chainId)
  const recipe = recipes.find((r) => r.id === state.source)
  if (!recipe) throw new RulesError('pick a recipe')
  const values: Record<string, `0x${string}` | `0x${string}`[]> = {}
  for (const p of recipe.params) {
    const raw = (state.recipeValues[p.key] ?? '').trim()
    if (!raw) continue
    values[p.key] = p.type === 'addressList'
      ? (raw.split(/[\s,]+/).filter(Boolean).map((a) => getAddress(a)) as `0x${string}`[])
      : getAddress(raw)
  }
  return buildPolicy(recipe, chainId, values as never)
}

// e. review ------------------------------------------------------------------------------------

function stepReview(into: HTMLElement): void {
  into.append(
    text('h2', 'What you are about to sign'),
    text('p', 'Written from the rules themselves, not from the form above — so this is what the Dabao will be asked to approve.', 'hint'),
  )

  for (const chainId of state.chains) {
    const card = el('div', { class: 'card' }, [text('h3', chainName(chainId))])
    try {
      const policy = policyFor(chainId)
      card.append(
        el('div', { class: 'summary' }, [
          describe(policy, {
            names: {
              ...rulesLabels(state.rules),
              ...(state.vaults[chainId] ? { [state.vaults[chainId]!.toLowerCase()]: 'the vault' } : {}),
            },
            nativeSymbol: DEMO_CHAINS.find((c) => c.id === chainId)?.nativeCurrency.symbol ?? 'ETH',
          }).join('\n'),
        ]),
        text('p', 'policy hash', 'hint'),
        copyable(policyHash(policy)),
      )
    } catch (e) {
      card.append(status(e instanceof Error ? e.message : String(e), 'err'))
    }
    into.append(card)
  }
}

// f. sign ----------------------------------------------------------------------------------------

function stepSign(into: HTMLElement): void {
  into.append(
    text('h2', 'One signature, every chain'),
    text('p', `The Dabao signs a single root covering ${state.chains.length === 1 ? 'this chain' : `all ${state.chains.length} chains`}. Each vault then accepts only its own entry under that root, so the same signature cannot move one chain's rules onto another.`, 'hint'),
  )

  if (state.signed) {
    into.append(
      text('p', 'signed', 'ok'),
      text('p', 'root', 'hint'),
      copyable(state.signed.root),
    )
    if (state.signed.byDev) {
      into.append(status('Signed by a key in this page, not by the device.', 'err'))
    }
    return
  }

  into.append(
    el('div', { class: 'press' }, [
      el('span', { class: 'dot' }),
      state.dabao?.isDev
        ? 'A key in this page will sign — no press needed, and no device involved.'
        : 'Press the button on the Dabao when it asks.',
    ]),
    text(
      'p',
      'Stock Dabao firmware signs immediately, without any press: whoever can reach the USB port can sign. The press-to-sign build in firmware/out-jumper/ changes that.',
      'hint',
    ),
    button('Sign the rules', async () => {
      await guarded('sign', signEverything)
    }),
  )
}

async function signEverything(): Promise<void> {
  const dabao = state.dabao
  if (!dabao) throw new Error('connect the Dabao first')

  const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600)
  const plans: { chainId: number; hash: `0x${string}`; nonce: bigint }[] = []

  for (const chainId of state.chains) {
    const vault = state.vaults[chainId]
    if (!vault) throw new Error(`no vault on ${chainName(chainId)}`)
    const nonce = await readerFor(chainId).readContract({
      address: vault,
      abi: VAULT_ABI,
      functionName: 'nonce',
    })
    plans.push({ chainId, hash: policyHash(policyFor(chainId)), nonce })
  }

  const tree = buildTree(
    plans.map((plan) =>
      policyLeaf({
        chainId: plan.chainId,
        vault: state.vaults[plan.chainId]!,
        policyHash: plan.hash,
        nonce: plan.nonce,
      }),
    ),
  )

  const sig = await dabao.signTypedData(setPolicyRootMessage({ root: tree.root, deadline }))

  const perChain: Signed['perChain'] = {}
  plans.forEach((plan, i) => {
    perChain[plan.chainId] = { hash: plan.hash, nonce: plan.nonce, proof: tree.proofs[i]! }
  })
  state.signed = { root: tree.root, deadline, sig, byDev: dabao.isDev, perChain }
  note(`signed one root for ${plans.length} chain${plans.length === 1 ? '' : 's'}`, 'ok')
}

// g. send -------------------------------------------------------------------------------------------

function stepSend(into: HTMLElement): void {
  into.append(
    text('h2', 'Send it'),
    text('p', 'Your wallet carries the signed rules to each vault. The Dabao never touches a chain.', 'hint'),
  )

  const signed = state.signed
  if (!signed) {
    into.append(status('nothing signed yet', 'err'))
    return
  }

  for (const chainId of state.chains) {
    const card = el('div', { class: 'card' }, [text('h3', chainName(chainId))])
    const tx = state.txs[chainId]
    if (tx) {
      card.append(txLine(chainId, tx, 'Vault updated'))
    } else {
      card.append(
        button(`Send to ${chainName(chainId)}`, async () => {
          await guarded(`send ${chainId}`, () => sendPolicy(chainId))
        }),
      )
    }
    into.append(card)
  }
}

async function sendPolicy(chainId: number): Promise<void> {
  const signed = state.signed
  const vault = state.vaults[chainId]
  if (!signed || !vault) throw new Error('sign the rules first')
  const entry = signed.perChain[chainId]
  if (!entry) throw new Error('this chain was not part of the signature')

  const policy = policyFor(chainId)
  if (policyHash(policy) !== entry.hash) {
    throw new Error('the rules changed after they were signed — sign them again')
  }

  const wallet = await walletFor(chainId)
  const hash = await wallet.writeContract({
    address: vault,
    abi: VAULT_ABI,
    functionName: 'setPolicy',
    args: [policy, entry.nonce, signed.deadline, signed.root, entry.proof, signed.sig],
    chain: null,
    account: state.account ?? (await connectWallet()),
  })
  await readerFor(chainId).waitForTransactionReceipt({ hash })
  state.txs[chainId] = hash
  note(`${chainName(chainId)}: vault updated`, 'ok')
}

function txLine(chainId: number, hash: `0x${string}`, label: string): HTMLElement {
  const url = txUrl(chainId, hash)
  const li = el('p', { class: 'ok' }, [`${label} — `])
  li.append(url ? el('a', { href: url, target: '_blank', rel: 'noreferrer' }, [short(hash)]) : el('span', { class: 'mono' }, [hash]))
  return li
}

// h. setup code -------------------------------------------------------------------------------------

function stepCode(into: HTMLElement): void {
  into.append(
    text('h2', 'Hand it to the server'),
    text('p', 'Public data only: chain ids, RPCs, vault addresses and the policy hash. The server checks every line of it against the chain before it believes any of it.', 'hint'),
  )

  const chains: SetupCode['chains'] = []
  for (const chainId of state.chains) {
    const vault = state.vaults[chainId]
    const entry = state.signed?.perChain[chainId]
    const settings = settingsFor(chainId)
    if (!vault || !entry || !settings) continue
    chains.push({ chainId, rpc: settings.rpc, vault, policyHash: entry.hash })
  }

  if (chains.length === 0) {
    into.append(status('finish the earlier steps first', 'err'))
    return
  }

  try {
    into.append(copyable(encodeSetupCode({ v: 1, chains })))
  } catch (e) {
    into.append(status(e instanceof Error ? e.message : String(e), 'err'))
    return
  }

  const list = el('ul', { class: 'txlist' })
  for (const chainId of state.chains) {
    const tx = state.txs[chainId]
    if (!tx) continue
    const url = txUrl(chainId, tx)
    list.append(
      el('li', {}, [
        `${chainName(chainId)} — `,
        url ? el('a', { href: url, target: '_blank', rel: 'noreferrer' }, [short(tx)]) : el('span', { class: 'mono' }, [tx]),
      ]),
    )
  }
  if (list.childElementCount > 0) into.append(text('h3', 'Transactions'), list)

  into.append(
    el('div', { class: 'card' }, [
      text('h3', 'On the server'),
      el('pre', { class: 'mono' }, ['./cellier connect <the code above>\n./cellier status']),
    ]),
  )
}

// --- open an existing vault ----------------------------------------------------------------------

function renderManage(): void {
  root.append(text('h2', 'Open a vault'))

  const chainBox = el('select', {}) as HTMLSelectElement
  for (const s of loadSettings()) {
    chainBox.append(el('option', { value: String(s.chainId) }, [`${s.label} (${s.chainId})`]))
  }
  chainBox.value = String(state.manage.chainId)
  chainBox.addEventListener('change', () => {
    state.manage.chainId = Number(chainBox.value)
  })

  const vaultBox = input({ placeholder: '0x…', value: state.manage.vault })
  vaultBox.addEventListener('input', () => {
    state.manage.vault = vaultBox.value
  })

  root.append(
    el('div', { class: 'grid2' }, [field('Chain', chainBox), field('Vault address', vaultBox)]),
    button('Load', async () => {
      await guarded('load', () => loadVault())
    }),
  )
  if (state.loaded) root.append(state.loaded)
}

async function loadVault(): Promise<void> {
  const chainId = state.manage.chainId
  const addr = state.manage.vault.trim()
  if (!isAddress(addr, { strict: false })) throw new Error('that is not an address')
  const vault = getAddress(addr)
  const reader = readerFor(chainId)
  const base = { address: vault, abi: VAULT_ABI } as const

  const [owner, dabao, hotKey, frozen, nonce, epoch, hash, pending, pendingAt, delay] =
    await Promise.all([
      reader.readContract({ ...base, functionName: 'owner' }),
      reader.readContract({ ...base, functionName: 'dabao' }),
      reader.readContract({ ...base, functionName: 'hotKey' }),
      reader.readContract({ ...base, functionName: 'frozen' }),
      reader.readContract({ ...base, functionName: 'nonce' }),
      reader.readContract({ ...base, functionName: 'epoch' }),
      reader.readContract({ ...base, functionName: 'currentPolicyHash' }),
      reader.readContract({ ...base, functionName: 'pendingDabao' }),
      reader.readContract({ ...base, functionName: 'pendingDabaoAt' }),
      reader.readContract({ ...base, functionName: 'replaceDelay' }),
    ])

  const card = el('div', { class: 'card' }, [
    text('h3', `Vault on ${chainName(chainId)}`),
    rows([
      ['owner', owner],
      ['dabao', dabao],
      ['hot key', hotKey],
      ['frozen', frozen ? 'YES' : 'no'],
      ['nonce', String(nonce)],
      ['policy epoch', String(epoch)],
      ['policy hash', hash],
      ['replacement delay', `${delay} s`],
      [
        'pending dabao',
        pending === ZERO_ADDRESS
          ? 'none'
          : `${pending} from ${new Date(Number(pendingAt) * 1000).toISOString()}`,
      ],
    ]),
  ])

  const sendAs = async (
    label: string,
    call: () => Promise<`0x${string}`>,
  ): Promise<void> => {
    const hash2 = await call()
    await reader.waitForTransactionReceipt({ hash: hash2 })
    note(`${label} — ${txUrl(chainId, hash2) ?? hash2}`, 'ok')
  }

  card.append(
    button('Freeze now', async () => {
      await guarded('freeze', async () => {
        const wallet = await walletFor(chainId)
        await sendAs('frozen', async () =>
          wallet.writeContract({
            ...base,
            functionName: 'freeze',
            chain: null,
            account: state.account ?? (await connectWallet()),
          }),
        )
      })
    }, 'action danger'),
    button('Unfreeze (Dabao)', async () => {
      await guarded('unfreeze', async () => {
        const dabaoSigner = requireDabao()
        const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600)
        const sig = await dabaoSigner.signTypedData(unfreezeMessage({ chainId, vault, nonce, deadline }))
        const wallet = await walletFor(chainId)
        await sendAs('unfrozen', async () =>
          wallet.writeContract({
            ...base,
            functionName: 'unfreeze',
            args: [nonce, deadline, sig],
            chain: null,
            account: state.account ?? (await connectWallet()),
          }),
        )
      })
    }),
    button('Change the rules', () => {
      // The wizard is the only place rules are built, so this loads the vault into it
      // rather than growing a second editor.
      state.vaults[chainId] = vault
      state.chains = [chainId]
      state.signed = null
      state.txs = {}
      state.tab = 'setup'
      state.step = 'rules'
      note('loaded into the wizard — edit the rules, then sign and send', 'note')
    }, 'action secondary'),
    button('Rotate the hot key', async () => {
      await guarded('rotate', async () => {
        const next = prompt('Paste the address `cellier rotate` printed:')
        if (!next || !isAddress(next, { strict: false })) throw new Error('that is not an address')
        const dabaoSigner = requireDabao()
        const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600)
        const sig = await dabaoSigner.signTypedData(
          setHotKeyMessage({ chainId, vault, hotKey: getAddress(next), nonce, deadline }),
        )
        const wallet = await walletFor(chainId)
        await sendAs('hot key rotated — now run `cellier rotate --finish`', async () =>
          wallet.writeContract({
            ...base,
            functionName: 'setHotKey',
            args: [getAddress(next), nonce, deadline, sig],
            chain: null,
            account: state.account ?? (await connectWallet()),
          }),
        )
      })
    }, 'action secondary'),
    button('Propose a new Dabao', async () => {
      await guarded('propose', async () => {
        const next = prompt('Address of the replacement device:')
        if (!next || !isAddress(next, { strict: false })) throw new Error('that is not an address')
        const wallet = await walletFor(chainId)
        await sendAs(`proposed — confirmable after ${delay} s`, async () =>
          wallet.writeContract({
            ...base,
            functionName: 'proposeDabao',
            args: [getAddress(next)],
            chain: null,
            account: state.account ?? (await connectWallet()),
          }),
        )
      })
    }, 'action secondary'),
    button('Confirm the new Dabao', async () => {
      await guarded('confirm', async () => {
        const dabaoSigner = requireDabao()
        const next = await dabaoSigner.address()
        if (getAddress(next) !== getAddress(pending)) {
          throw new Error(`the connected device is ${next}, but ${pending} was proposed`)
        }
        const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600)
        const sig = await dabaoSigner.signTypedData(
          confirmDabaoMessage({ chainId, vault, dabao: next, nonce, deadline }),
        )
        const wallet = await walletFor(chainId)
        await sendAs('the new device is now the Dabao', async () =>
          wallet.writeContract({
            ...base,
            functionName: 'confirmDabao',
            args: [nonce, deadline, sig],
            chain: null,
            account: state.account ?? (await connectWallet()),
          }),
        )
      })
    }, 'action secondary'),
  )

  state.loaded = card
  render()
}

function requireDabao(): DabaoSigner {
  const dabao = state.dabao
  if (!dabao) throw new Error('connect the Dabao first')
  return dabao
}

function rows(pairs: [string, string][]): HTMLElement {
  const table = el('table')
  for (const [k, v] of pairs) {
    table.append(el('tr', {}, [el('th', {}, [k]), el('td', { class: 'mono' }, [v])]))
  }
  return table
}

// --- recipes and chains ------------------------------------------------------------------------------

function renderRecipes(): void {
  root.append(text('h2', 'Recipes'))
  for (const recipe of recipes) {
    const card = el('div', { class: 'card' }, [
      el('div', {}, [
        el('span', { class: 'title' }, [recipe.title]),
        el('span', { class: `badge ${recipe.status}` }, [recipe.status]),
      ]),
      text('p', recipe.summary),
    ])
    for (const n of recipe.notes ?? []) card.append(text('p', n, 'note'))
    const table = el('table', {}, [el('tr', {}, [el('th', {}, ['chain']), el('th', {}, ['allows'])])])
    for (const chain of recipe.chains) {
      table.append(
        el('tr', {}, [
          el('td', {}, [`${chain.label} (${chain.chainId})`]),
          el('td', {}, [chain.allow.map((a) => `${a.call} — ${a.why}`).join('\n')]),
        ]),
      )
    }
    card.append(table)
    root.append(card)
  }

  const box = el('textarea', { placeholder: 'paste a recipe JSON here' }) as HTMLTextAreaElement
  root.append(
    el('div', { class: 'card' }, [
      text('h3', 'Import a recipe'),
      text('p', 'It will be marked community whatever it says about itself, because nobody here has checked it.', 'hint'),
      box,
      button('Import', () => {
        try {
          const recipe = importRecipe(box.value)
          const at = recipes.findIndex((r) => r.id === recipe.id)
          if (at >= 0) recipes.splice(at, 1)
          recipes.push(recipe)
          note(`imported ${recipe.title}`, 'ok')
        } catch (e) {
          note(e instanceof RecipeImportError ? e.message : String(e), 'err')
        }
      }),
    ]),
  )
}

function renderChains(): void {
  root.append(
    text('h2', 'Chains'),
    text('p', 'Where to read, and where the factory is. Nothing here is secret.', 'hint'),
  )
  const settings = loadSettings()
  for (const s of settings) {
    const rpc = input({ value: s.rpc })
    const factory = input({ value: s.factory, placeholder: '0x…' })
    rpc.addEventListener('input', () => {
      s.rpc = rpc.value
    })
    factory.addEventListener('input', () => {
      s.factory = factory.value
    })
    root.append(
      el('div', { class: 'card' }, [
        text('h3', `${s.label} (${s.chainId})`),
        field('RPC', rpc),
        field('Factory', factory, 'From `forge script Deploy` — the same address on every chain.'),
      ]),
    )
  }
  root.append(
    button('Save', () => {
      saveSettings(settings)
      note('saved', 'ok')
    }),
  )
}
