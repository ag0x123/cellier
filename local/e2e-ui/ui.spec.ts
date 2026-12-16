import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { readState, RPC } from './anvil.js'

const CHAIN_ID = 11155111
const HOT_KEY = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'
const PAYOUT = '0x90F79bf6EB2c4f870365E785982E1f101E93b906'
const OWNER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const DEV_KEY = `0x${'42'.repeat(32)}`

/**
 * A minimal EIP-1193 provider over the anvil RPC.
 *
 * anvil's accounts are unlocked, so `eth_sendTransaction` goes straight to the node with
 * `from` set — which is what a wallet does once the user has approved. This stands in for
 * MetaMask; it is not pretending to be one.
 */
async function injectWallet(page: Page, rpc: string, account: string): Promise<void> {
  await page.addInitScript(
    ({ rpc, account }) => {
      let id = 0
      const send = async (method: string, params: unknown[] = []) => {
        const res = await fetch(rpc, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
        })
        const body = (await res.json()) as { result?: unknown; error?: { message: string } }
        if (body.error) throw new Error(body.error.message)
        return body.result
      }
      ;(window as unknown as { ethereum: unknown }).ethereum = {
        isMetaMask: false,
        request: async ({ method, params = [] }: { method: string; params?: unknown[] }) => {
          if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [account]
          if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') return null
          return send(method, params as unknown[])
        },
        on: () => {},
        removeListener: () => {},
      }
    },
    { rpc, account },
  )
}

/** @param factory '' to leave the chain without one, so the Deploy factory path shows up. */
async function seedSettings(page: Page, rpc: string, factory: string): Promise<void> {
  await page.addInitScript(
    ({ rpc, factory, chainId }) => {
      localStorage.setItem(
        'cellier.settings.v1',
        JSON.stringify([{ chainId, label: 'Sepolia', rpc, factory }]),
      )
    },
    { rpc, factory, chainId: CHAIN_ID },
  )
}

/** Every demo chain at the same node, for driving the multi-chain form. */
async function seedAllChains(page: Page, rpc: string, factory: string): Promise<void> {
  await page.addInitScript(
    ({ rpc, factory }) => {
      localStorage.setItem(
        'cellier.settings.v1',
        JSON.stringify([
          { chainId: 11155111, label: 'Sepolia', rpc, factory },
          { chainId: 84532, label: 'Base Sepolia', rpc, factory },
          { chainId: 421614, label: 'Arbitrum Sepolia', rpc, factory },
        ]),
      )
    },
    { rpc, factory },
  )
}

const step = (page: Page, name: string) => page.locator('.steps li', { hasText: name })
const primary = (page: Page) => page.locator('.card .row .btn.primary')

/** Connect the wallet and the in-page DEV key, and leave only Sepolia ticked. */
async function connect(page: Page, { soloChain = true } = {}): Promise<void> {
  await page.getByRole('button', { name: 'Connect wallet' }).click()
  await expect(page.locator('.chip.on').first()).toContainText('wallet')

  await page.getByText('No device? Sign with a key in this page instead').click()
  await page.getByPlaceholder('0x… 32-byte dev key').fill(DEV_KEY)
  await page.getByRole('button', { name: 'Use software Dabao (DEV)' }).click()
  await expect(page.locator('.chip.dev')).toContainText('DEV key')

  // Sepolia alone is the one-leaf Merkle case, which must go down the same code path as
  // three; `soloChain: false` ticks the other two instead.
  for (const name of ['Base Sepolia', 'Arbitrum Sepolia']) {
    const chip = page.getByRole('button', { name, exact: true })
    const on = (await chip.getAttribute('aria-pressed')) === 'true'
    if (on !== !soloChain) await chip.click()
  }
}

test('the page comes up on the site’s styling, at the first step', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'cellier', level: 1 })).toBeVisible()
  await expect(page.locator('.pill')).toHaveText('BETA')
  await expect(step(page, 'Connect')).toHaveAttribute('aria-current', 'step')
  await expect(page.locator('.chip', { hasText: 'wallet not connected' })).toBeVisible()
  await expect(page.locator('.card .n').first()).toHaveText('Step 1 of 8 — Connect')
  // One primary button per card, and nothing else that looks like one.
  await expect(primary(page)).toHaveCount(1)
})

