import { getAddress, isAddress, formatUnits, keccak256, toHex } from 'viem'
import {
  VAULT_ABI,
  FACTORY_ABI,
  buildPolicy,
  missingParams,
  policyHash,
  describe,
  encodeSetupCode,
  selectorFor,
  ZERO_ADDRESS,
  setPolicyMessage,
  setHotKeyMessage,
  unfreezeMessage,
  confirmDabaoMessage,
} from '@cellier/shared'
import type { Recipe, Policy, ParamValues, SetupCode, TokenValue } from '@cellier/shared'
import { el, text, clear, field, input, button, copyable, status } from './dom.js'
import { builtInRecipes, importRecipe, RecipeImportError } from './recipes.js'
import { loadSettings, saveSettings, settingsFor } from './settings.js'
import { connectWallet, currentAccount, walletFor, readerFor } from './wallet.js'
import { HardwareDabao, SoftwareDabao, devKeyFromEnv } from './signer.js'
import type { DabaoSigner } from './signer.js'

type Tab = 'new' | 'manage' | 'recipes' | 'settings'

type State = {
  tab: Tab
  account: `0x${string}` | null
  dabao: DabaoSigner | null
  dabaoAddress: `0x${string}` | null
  recipes: Recipe[]
  picked: Recipe | null
  chains: number[]
  values: Record<string, string>
  amounts: Record<string, string>
  salt: string
  replaceDelay: string
  deployed: Record<number, `0x${string}`>
  signatures: Record<number, { sig: `0x${string}`; hash: `0x${string}`; nonce: bigint; deadline: bigint }>
  applied: Record<number, boolean>
  log: { line: string; kind: 'ok' | 'err' | 'note' }[]
  manage: { chainId: number; vault: string }
  loaded: HTMLElement | null
}

const state: State = {
  tab: 'new',
  account: null,
  dabao: null,
  dabaoAddress: null,
  recipes: builtInRecipes(),
  picked: null,
  chains: [],
  values: {},
  amounts: {},
  salt: 'cellier-v1',
  replaceDelay: '86400',
  deployed: {},
  signatures: {},
  applied: {},
  log: [],
  manage: { chainId: 10200, vault: '' },
  loaded: null,
}

let root: HTMLElement
let chipsRoot: HTMLElement
let tabsRoot: HTMLElement
/** The per-chain cards are redrawn on their own, so editing a field does not rebuild the
 *  inputs under the cursor. */
let chainsHost: HTMLElement | null = null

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

function note(line: string, kind: 'ok' | 'err' | 'note' = 'note'): void {
  state.log.unshift({ line, kind })
  state.log = state.log.slice(0, 12)
  render()
}

async function guarded(what: string, body: () => Promise<void>): Promise<void> {
  try {
    await body()
  } catch (e) {
    note(`${what}: ${e instanceof Error ? e.message : String(e)}`, 'err')
  }
}

// --- chrome ---------------------------------------------------------------------------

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
  )
}

function renderTabs(): void {
  clear(tabsRoot)
  const tabs: [Tab, string][] = [
    ['new', 'New vault'],
    ['manage', 'Manage vault'],
    ['recipes', 'Recipes'],
    ['settings', 'Chains'],
  ]
  for (const [id, label] of tabs) {
    const b = el('button', { type: 'button', role: 'tab', 'aria-selected': String(state.tab === id) }, [label])
    b.addEventListener('click', () => {
      state.tab = id
      render()
    })
    tabsRoot.append(b)
  }
}

