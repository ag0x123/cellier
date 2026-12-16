import { formatEther, getAddress, isAddress, keccak256, parseEther, toHex } from 'viem'
import {
  VAULT_ABI,
  FACTORY_ABI,
  buildPolicy,
  policyHash,
  policyLeaf,
  buildTree,
  describe,
  headline,
  encodeSetupCode,
  setPolicyRootMessage,
  setHotKeyMessage,
  unfreezeMessage,
  confirmDabaoMessage,
  txUrl,
  DEMO_CHAINS,
  ZERO_ADDRESS,
  CREATE2_DEPLOYER,
  factoryAddress,
  factoryDeployData,
} from '@cellier/shared'
import type { Recipe, Policy, SetupCode } from '@cellier/shared'
import { el, text, clear, field, input, button, checkbox, copyable, status } from './dom.js'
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
  /** The one line under the card's buttons. Steps that touch several chains show their
   *  per-chain detail in the card itself, not here. */
  msg: { line: string; kind: 'ok' | 'err' | 'note' } | null
  manage: { chainId: number; vault: string }
  loaded: HTMLElement | null
}

const state: State = {
  tab: 'setup',
  step: 'connect',
  account: null,
  dabao: null,
  dabaoAddress: null,
  chains: [DEMO_CHAINS[0]!.id],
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
  msg: null,
  manage: { chainId: DEMO_CHAINS[0]!.id, vault: '' },
  loaded: null,
}

const recipes = builtInRecipes()

let root: HTMLElement
let chipsRoot: HTMLElement
let tabsRoot: HTMLElement

/** The card's one primary button, plus whatever is stopping it, refreshed as fields
 *  change so that typing a valid value enables it without rebuilding the field being
 *  typed into. */
let primaryButton: HTMLButtonElement | null = null
let primaryHint: HTMLElement | null = null
let blocker: (() => string | null) | null = null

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
  state.msg = { line, kind }
  render()
}

async function guarded(what: string, body: () => Promise<void>): Promise<void> {
  try {
    await body()
  } catch (e) {
    note(`${what}: ${e instanceof Error ? e.message : String(e)}`, 'err')
  }
}

/** `note` is the neutral kind and wears no colour class: `.note` is the teal callout box,
 *  which is a different thing and must not be picked up by a status line. */