test('the wizard will not advance until each step is actually done', async ({ page }) => {
  // The guard is the whole point of a one-step-at-a-time flow: it should not be possible
  // to arrive at "sign" with nothing to sign.
  await page.goto('/')
  await expect(primary(page)).toBeDisabled()
  await expect(page.getByText('Connect a wallet to continue.')).toBeVisible()
})

test('a chain with no factory offers to deploy one from the wallet', async ({ page }) => {
  // No factory address seeded: the tool has to stand one up itself, with no forge in sight.
  await seedSettings(page, RPC, '')
  await injectWallet(page, RPC, OWNER)
  await page.goto('/')
  await connect(page)
  await primary(page).click()

  await expect(step(page, 'Vault')).toHaveAttribute('aria-current', 'step')
  await expect(page.locator('.lines')).toContainText('no factory yet')
  await expect(primary(page)).toHaveText('Deploy the factory')
  await primary(page).click()

  await expect(page.locator('.msg.ok')).toContainText(/factory at 0x/, { timeout: 30_000 })
  await expect(primary(page)).toHaveText(/Create the vault/)
})

test('a–h: wallet, vault, fund, rules, review, sign, send, setup code', async ({ page }) => {
  const state = readState()
  await seedSettings(page, RPC, state.factory)
  await injectWallet(page, RPC, OWNER)
  page.on('pageerror', (e) => console.log('PAGEERROR:', e.message))
  await page.goto('/')

  // --- a. connect ------------------------------------------------------------------
  await connect(page)
  await expect(primary(page)).toBeEnabled()
  await primary(page).click()

  // --- b. the vault ----------------------------------------------------------------
  await expect(step(page, 'Vault')).toHaveAttribute('aria-current', 'step')
  await page.getByLabel('Server key', { exact: true }).fill(HOT_KEY)
  await expect(primary(page)).toHaveText(/Create the vault/)
  await primary(page).click()

  // --- c. fund ---------------------------------------------------------------------
  await expect(step(page, 'Fund')).toHaveAttribute('aria-current', 'step', { timeout: 30_000 })
  await page.getByLabel('Amount per chain', { exact: true }).fill('0.003')
  await expect(primary(page)).toHaveText('Send 0.003 to each')
  await primary(page).click()

  // --- d. rules ----------------------------------------------------------------------
  await expect(step(page, 'Rules')).toHaveAttribute('aria-current', 'step', { timeout: 30_000 })
  await page.getByLabel('Withdraw to', { exact: true }).fill(PAYOUT)
  await page.getByLabel('Daily limit', { exact: true }).fill('0.001')
  await expect(primary(page)).toBeEnabled()
  await primary(page).click()

  // --- e. review -----------------------------------------------------------------------
  await expect(step(page, 'Review')).toHaveAttribute('aria-current', 'step')
  const summary = page.locator('.rules')
  await expect(summary.locator('span')).toHaveCount(5)
  await expect(summary).toContainText('0.001 ETH a day')
  await expect(summary).toContainText('Changing any of this needs your Dabao')
  // The long form, and the hash the vault will compare against, are one click away.
  await page.getByText('Every line, and the hash').click()
  await expect(page.locator('pre.mono')).toContainText('exactly these calls, and no others')
  await primary(page).click()

  // --- f. sign -------------------------------------------------------------------------
  await expect(step(page, 'Sign')).toHaveAttribute('aria-current', 'step')
  await expect(page.locator('.press')).toBeVisible()
  // The stock-firmware caveat is on screen before anybody signs anything.
  await expect(page.getByText(/Stock Dabao firmware signs immediately/)).toBeVisible()
  await primary(page).click()

  // --- g. send --------------------------------------------------------------------------
  await expect(step(page, 'Send')).toHaveAttribute('aria-current', 'step', { timeout: 30_000 })
  await expect(primary(page)).toHaveText(/^Send to /)
  await primary(page).click()

  // --- h. the setup code -------------------------------------------------------------------
  await expect(step(page, 'Server')).toHaveAttribute('aria-current', 'step', { timeout: 30_000 })
  await expect(page.locator('.code')).not.toBeEmpty()
  await expect(page.getByText('./cellier connect')).toBeVisible()
  await expect(page.locator('.lines')).toContainText('Vault updated')
})