function render(): void {
  if (!root) return
  chainsHost = null
  renderChips()
  renderTabs()
  clear(root)
  root.append(connectCard())
  if (state.tab === 'new') renderNew()
  if (state.tab === 'manage') renderManage()
  if (state.tab === 'recipes') renderRecipes()
  if (state.tab === 'settings') renderSettings()
  if (state.log.length > 0) {
    const card = el('div', { class: 'card' }, [text('h3', 'What happened')])
    for (const entry of state.log) card.append(status(entry.line, entry.kind))
    root.append(card)
  }
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`

function connectCard(): HTMLElement {
  const card = el('div', { class: 'card' })
  card.append(
    button('Connect wallet', async () => {
      await guarded('wallet', async () => {
        state.account = await connectWallet()
        note(`wallet ${state.account}`, 'ok')
      })
    }, 'action secondary'),
    button('Connect Dabao', async () => {
      await guarded('dabao', async () => {
        const dabao = await HardwareDabao.connect()
        state.dabao = dabao
        state.dabaoAddress = await dabao.address()
        note(`Dabao ${state.dabaoAddress}`, 'ok')
      })
    }, 'action secondary'),
  )

  const devKey = devKeyFromEnv()
  const devBox = input({ placeholder: '0x… 32-byte dev key', value: devKey ?? '' })
  const useDev = button(
    'Use software Dabao (DEV)',
    async () => {
      await guarded('dev key', async () => {
        const dabao = new SoftwareDabao(devBox.value.trim())
        state.dabao = dabao
        state.dabaoAddress = await dabao.address()
        note(`DEV key ${state.dabaoAddress} — this is not a hardware signature`, 'err')
      })
    },
    'action danger',
  )
  const details = el('details', {}, [
    el('summary', {}, ['Developer: sign with a key in this page instead']),
    text(
      'p',
      'For tests and for driving this UI without a board. A policy signed this way is governed by a key that was in a browser tab, and the summary will say so.',
      'hint',
    ),
    devBox,
    useDev,
  ])
  card.append(details)
  return card
}

// --- new vault --------------------------------------------------------------------------

function renderNew(): void {
  root.append(text('h2', 'New vault'))

  const list = el('div', {})
  for (const recipe of state.recipes) {
    const b = el('button', {
      class: 'recipe',
      type: 'button',
      'aria-pressed': String(state.picked?.id === recipe.id),
    }, [
      el('span', { class: 'title' }, [recipe.title]),
      el('span', { class: `badge ${recipe.status}` }, [recipe.status]),
      text('p', recipe.summary, 'note'),
    ])
    b.addEventListener('click', () => {
      state.picked = recipe
      state.chains = recipe.chains.map((c) => c.chainId)
      state.values = {}
      state.amounts = {}
      state.deployed = {}
      state.signatures = {}
      state.applied = {}
      render()
    })
    list.append(b)
  }
  root.append(list)

  const recipe = state.picked
  if (!recipe) {
    root.append(text('p', 'Pick a recipe to start. Nothing is sent until you say so.', 'hint'))
    return
  }

  if (recipe.status === 'community') {
    root.append(
      el('div', { class: 'card warn' }, [
        text('h3', 'Community recipe'),
        text('p', 'Nobody has checked this one. Read every line of the summary before you sign it.'),
      ]),
    )
  }
  for (const n of recipe.notes ?? []) root.append(text('p', n, 'note'))

  // chains
  root.append(text('h3', 'Chains'))
  const chainBox = el('div', {})
  for (const chain of recipe.chains) {
    const box = input({ type: 'checkbox' })
    box.checked = state.chains.includes(chain.chainId)
    box.addEventListener('change', () => {
      state.chains = box.checked
        ? [...new Set([...state.chains, chain.chainId])]
        : state.chains.filter((c) => c !== chain.chainId)
      render()
    })
    const label = el('label', {}, [box, ` ${chain.label} (${chain.chainId})`])
    label.style.display = 'flex'
    label.style.gap = '8px'
    label.style.alignItems = 'center'
    chainBox.append(label)
  }
  root.append(chainBox)

  // parameters
  root.append(text('h3', 'Addresses'))
  const params = el('div', { class: 'grid2' })
  for (const p of recipe.params) {
    if (p.chainId !== undefined && !state.chains.includes(p.chainId)) continue
    const box = input({
      placeholder: p.type === 'addressList' ? '0x…, 0x…' : '0x…',
      value: state.values[p.key] ?? '',
    })
    box.addEventListener('input', () => {
      state.values[p.key] = box.value
      // Only the cards are redrawn, never the field being typed into: rebuilding the
      // inputs would take the cursor with them.
      drawChains()
    })
    const hint = [p.description, p.type === 'token' ? 'Decimals are read from the token.' : null]
      .filter(Boolean)
      .join(' ')
    params.append(field(`${p.label}${p.chainId ? ` — chain ${p.chainId}` : ''}`, box, hint))
  }
  root.append(params)

  const fillHot = button(
    'Paste the hot key from `cellier init`',
    () => {
      const hot = prompt('Paste the address `cellier init` printed:')
      if (hot && isAddress(hot, { strict: false })) {
        state.values.hotKey = getAddress(hot)
        render()
      }
    },
    'action secondary',
  )
  root.append(fillHot)

  // amounts
  root.append(text('h3', 'Limits'))
  const amounts = el('div', { class: 'grid2' })
  for (const chainId of state.chains) {
    const chain = recipe.chains.find((c) => c.chainId === chainId)
    if (!chain) continue
    if (chain.maxNativePerCall) {
      amounts.append(amountField(recipe, chainId, 'perCall', 0, 'Most per call', chain.maxNativePerCall.value))
    }
    chain.caps.forEach((cap, i) => {
      amounts.append(
        amountField(recipe, chainId, 'cap', i, cap.label ?? `cap ${i + 1}`, cap.perDay.value),
      )
    })
    ;(chain.limits ?? []).forEach((limit, i) => {
      amounts.append(
        amountField(recipe, chainId, 'limit', i, limit.label ?? `per-address limit ${i + 1}`, limit.perDay.value),
      )
    })
  }
  root.append(amounts)

  // deployment parameters
  const saltBox = input({ value: state.salt })
  saltBox.addEventListener('input', () => {
    state.salt = saltBox.value
  })
  const delayBox = input({ value: state.replaceDelay, inputmode: 'numeric' })
  delayBox.addEventListener('input', () => {
    state.replaceDelay = delayBox.value
  })
  root.append(
    el('div', { class: 'grid2' }, [
      field('Salt', saltBox, 'Changes the vault address. Keep it the same on every chain.'),
      field(
        'Dabao replacement delay (seconds)',
        delayBox,
        'How long between proposing a new device and being able to use it. 86400 is a day; short values are for demos.',
      ),
    ]),
  )

  chainsHost = el('div', { id: 'chains' })
  root.append(chainsHost)
  drawChains()
}

/** Redraw the per-chain cards and the setup code from the current form. */
function drawChains(): void {
  const recipe = state.picked
  if (!chainsHost || !recipe) return
  clear(chainsHost)
  for (const chainId of state.chains) chainsHost.append(chainCard(recipe, chainId))
  if (state.chains.length > 0 && state.chains.every((c) => state.applied[c])) {
    chainsHost.append(setupCodeCard())
  }
}

function amountField(
  recipe: Recipe,
  chainId: number,
  kind: 'cap' | 'limit' | 'perCall',
  index: number,
  label: string,
  fallback: string,
): HTMLElement {
  const key = `${chainId}:${kind}:${index}`
  const box = input({ value: state.amounts[key] ?? fallback, inputmode: 'decimal' })
  box.addEventListener('input', () => {
    state.amounts[key] = box.value
    drawChains()
  })
  return field(`${label} — chain ${chainId}`, box)
}

/** Apply the operator's edits to a copy of the recipe, so the policy is built from what
 *  is on screen rather than from the file. */
function recipeWithAmounts(recipe: Recipe, chainId: number): Recipe {
  const copy = structuredClone(recipe)
  const chain = copy.chains.find((c) => c.chainId === chainId)
  if (!chain) return copy
  const at = (kind: string, i: number) => state.amounts[`${chainId}:${kind}:${i}`]
  if (chain.maxNativePerCall) {
    chain.maxNativePerCall.value = at('perCall', 0) ?? chain.maxNativePerCall.value
  }
  chain.caps.forEach((cap, i) => {
    cap.perDay.value = at('cap', i) ?? cap.perDay.value
  })
  ;(chain.limits ?? []).forEach((limit, i) => {
    limit.perDay.value = at('limit', i) ?? limit.perDay.value
  })
  return copy
}

function paramValues(recipe: Recipe, chainId: number): ParamValues {
  const out: ParamValues = {}
  for (const p of recipe.params) {
    const raw = (state.values[p.key] ?? '').trim()
    if (!raw) continue
    if (p.type === 'addressList') {
      out[p.key] = raw
        .split(/[,\s]+/)
        .filter(Boolean)
        .map((a) => getAddress(a)) as `0x${string}`[]
    } else if (p.type === 'token') {
      const decimals = tokenDecimals[`${chainId}:${p.key}`]
      out[p.key] = { address: getAddress(raw), symbol: p.label, decimals: decimals ?? 18 } as TokenValue
    } else {
      out[p.key] = getAddress(raw)
    }
  }
  return out
}

/** Token decimals, read off chain once an address is filled in. Caps are written in human
 *  units, so getting this wrong writes a cap a million times out. */
const tokenDecimals: Record<string, number> = {}

async function readTokenDecimals(recipe: Recipe, chainId: number): Promise<void> {
  const reader = readerFor(chainId)
  for (const p of recipe.params) {
    if (p.type !== 'token') continue
    if (p.chainId !== undefined && p.chainId !== chainId) continue
    const raw = (state.values[p.key] ?? '').trim()
    if (!isAddress(raw, { strict: false })) continue
    const decimals = await reader.readContract({
      address: getAddress(raw),
      abi: [
        { type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
      ] as const,
      functionName: 'decimals',
    })
    tokenDecimals[`${chainId}:${p.key}`] = Number(decimals)
  }
}

function policyFor(recipe: Recipe, chainId: number): Policy {
  return buildPolicy(recipeWithAmounts(recipe, chainId), chainId, paramValues(recipe, chainId))
}

function labelsFor(recipe: Recipe, chainId: number) {
  const names: Record<string, string> = {}
  const assets: Record<string, { symbol: string; decimals: number }> = {}
  for (const p of recipe.params) {
    const raw = (state.values[p.key] ?? '').trim()
    if (!raw) continue
    for (const a of raw.split(/[,\s]+/).filter(Boolean)) {
      if (!isAddress(a, { strict: false })) continue
      names[a.toLowerCase()] = p.label
      if (p.type === 'token') {
        assets[a.toLowerCase()] = { symbol: p.label, decimals: tokenDecimals[`${chainId}:${p.key}`] ?? 18 }
      }
    }
  }
  const calls: Record<string, string> = {}
  for (const chain of recipe.chains) {
    for (const a of chain.allow) {
      if (a.call !== 'native-transfer') calls[selectorFor(a.call)] = a.call
    }
  }
  return { names, assets, calls, nativeSymbol: chainId === 10200 ? 'xDAI' : 'ETH' }
}

function chainCard(recipe: Recipe, chainId: number): HTMLElement {
  const card = el('div', { class: 'card' }, [text('h3', `Chain ${chainId}`)])
  const settings = settingsFor(chainId)

  const gaps = missingParams(recipeWithAmounts(recipe, chainId), chainId, paramValues(recipe, chainId))
  if (gaps.length > 0) {
    card.append(
      status(`still needs: ${gaps.map((g) => recipe.params.find((p) => p.key === g)?.label ?? g).join(', ')}`),
    )
    return card
  }
  if (!settings?.factory) {
    card.append(status(`no factory address set for chain ${chainId} — see the Chains tab`, 'err'))
    return card
  }

  let policy: Policy
  try {
    policy = policyFor(recipe, chainId)
  } catch (e) {
    card.append(status(e instanceof Error ? e.message : String(e), 'err'))
    return card
  }

  const hash = policyHash(policy)
  card.append(
    el('div', { class: 'summary' }, [describe(policy, labelsFor(recipe, chainId)).join('\n')]),
    text('p', 'policy hash', 'hint'),
    copyable(hash),
  )

  if (state.dabao?.isDev) {
    card.append(
      status('This will be signed by a key in this page, not by the device.', 'err'),
    )
  }

  const vault = state.deployed[chainId]
  if (vault) card.append(text('p', `vault ${vault}`, 'ok'))

  card.append(
    button('Read token decimals', async () => {
      await guarded(`chain ${chainId}`, async () => {
        await readTokenDecimals(recipe, chainId)
        note(`read decimals on chain ${chainId}`, 'ok')
      })
    }, 'action secondary'),
    button(`Deploy vault on ${chainId}`, async () => {
      await guarded(`deploy ${chainId}`, () => deployVault(chainId))
    }),
    button(`Sign policy for ${chainId}`, async () => {
      await guarded(`sign ${chainId}`, () => signPolicy(recipe, chainId))
    }),
    button(`Set policy on ${chainId}`, async () => {
      await guarded(`set policy ${chainId}`, () => applyPolicy(recipe, chainId))
    }),
  )
  return card
}

async function deployVault(chainId: number): Promise<void> {
  const settings = settingsFor(chainId)
  if (!settings?.factory) throw new Error('no factory configured for this chain')
  const owner = state.account ?? (await connectWallet())
  const dabaoAddress = state.dabaoAddress
  if (!dabaoAddress) throw new Error('connect the Dabao first — its address is in the vault')
  const hotKey = state.values.hotKey
  if (!hotKey || !isAddress(hotKey, { strict: false })) throw new Error('fill in the hot key first')

  const args = [
    owner,
    dabaoAddress,
    getAddress(hotKey),
    BigInt(state.replaceDelay),
    keccak256(toHex(state.salt)),
  ] as const

  const reader = readerFor(chainId)
  const predicted = await reader.readContract({
    address: getAddress(settings.factory),
    abi: FACTORY_ABI,
    functionName: 'vaultFor',
    args,
  })

  const existing = await reader.getCode({ address: predicted })
  if (existing && existing !== '0x') {
    state.deployed[chainId] = predicted
    note(`vault already at ${predicted} on ${chainId}`, 'ok')
    return
  }

  const wallet = await walletFor(chainId)
  const hash = await wallet.writeContract({
    address: getAddress(settings.factory),
    abi: FACTORY_ABI,
    functionName: 'deploy',
    args,
    chain: null,
    account: owner,
  })
  await reader.waitForTransactionReceipt({ hash })
  state.deployed[chainId] = predicted
  note(`deployed ${predicted} on ${chainId}`, 'ok')
}

async function signPolicy(recipe: Recipe, chainId: number): Promise<void> {
  const dabao = state.dabao
  if (!dabao) throw new Error('connect the Dabao first')
  const vault = state.deployed[chainId]
  if (!vault) throw new Error('deploy the vault first — the signature names it')

  const reader = readerFor(chainId)
  const nonce = await reader.readContract({ address: vault, abi: VAULT_ABI, functionName: 'nonce' })
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600)
  const hash = policyHash(policyFor(recipe, chainId))

  const sig = await dabao.signTypedData(setPolicyMessage({ chainId, vault, policyHash: hash, nonce, deadline }))
  state.signatures[chainId] = { sig, hash, nonce, deadline }
  note(`signed policy ${hash.slice(0, 10)}… for ${chainId}`, 'ok')
}

async function applyPolicy(recipe: Recipe, chainId: number): Promise<void> {
  const signed = state.signatures[chainId]
  const vault = state.deployed[chainId]
  if (!signed || !vault) throw new Error('sign the policy first')

  const policy = policyFor(recipe, chainId)
  if (policyHash(policy) !== signed.hash) {
    // Something on the form changed after the signature was taken.
    throw new Error('the policy on screen is not the one that was signed — sign it again')
  }

  const owner = state.account ?? (await connectWallet())
  const wallet = await walletFor(chainId)
  const hash = await wallet.writeContract({
    address: vault,
    abi: VAULT_ABI,
    functionName: 'setPolicy',
    args: [policy, signed.nonce, signed.deadline, signed.sig],
    chain: null,
    account: owner,
  })
  await readerFor(chainId).waitForTransactionReceipt({ hash })
  state.applied[chainId] = true
  note(`policy set on ${chainId}`, 'ok')
}

function setupCodeCard(): HTMLElement {
  const chains: SetupCode['chains'] = []
  for (const chainId of state.chains) {
    const vault = state.deployed[chainId]
    const signed = state.signatures[chainId]
    const settings = settingsFor(chainId)
    if (!vault || !signed || !settings) continue
    chains.push({
      chainId,
      rpc: settings.rpc,
      vault,
      policyHash: signed.hash,
      assets: assetsFor(chainId),
    })
  }

  const card = el('div', { class: 'card' }, [
    text('h3', 'Setup code'),
    text(
      'p',
      'Paste this into `cellier connect` on the server. It carries chain ids, RPCs, vault addresses and the policy hash — nothing secret, and the server checks all of it against the chain before it believes any of it.',
      'hint',
    ),
  ])
  try {
    card.append(copyable(encodeSetupCode({ v: 1, chains })))
  } catch (e) {
    card.append(status(e instanceof Error ? e.message : String(e), 'err'))
  }
  return card
}

function assetsFor(chainId: number): SetupCode['chains'][number]['assets'] {
  const recipe = state.picked
  if (!recipe) return []
  const out: NonNullable<SetupCode['chains'][number]['assets']> = []
  for (const p of recipe.params) {
    if (p.type !== 'token') continue
    if (p.chainId !== undefined && p.chainId !== chainId) continue
    const raw = (state.values[p.key] ?? '').trim()
    if (!isAddress(raw, { strict: false })) continue
    out.push({
      address: getAddress(raw),
      symbol: p.label,
      decimals: tokenDecimals[`${chainId}:${p.key}`] ?? 18,
    })
  }
  return out
}

// --- manage ----------------------------------------------------------------------------

function renderManage(): void {
  root.append(text('h2', 'Manage a vault'))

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
    text('h3', `Vault on chain ${chainId}`),
    rows([
      ['owner', owner],
      ['dabao', dabao],
      ['hot key', hotKey],
      ['frozen', frozen ? 'YES' : 'no'],
      ['nonce', String(nonce)],
      ['policy epoch', String(epoch)],
      ['policy hash', hash],
      ['replacement delay', `${delay} s`],
      ['pending dabao', pending === ZERO_ADDRESS ? 'none' : `${pending} from ${new Date(Number(pendingAt) * 1000).toISOString()}`],
    ]),
  ])

  const nativeLeft = await reader.readContract({
    ...base,
    functionName: 'remaining',
    args: [ZERO_ADDRESS, hotKey],
  })
  card.append(
    text('p', `native left today: ${nativeLeft[2] ? formatUnits(nativeLeft[0], 18) : 'no cap — cannot be spent'}`, 'note'),
  )

  card.append(
    button('Freeze now', async () => {
      await guarded('freeze', async () => {
        const wallet = await walletFor(chainId)
        const tx = await wallet.writeContract({
          ...base,
          functionName: 'freeze',
          chain: null,
          account: state.account ?? (await connectWallet()),
        })
        await reader.waitForTransactionReceipt({ hash: tx })
        note('frozen', 'ok')
      })
    }, 'action danger'),
    button('Unfreeze (needs the Dabao)', async () => {
      await guarded('unfreeze', async () => {
        const dabao = requireDabao()
        const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600)
        const sig = await dabao.signTypedData(unfreezeMessage({ chainId, vault, nonce, deadline }))
        const wallet = await walletFor(chainId)
        const tx = await wallet.writeContract({
          ...base,
          functionName: 'unfreeze',
          args: [nonce, deadline, sig],
          chain: null,
          account: state.account ?? (await connectWallet()),
        })
        await reader.waitForTransactionReceipt({ hash: tx })
        note('unfrozen', 'ok')
      })
    }),
    button('Rotate the hot key', async () => {
      await guarded('rotate', async () => {
        const next = prompt('Paste the address `cellier rotate` printed:')
        if (!next || !isAddress(next, { strict: false })) throw new Error('that is not an address')
        const dabao = requireDabao()
        const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600)
        const sig = await dabao.signTypedData(
          setHotKeyMessage({ chainId, vault, hotKey: getAddress(next), nonce, deadline }),
        )
        const wallet = await walletFor(chainId)
        const tx = await wallet.writeContract({
          ...base,
          functionName: 'setHotKey',
          args: [getAddress(next), nonce, deadline, sig],
          chain: null,
          account: state.account ?? (await connectWallet()),
        })
        await reader.waitForTransactionReceipt({ hash: tx })
        note('hot key rotated — now run `cellier rotate --finish` on the server', 'ok')
      })
    }),
    button('Propose a new Dabao', async () => {
      await guarded('propose', async () => {
        const next = prompt('Address of the replacement device (connect it and read its address first):')
        if (!next || !isAddress(next, { strict: false })) throw new Error('that is not an address')
        const wallet = await walletFor(chainId)
        const tx = await wallet.writeContract({
          ...base,
          functionName: 'proposeDabao',
          args: [getAddress(next)],
          chain: null,
          account: state.account ?? (await connectWallet()),
        })
        await reader.waitForTransactionReceipt({ hash: tx })
        note(`proposed — confirmable after the delay (${delay} s)`, 'ok')
      })
    }, 'action secondary'),
    button('Confirm the new Dabao', async () => {
      await guarded('confirm', async () => {
        const dabao = requireDabao()
        const next = await dabao.address()
        if (getAddress(next) !== getAddress(pending)) {
          throw new Error(`the connected device is ${next}, but ${pending} is the one proposed`)
        }
        const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600)
        const sig = await dabao.signTypedData(confirmDabaoMessage({ chainId, vault, dabao: next, nonce, deadline }))
        const wallet = await walletFor(chainId)
        const tx = await wallet.writeContract({
          ...base,
          functionName: 'confirmDabao',
          args: [nonce, deadline, sig],
          chain: null,
          account: state.account ?? (await connectWallet()),
        })
        await reader.waitForTransactionReceipt({ hash: tx })
        note('the new device is now the Dabao; the old one is revoked', 'ok')
      })
    }, 'action secondary'),
  )

  // Kept on the state rather than appended once, so a later note() re-render does not
  // wipe the card the operator is working in.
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

// --- recipes ------------------------------------------------------------------------------

function renderRecipes(): void {
  root.append(text('h2', 'Recipes'))
  for (const recipe of state.recipes) {
    const card = el('div', { class: 'card' }, [
      el('div', {}, [
        el('span', { class: 'title' }, [recipe.title]),
        el('span', { class: `badge ${recipe.status}` }, [recipe.status]),
      ]),
      text('p', recipe.summary),
    ])
    for (const n of recipe.notes ?? []) card.append(text('p', n, 'note'))
    const table = el('table', {}, [
      el('tr', {}, [el('th', {}, ['chain']), el('th', {}, ['allows'])]),
    ])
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
          state.recipes = [...state.recipes.filter((r) => r.id !== recipe.id), recipe]
          note(`imported ${recipe.title}`, 'ok')
        } catch (e) {
          note(e instanceof RecipeImportError ? e.message : String(e), 'err')
        }
      }),
    ]),
  )
}

// --- chain settings --------------------------------------------------------------------------

function renderSettings(): void {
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
        field('Factory', factory, 'From `forge script Deploy` — the same address on both chains.'),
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