const msgClass = (kind: 'ok' | 'err' | 'note') => (kind === 'note' ? 'msg' : `msg ${kind}`)

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`
const chainName = (id: number) =>
  DEMO_CHAINS.find((c) => c.id === id)?.name ?? settingsFor(id)?.label ?? `chain ${id}`
const symbolFor = (id: number) =>
  DEMO_CHAINS.find((c) => c.id === id)?.nativeCurrency.symbol ?? 'ETH'

function render(): void {
  if (!root) return
  renderChips()
  renderTabs()
  clear(root)
  primaryButton = null
  primaryHint = null
  blocker = null
  if (state.tab === 'setup') renderSetup()
  if (state.tab === 'manage') renderManage()
  if (state.tab === 'recipes') renderRecipes()
  if (state.tab === 'chains') renderChains()
  if (state.tab !== 'setup' && state.msg) {
    root.append(text('p', state.msg.line, msgClass(state.msg.kind)))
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
      state.chains.length === 1 ? chainName(state.chains[0]!) : `${state.chains.length} chains`,
    ]),
  )
}

function renderTabs(): void {
  clear(tabsRoot)
  for (const [id, label] of [
    ['setup', 'Set up'],
    ['manage', 'Open a vault'],
    ['recipes', 'Recipes'],
    ['chains', 'Chains'],
  ] as [Tab, string][]) {
    const b = el('button', { type: 'button', role: 'tab', 'aria-selected': String(state.tab === id) }, [
      label,
    ])
    b.addEventListener('click', () => {
      state.tab = id
      state.msg = null
      render()
    })
    tabsRoot.append(b)
  }
}

// --- the wizard ---------------------------------------------------------------------

/** What a step's one primary button says and does. */
type Plan = {
  label: string
  run: () => void | Promise<void>
  /** Why it cannot be pressed yet, recomputed on every keystroke. */
  blocker?: () => string | null
  /** An optional way past this step without doing it. */
  skip?: { label: string; run: () => void }
}

function renderSetup(): void {
  const at = STEPS.findIndex(([id]) => id === state.step)

  const rail = el('ol', { class: 'steps' })
  STEPS.forEach(([id, label], i) => {
    const li = el('li', { 'data-done': i < at ? 'yes' : 'no' }, [label])
    if (id === state.step) li.setAttribute('aria-current', 'step')
    rail.append(li)
  })
  root.append(rail)

  const card = el('div', { class: 'card' })
  card.append(el('div', { class: 'n' }, [`Step ${at + 1} of ${STEPS.length} — ${STEPS[at]![1]}`]))
  root.append(card)

  const steps: Record<Step, (into: HTMLElement) => Plan> = {
    connect: stepConnect,
    vault: stepVault,
    fund: stepFund,
    rules: stepRules,
    review: stepReview,
    sign: stepSign,
    send: stepSend,
    code: stepCode,
  }
  const plan = steps[state.step](card)
  blocker = plan.blocker ?? null

  const row = el('div', { class: 'row' })
  if (at > 0) {
    const back = el('button', { class: 'link', type: 'button' }, ['Back'])
    back.addEventListener('click', () => {
      state.step = STEPS[at - 1]![0]
      state.msg = null
      render()
    })
    row.append(el('span', { class: 'spacer' }, [back]))
  }
  if (plan.skip) {
    const skip = el('button', { class: 'link', type: 'button' }, [plan.skip.label])
    skip.addEventListener('click', plan.skip.run)
    row.append(skip)
  }
  primaryButton = button(plan.label, plan.run, 'btn primary')
  row.append(primaryButton)
  card.append(row)

  primaryHint = text('p', '', 'msg')
  card.append(primaryHint)
  refreshNav()
}

/** Recompute whether this step is finished, without touching anything else on the page. */
function refreshNav(): void {
  const why = blocker ? blocker() : null
  if (primaryButton) primaryButton.disabled = why !== null
  if (primaryHint) {
    primaryHint.textContent = why ?? state.msg?.line ?? ''
    primaryHint.className = msgClass(why ? 'note' : (state.msg?.kind ?? 'note'))
  }
}

function advance(): void {
  const at = STEPS.findIndex(([id]) => id === state.step)
  state.step = STEPS[Math.min(at + 1, STEPS.length - 1)]![0]
  state.msg = null
  render()
}

/** A per-chain line: what it is, and where it got to. */
function lines(rows: [string, (Node | string)[]][]): HTMLElement {
  const list = el('ul', { class: 'lines' })
  for (const [who, what] of rows) {
    list.append(el('li', {}, [el('span', { class: 'who' }, [who]), el('span', { class: 'what' }, what)]))
  }
  return list
}

function txLink(chainId: number, hash: `0x${string}`): Node {
  const url = txUrl(chainId, hash)
  return url
    ? el('a', { href: url, target: '_blank', rel: 'noreferrer' }, [short(hash)])
    : el('span', { class: 'mono' }, [short(hash)])
}

// a. connect ---------------------------------------------------------------------------

function stepConnect(into: HTMLElement): Plan {
  into.append(
    text('h2', 'Connect'),
    text(
      'p',
      'Your wallet owns the vault and pays the gas. The Dabao signs the rules and can never send a transaction.',
      'lede',
    ),
  )

  const picker = el('div', { class: 'picker' })
  picker.append(
    button('Connect wallet', async () => {
      await guarded('wallet', async () => {
        state.account = await connectWallet()
        note(`wallet ${state.account}`, 'ok')
      })
    }),
    button('Connect Dabao', async () => {
      await guarded('dabao', async () => {
        const dabao = await HardwareDabao.connect()
        state.dabao = dabao
        state.dabaoAddress = await dabao.address()
        note(`Dabao ${state.dabaoAddress}`, 'ok')
      })
    }),
  )
  into.append(picker)

  into.append(text('label', 'Chains'))
  const chainsRoot = el('div', { class: 'picker' })
  into.append(chainsRoot)

  /** Redraws only the chips. Rebuilding the whole card from a chip's own click handler
   *  replaces the element that is mid-click. */
  const drawChains = (): void => {
    clear(chainsRoot)
    for (const chain of DEMO_CHAINS) {
      const on = state.chains.includes(chain.id)
      const chip = el(
        'button',
        { class: 'chipbtn', type: 'button', 'aria-pressed': String(on) },
        [chain.name],
      )
      chip.addEventListener('click', () => {
        state.chains = on
          ? state.chains.filter((c) => c !== chain.id)
          : DEMO_CHAINS.filter((c) => c.id === chain.id || state.chains.includes(c.id)).map((c) => c.id)
        state.signed = null
        drawChains()
        refreshNav()
      })
      chainsRoot.append(chip)
    }
  }
  drawChains()

  into.append(
    el('div', { class: 'note' }, [
      'One press on the Dabao authorises every chain you pick here. The signature covers a root, and each vault checks only its own entry under it.',
    ]),
  )

  const devKey = devKeyFromEnv()
  const devBox = input({ placeholder: '0x… 32-byte dev key', value: devKey ?? '' })
  into.append(
    el('details', {}, [
      el('summary', {}, ['No device? Sign with a key in this page instead']),
      text(
        'p',
        'For tests and for driving this tool without a board. A policy signed this way is governed by a key that was in a browser tab, and every summary will say so.',
        'hint',
      ),
      devBox,
      el('div', { class: 'picker' }, [
        button('Use software Dabao (DEV)', async () => {
          await guarded('dev key', async () => {
            const dabao = new SoftwareDabao(devBox.value.trim())
            state.dabao = dabao
            state.dabaoAddress = await dabao.address()
            note(`DEV key ${state.dabaoAddress} — this is not a hardware signature`, 'err')
          })
        }),
      ]),
    ]),
  )

  return {
    label: 'Continue',
    run: advance,
    blocker: () => {
      if (!state.account) return 'Connect a wallet to continue.'
      if (!state.dabaoAddress) return 'Connect the Dabao — its address goes into the vault itself.'
      if (state.chains.length === 0) return 'Pick at least one chain.'
      return null
    },
  }
}

// b. the vault ---------------------------------------------------------------------------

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

/** Chains the operator picked that still have no factory to deploy from. */
function chainsWithoutFactory(): number[] {
  return state.chains.filter((id) => {
    const at = settingsFor(id)?.factory?.trim()
    return !at || !isAddress(at, { strict: false })
  })
}

function stepVault(into: HTMLElement): Plan {
  into.append(
    text('h2', 'Your vault'),
    text(
      'p',
      'Your wallet owns this vault. It lands on the same address on every chain you picked, so the server has one address to know.',
      'lede',
    ),
  )

  const hotBox = input({ placeholder: '0x… from `cellier init`', value: state.rules.hotKey })
  hotBox.addEventListener('input', () => {
    state.rules.hotKey = hotBox.value
    state.vaults = {}
    state.signed = null
    refreshNav()
  })
  into.append(
    field('Server key', hotBox, 'Run `cellier init` on the server. It prints one address and keeps the key.'),
  )

  const saltBox = input({ value: state.salt })
  saltBox.addEventListener('input', () => {
    state.salt = saltBox.value
    state.vaults = {}
    state.signed = null
  })
  const delayBox = input({ value: state.replaceDelay, inputmode: 'numeric' })
  delayBox.addEventListener('input', () => {
    state.replaceDelay = delayBox.value
    state.vaults = {}
    state.signed = null
  })
  into.append(
    el('details', {}, [
      el('summary', {}, ['Advanced']),
      el('div', { class: 'grid2' }, [
        field('Salt', saltBox, 'Changes the address. Keep it identical on every chain.'),
        field('Dabao replacement delay (s)', delayBox, 'The wait between proposing a replacement device and being able to use it.'),
      ]),
    ]),
  )

  const missing = chainsWithoutFactory()
  into.append(
    lines(
      state.chains.map((id) => {
        const vault = state.vaults[id]
        if (vault) return [chainName(id), [el('span', { class: 'mono ok' }, [vault])]]
        if (missing.includes(id)) return [chainName(id), ['no factory yet']]
        return [chainName(id), [`factory ${short(settingsFor(id)!.factory)} — ready`]]
      }),
    ),
  )

  if (missing.length > 0) {
    into.append(
      el('div', { class: 'note' }, [
        `No factory on ${missing.map(chainName).join(', ')} yet. Your wallet can deploy it — one transaction per chain, through the standard CREATE2 deployer, so it lands on the same address everywhere and matches what forge would have produced.`,
      ]),
    )
    return {
      label: missing.length === 1 ? 'Deploy the factory' : `Deploy the factory on ${missing.length} chains`,
      run: async () => {
        for (const id of missing) {
          await guarded(`factory on ${chainName(id)}`, () => deployFactory(id))
        }
      },
    }
  }

  const done = state.chains.every((id) => state.vaults[id])
  if (done) return { label: 'Continue', run: advance }

  return {
    label: state.chains.length === 1 ? 'Create the vault' : `Create the vault on ${state.chains.length} chains`,
    run: async () => {
      for (const id of state.chains) {
        await guarded(`vault on ${chainName(id)}`, () => deployVault(id))
      }
      if (state.chains.every((id) => state.vaults[id])) advance()
    },
  }
}

/**
 * Deploys the factory itself from the connected wallet.
 *
 * `forge script` creates it with a salt, which routes it through the canonical CREATE2
 * deployer; this sends that same deployer the same salt and the same init code, so the two
 * routes land on one address and a vault deployed through either is the same vault.
 */
async function deployFactory(chainId: number): Promise<void> {
  const expected = factoryAddress()
  const reader = readerFor(chainId)

  const deployer = await reader.getCode({ address: CREATE2_DEPLOYER })
  if (!deployer || deployer === '0x') {
    throw new Error(
      `this chain has no CREATE2 deployer at ${CREATE2_DEPLOYER}, so the factory cannot land on the shared address here`,
    )
  }

  const already = await reader.getCode({ address: expected })
  if (!already || already === '0x') {
    const wallet = await walletFor(chainId)
    const hash = await wallet.sendTransaction({
      to: CREATE2_DEPLOYER,
      data: factoryDeployData(),
      chain: null,
      account: state.account ?? (await connectWallet()),
    })
    await reader.waitForTransactionReceipt({ hash })
    const code = await reader.getCode({ address: expected })
    if (!code || code === '0x') throw new Error('the deployer ran but nothing is at the expected address')
  }

  const settings = loadSettings()
  const row = settings.find((s) => s.chainId === chainId)
  if (row) row.factory = expected
  else settings.push({ chainId, label: chainName(chainId), rpc: '', factory: expected })
  saveSettings(settings)
  note(`${chainName(chainId)}: factory at ${expected}`, 'ok')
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
  note(`${chainName(chainId)}: vault deployed at ${predicted}`, 'ok')
}

// c. fund -----------------------------------------------------------------------------------

function stepFund(into: HTMLElement): Plan {
  into.append(
    text('h2', 'Fund it'),
    text('p', 'Your wallet sends each vault its working balance. You can do this later instead — the rules do not depend on it.', 'lede'),
  )

  const amount = input({ value: state.fundAmount, inputmode: 'decimal' })
  amount.addEventListener('input', () => {
    state.fundAmount = amount.value
    refreshNav()
  })
  into.append(field('Amount per chain', amount, 'In the chain’s own coin.'))

  into.append(
    lines(
      state.chains.map((id) => {
        const sent = state.funded[id]
        const vault = state.vaults[id]
        if (sent) return [chainName(id), ['funded — ', txLink(id, sent)]]
        return [chainName(id), [el('span', { class: 'mono' }, [vault ?? 'no vault yet'])]]
      }),
    ),
  )

  return {
    label: `Send ${state.fundAmount || '0'} to each`,
    run: async () => {
      for (const id of state.chains) {
        await guarded(`funding ${chainName(id)}`, () => fund(id))
      }
      if (state.chains.every((id) => state.funded[id])) advance()
    },
    blocker: () => {
      const v = Number(state.fundAmount)
      return Number.isFinite(v) && v > 0 ? null : 'Type an amount, or skip this step.'
    },
    skip: { label: 'Skip for now', run: advance },
  }
}

async function fund(chainId: number): Promise<void> {
  const vault = state.vaults[chainId]
  if (!vault) throw new Error('no vault on this chain yet')
  const wallet = await walletFor(chainId)
  const hash = await wallet.sendTransaction({
    to: vault,
    value: parseEther(state.fundAmount),
    chain: null,
    account: state.account ?? (await connectWallet()),
  })
  await readerFor(chainId).waitForTransactionReceipt({ hash })
  state.funded[chainId] = hash
  const balance = await readerFor(chainId).getBalance({ address: vault })
  note(`${chainName(chainId)}: funded, vault holds ${formatEther(balance)} ${symbolFor(chainId)}`, 'ok')
}

// d. rules -------------------------------------------------------------------------------------

function stepRules(into: HTMLElement): Plan {
  into.append(
    text('h2', 'Rules'),
    text('p', 'What the server may do with the money. Everything else is refused on chain.', 'lede'),
  )

  const list = el('textarea', { placeholder: '0x…\n0x…' }) as HTMLTextAreaElement
  list.value = state.rules.allowlist.join('\n')
  list.addEventListener('input', () => {
    state.rules.allowlist = list.value.split(/[\s,]+/).filter(Boolean)
    state.signed = null
    refreshNav()
  })
  into.append(
    field(
      'Withdraw to',
      list,
      'One address per line. The server may send here, and these are the only addresses you can withdraw to.',
    ),
  )

  const limits = el('div')
  into.append(limits)

  /** Redraws only the limit fields: the "same everywhere" box is inside this region, and
   *  rebuilding the card from its own handler would replace the box mid-click. */
  const drawLimits = (): void => {
    clear(limits)
    const single = state.rules.same
    const chains = single ? [state.chains[0]!] : state.chains

    // Seed every picked chain, not just the one with a field: with one shared limit the
    // others would otherwise have no cap at all, and a missing cap means "spend nothing".
    for (const id of state.chains) state.rules.capPerDay[id] ??= '0.001'
    if (single) {
      const first = state.rules.capPerDay[state.chains[0]!]!
      for (const id of state.chains) state.rules.capPerDay[id] = first
    }

    const grid = el('div', { class: single ? '' : 'grid2' })
    for (const chainId of chains) {
      const cap = input({ value: state.rules.capPerDay[chainId] ?? '0.001', inputmode: 'decimal' })
      cap.addEventListener('input', () => {
        if (single) for (const id of state.chains) state.rules.capPerDay[id] = cap.value
        else state.rules.capPerDay[chainId] = cap.value
        state.signed = null
        refreshNav()
      })
      grid.append(
        field(
          single ? 'Daily limit' : `Daily limit — ${chainName(chainId)}`,
          cap,
          single ? 'The same on every chain you picked.' : undefined,
        ),
      )
    }
    limits.append(grid)

    if (state.chains.length > 1) {
      limits.append(
        checkbox('Same on every chain', state.rules.same, (on) => {
          state.rules.same = on
          if (on) {
            const first = state.rules.capPerDay[state.chains[0]!] ?? '0.001'
            for (const id of state.chains) state.rules.capPerDay[id] = first
          }
          state.signed = null
          drawLimits()
          refreshNav()
        }),
      )
    }
  }
  drawLimits()

  const picker = el('select', {}) as HTMLSelectElement
  picker.append(el('option', { value: 'custom' }, ['Only the addresses above']))
  for (const recipe of recipes) {
    picker.append(el('option', { value: recipe.id }, [`${recipe.title} (${recipe.status})`]))
  }
  picker.value = state.source
  picker.addEventListener('change', () => {
    state.source = picker.value
    state.signed = null
    render()
  })
  into.append(field('Server may pay', picker, 'A recipe adds the calls that service needs. Start from the plain list if none fits.'))

  if (state.source !== 'custom') {
    const recipe = recipes.find((r) => r.id === state.source)
    if (recipe) {
      if (recipe.status === 'community') {
        into.append(
          el('div', { class: 'note warn' }, [
            'Community recipe. Nobody has checked this one — read every line of the summary before you sign it.',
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
    }
  }

  const perCall = input({
    value: state.rules.maxPerCall[state.chains[0]!] ?? '',
    inputmode: 'decimal',
    placeholder: 'same as the daily limit',
  })
  perCall.addEventListener('input', () => {
    for (const id of state.chains) state.rules.maxPerCall[id] = perCall.value
    state.signed = null
    refreshNav()
  })
  into.append(
    el('details', {}, [
      el('summary', {}, ['Advanced']),
      field('Most per call', perCall, 'A ceiling on any single transaction, under the daily limit.'),
    ]),
  )

  return {
    label: 'Check the summary',
    run: advance,
    blocker: () => {
      try {
        for (const chainId of state.chains) policyFor(chainId)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : String(e)
      }
    },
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

// e. review --------------------------------------------------------------------------------------

function stepReview(into: HTMLElement): Plan {
  into.append(
    text('h2', 'Check it'),
    text('p', 'Written from the rules themselves, not from the form — so this is what the Dabao will be asked to approve.', 'lede'),
  )

  let bad = false
  for (const chainId of state.chains) {
    if (state.chains.length > 1) into.append(text('h3', chainName(chainId)))
    try {
      const policy = policyFor(chainId)
      const labels = {
        names: {
          ...rulesLabels(state.rules),
          ...(state.vaults[chainId] ? { [state.vaults[chainId]!.toLowerCase()]: 'the vault' } : {}),
        },
        nativeSymbol: symbolFor(chainId),
      }
      const summary = el('div', { class: 'rules' })
      for (const line of headline(policy, labels)) summary.append(el('span', {}, [line]))
      into.append(summary)
      into.append(
        el('details', {}, [
          el('summary', {}, ['Every line, and the hash']),
          el('pre', { class: 'mono' }, [describe(policy, labels).join('\n')]),
          el('div', { class: 'mono' }, [`policy hash ${policyHash(policy)}`]),
        ]),
      )
    } catch (e) {
      bad = true
      into.append(status(e instanceof Error ? e.message : String(e), 'err'))
    }
  }

  return {
    label: 'Looks right',
    run: advance,
    blocker: () => (bad ? 'Go back and fix the rules.' : null),
  }
}

// f. sign ------------------------------------------------------------------------------------------

function stepSign(into: HTMLElement): Plan {
  into.append(
    text('h2', 'One press, every chain'),
    text(
      'p',
      `The Dabao signs a single root covering ${state.chains.length === 1 ? 'this chain' : `all ${state.chains.length} chains`}. Each vault accepts only its own entry under that root, so one chain's rules can never be moved onto another.`,
      'lede',
    ),
  )

  if (state.signed) {
    into.append(
      el('div', { class: 'press' }, ['Signed.']),
      el('div', { class: 'mono' }, [`root ${state.signed.root}`]),
    )
    if (state.signed.byDev) {
      into.append(
        el('div', { class: 'note warn' }, ['Signed by a key in this page, not by the device.']),
      )
    }
    return { label: 'Continue', run: advance }
  }

  const dev = state.dabao?.isDev === true
  into.append(
    el('div', { class: `press ${dev ? 'dev' : ''}` }, [
      el('span', { class: 'dot' }),
      dev ? 'A key in this page will sign. No device, no press.' : 'Press the button on Dabao.',
    ]),
    el('div', { class: 'note warn' }, [
      'Stock Dabao firmware signs immediately, without any press: whoever can reach the USB port can sign. The press-to-sign build in firmware/out-jumper/ changes that.',
    ]),
  )

  return {
    label: dev ? 'Sign with the DEV key' : 'Sign with the Dabao',
    run: async () => {
      await guarded('signing', signEverything)
      if (state.signed) advance()
    },
    blocker: () => (state.dabao ? null : 'Go back and connect the Dabao.'),
  }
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