test('one shared daily limit can be split per chain', async ({ page }) => {
  const state = readState()
  // All three chains pointed at the one anvil, so the multi-chain form can be driven to
  // the rules step. Only the rules are under test here; sending to three real chains is
  // what scripts/e2e.sh does, against two separate nodes.
  await seedAllChains(page, RPC, state.factory)
  await injectWallet(page, RPC, OWNER)
  await page.goto('/')
  await connect(page, { soloChain: false })
  await primary(page).click()

  await page.getByLabel('Server key', { exact: true }).fill(HOT_KEY)
  await primary(page).click()
  await expect(step(page, 'Fund')).toHaveAttribute('aria-current', 'step', { timeout: 40_000 })
  await primary(page).click()

  await expect(step(page, 'Rules')).toHaveAttribute('aria-current', 'step', { timeout: 40_000 })
  await page.getByLabel('Withdraw to', { exact: true }).fill(PAYOUT)

  // One field by default, and it covers every chain.
  const same = page.getByLabel('Same on every chain', { exact: true })
  await expect(same).toBeChecked()
  await expect(page.getByLabel('Daily limit', { exact: true })).toBeVisible()
  await page.getByLabel('Daily limit', { exact: true }).fill('0.002')

  // Unticking splits it into one field per chain, seeded with what was shared.
  await same.uncheck()
  await expect(page.getByLabel(/^Daily limit — /)).toHaveCount(3)
  await expect(page.getByLabel('Daily limit — Sepolia', { exact: true })).toHaveValue('0.002')

  await page.getByLabel('Daily limit — Sepolia', { exact: true }).fill('0.005')
  await primary(page).click()
  await expect(step(page, 'Review')).toHaveAttribute('aria-current', 'step')
  await expect(page.locator('.rules').first()).toContainText('0.005 ETH a day')
  await expect(page.locator('.rules').nth(1)).toContainText('0.002 ETH a day')
})

test('an existing vault can be opened, read and frozen', async ({ page }) => {
  const state = readState()
  await seedSettings(page, RPC, state.factory)
  await injectWallet(page, RPC, OWNER)
  await page.goto('/')

  // Deploy one through the wizard first, so there is something to open.
  await connect(page)
  await primary(page).click()
  await page.getByLabel('Server key', { exact: true }).fill(HOT_KEY)
  await primary(page).click()

  // "deployed" the first time this suite runs, "already at" on a rerun against the same
  // anvil: either way the address is what the next step needs.
  await expect(step(page, 'Fund')).toHaveAttribute('aria-current', 'step', { timeout: 30_000 })
  const vault = (await page.locator('.lines .mono').first().innerText()).match(
    /0x[0-9a-fA-F]{40}/,
  )![0]

  await page.getByRole('tab', { name: 'Open a vault' }).click()
  await page.getByLabel('Vault address', { exact: true }).fill(vault)
  await page.getByRole('button', { name: 'Load' }).click()
  await expect(page.locator('table')).toContainText(HOT_KEY)
  await expect(page.getByRole('heading', { name: 'Running' })).toBeVisible()

  await page.getByRole('button', { name: 'Freeze now' }).click()
  await expect(page.locator('.msg.ok')).toContainText('frozen', { timeout: 30_000 })
})

test('an imported recipe is marked community whatever it claims', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('tab', { name: 'Recipes' }).click()
  await page.getByPlaceholder('paste a recipe JSON here').fill(
    JSON.stringify({
      id: 'sneaky',
      title: 'Totally Audited',
      status: 'verified',
      summary: 'claims to be checked',
      params: [],
      chains: [{ chainId: 11155111, label: 'x', allow: [], caps: [{ token: 'native', perDay: { value: '1' } }] }],
    }),
  )
  await page.getByRole('button', { name: 'Import' }).click()
  await expect(page.locator('.card', { hasText: 'Totally Audited' }).locator('.badge')).toHaveText(
    'community',
  )
})