// g. send ---------------------------------------------------------------------------------------------

function stepSend(into: HTMLElement): Plan {
  into.append(
    text('h2', 'Send it'),
    text('p', 'Your wallet carries the signed rules to each vault. The Dabao never touches a chain.', 'lede'),
  )

  if (!state.signed) {
    into.append(status('nothing signed yet', 'err'))
    return { label: 'Send', run: () => {}, blocker: () => 'Go back and sign the rules.' }
  }

  into.append(
    lines(
      state.chains.map((id) => {
        const tx = state.txs[id]
        return [chainName(id), tx ? ['Vault updated — ', txLink(id, tx)] : ['waiting']]
      }),
    ),
  )

  const left = state.chains.filter((id) => !state.txs[id])
  if (left.length === 0) return { label: 'Continue', run: advance }

  return {
    label: left.length === 1 ? `Send to ${chainName(left[0]!)}` : `Send to ${left.length} chains`,
    run: async () => {
      for (const id of left) {
        await guarded(`sending to ${chainName(id)}`, () => sendPolicy(id))
      }
      if (state.chains.every((id) => state.txs[id])) advance()
    },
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

// h. the setup code -----------------------------------------------------------------------------------------

function stepCode(into: HTMLElement): Plan {
  into.append(
    text('h2', 'Hand it to the server'),
    text(
      'p',
      'Public data only: chain ids, RPCs, vault addresses and the policy hash. The server checks every line of it against the chain before it believes any of it.',
      'lede',
    ),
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
    return { label: 'Finish', run: () => {}, blocker: () => 'Nothing to hand over yet.' }
  }

  try {
    into.append(copyable(encodeSetupCode({ v: 1, chains })))
  } catch (e) {
    into.append(status(e instanceof Error ? e.message : String(e), 'err'))
    return { label: 'Finish', run: () => {}, blocker: () => 'The setup code could not be built.' }
  }

  into.append(
    text('label', 'On the server'),
    el('pre', { class: 'mono' }, ['./cellier connect <the code above>\n./cellier status']),
  )

  const sent = state.chains.filter((id) => state.txs[id])
  if (sent.length > 0) {
    into.append(
      lines(sent.map((id) => [chainName(id), ['Vault updated — ', txLink(id, state.txs[id]!)]])),
    )
  }

  return {
    label: 'Open the vault',
    run: () => {
      state.manage = { chainId: state.chains[0]!, vault: state.vaults[state.chains[0]!] ?? '' }
      state.tab = 'manage'
      state.msg = null
      render()
    },
  }
}

// --- open an existing vault ----------------------------------------------------------------------

function renderManage(): void {
  const card = el('div', { class: 'card' }, [
    el('div', { class: 'n' }, ['Open']),
    text('h2', 'Open a vault'),
    text('p', 'Read its state, freeze it, change its rules or replace its device.', 'lede'),
  ])
  root.append(card)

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

  card.append(
    el('div', { class: 'grid2' }, [field('Chain', chainBox), field('Vault address', vaultBox)]),
    el('div', { class: 'row' }, [
      button('Load', async () => {
        await guarded('load', () => loadVault())
      }, 'btn primary'),
    ]),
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
    el('div', { class: 'n' }, [chainName(chainId)]),
    text('h2', frozen ? 'Frozen' : 'Running'),
    rows([
      ['owner', owner],
      ['dabao', dabao],
      ['server key', hotKey],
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

  const sendAs = async (label: string, call: () => Promise<`0x${string}`>): Promise<void> => {
    const hash2 = await call()
    await reader.waitForTransactionReceipt({ hash: hash2 })
    note(`${label} — ${txUrl(chainId, hash2) ?? hash2}`, 'ok')
  }

  card.append(
    el('div', { class: 'picker' }, [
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
      }),
      button('Unfreeze (needs the Dabao)', async () => {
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
      }),
      button('Rotate the server key', async () => {
        await guarded('rotate', async () => {
          const next = prompt('Paste the address `cellier rotate` printed:')
          if (!next || !isAddress(next, { strict: false })) throw new Error('that is not an address')
          const dabaoSigner = requireDabao()
          const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600)
          const sig = await dabaoSigner.signTypedData(
            setHotKeyMessage({ chainId, vault, hotKey: getAddress(next), nonce, deadline }),
          )
          const wallet = await walletFor(chainId)
          await sendAs('server key rotated — now run `cellier rotate --finish`', async () =>
            wallet.writeContract({
              ...base,
              functionName: 'setHotKey',
              args: [getAddress(next), nonce, deadline, sig],
              chain: null,
              account: state.account ?? (await connectWallet()),
            }),
          )
        })
      }),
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
      }),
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
      }),
    ]),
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
  root.append(
    el('div', { class: 'card' }, [
      el('div', { class: 'n' }, ['Recipes']),
      text('h2', 'Recipes'),
      text('p', 'Rule sets for a particular job. They carry no addresses — this tool fills those in.', 'lede'),
    ]),
  )
  for (const recipe of recipes) {
    const card = el('div', { class: 'card' }, [
      el('h3', {}, [recipe.title, el('span', { class: `badge ${recipe.status}` }, [recipe.status])]),
      text('p', recipe.summary),
    ])
    for (const n of recipe.notes ?? []) card.append(text('p', n, 'hint'))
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
      el('div', { class: 'row' }, [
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
        }, 'btn primary'),
      ]),
    ]),
  )
}

function renderChains(): void {
  const settings = loadSettings()
  const card = el('div', { class: 'card' }, [
    el('div', { class: 'n' }, ['Chains']),
    text('h2', 'Chains'),
    text('p', 'Where to read, and where the factory is. Nothing here is secret.', 'lede'),
    el('div', { class: 'note' }, [
      `With the compiler settings in this repo the factory lands at ${factoryAddress()} on every chain that has the standard CREATE2 deployer. The Vault step will deploy it for you.`,
    ]),
  ])
  root.append(card)

  for (const s of settings) {
    const rpc = input({ value: s.rpc })
    const factory = input({ value: s.factory, placeholder: '0x…' })
    rpc.addEventListener('input', () => {
      s.rpc = rpc.value
    })
    factory.addEventListener('input', () => {
      s.factory = factory.value
    })
    card.append(
      text('h3', `${s.label} (${s.chainId})`),
      el('div', { class: 'grid2' }, [field('RPC', rpc), field('Factory', factory)]),
    )
  }
  card.append(
    el('div', { class: 'row' }, [
      button('Save', () => {
        saveSettings(settings)
        note('saved', 'ok')
      }, 'btn primary'),
    ]),
  )
}
