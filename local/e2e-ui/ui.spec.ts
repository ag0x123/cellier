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

const step = (page: Page, name: string) => page.locator('.steps li', { hasText: name })

test('the page comes up with the beta pill and the first step', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: /Cellier/, level: 1 })).toBeVisible()
  await expect(page.locator('.pill')).toHaveText('BETA')
  await expect(step(page, 'Connect')).toHaveAttribute('aria-current', 'step')
  await expect(page.locator('.chip', { hasText: 'wallet not connected' })).toBeVisible()
})

test('the wizard will not advance until each step is actually done', async ({ page }) => {
  // The guard is the whole point of a one-step-at-a-time flow: it should not be possible
  // to arrive at "sign" with nothing to sign.
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled()
  await expect(page.getByText('Connect a wallet to continue.')).toBeVisible()
})

test('a–h: wallet, vault, fund, rules, review, sign, send, setup code', async ({ page }) => {
  const state = readState()
  await seedSettings(page, RPC, state.factory)
  await injectWallet(page, RPC, OWNER)
  page.on('pageerror', (e) => console.log('PAGEERROR:', e.message))
  await page.goto('/')

  // --- a. connect ------------------------------------------------------------------
  await page.getByRole('button', { name: 'Connect wallet' }).click()
  await expect(page.locator('.chip.on').first()).toContainText('wallet')

  await page.getByText('Developer: sign with a key in this page instead').click()
  await page.getByPlaceholder('0x… 32-byte dev key').fill(DEV_KEY)
  await page.getByRole('button', { name: 'Use software Dabao (DEV)' }).click()
  await expect(page.locator('.chip.dev')).toContainText('DEV key')

  // Sepolia only: one chain is the one-leaf case, which must be the same code path.
  for (const name of ['Base Sepolia', 'Arbitrum Sepolia']) {
    const box = page.locator('label', { hasText: name }).locator('input')
    if (await box.isChecked()) await box.uncheck()
  }
  await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled()
  await page.getByRole('button', { name: 'Next' }).click()

  // --- b. the vault ----------------------------------------------------------------
  await expect(step(page, 'Vault')).toHaveAttribute('aria-current', 'step')
  await page.getByLabel('Server hot key', { exact: true }).fill(HOT_KEY)
  await page.getByRole('button', { name: /^Deploy on / }).click()
  await expect(page.locator('p.ok', { hasText: /vault 0x|deployed 0x/ }).first()).toBeVisible({
    timeout: 30_000,
  })
  await page.getByRole('button', { name: 'Next' }).click()

  // --- c. fund ---------------------------------------------------------------------
  await expect(step(page, 'Fund')).toHaveAttribute('aria-current', 'step')
  await page.getByLabel('Amount per chain', { exact: true }).fill('0.003')
  await page.getByRole('button', { name: /^Send 0\.003$/ }).click()
  await expect(page.locator('p.ok', { hasText: 'funded' }).first()).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Next' }).click()

  // --- d. rules ----------------------------------------------------------------------
  await expect(step(page, 'Rules')).toHaveAttribute('aria-current', 'step')
  await page.getByLabel('Withdraw allowlist', { exact: true }).fill(PAYOUT)
  await page.getByLabel(/^Daily cap/).fill('0.001')
  await page.getByRole('button', { name: 'Next' }).click()

  // --- e. review -----------------------------------------------------------------------
  await expect(step(page, 'Review')).toHaveAttribute('aria-current', 'step')
  const summary = page.locator('.summary')
  await expect(summary).toContainText('exactly these calls, and no others')
  await expect(summary).toContainText('0.001 ETH')
  await expect(summary).toContainText('Changing any of this needs your Dabao')
  await page.getByRole('button', { name: 'Next' }).click()

  // --- f. sign -------------------------------------------------------------------------
  await expect(step(page, 'Sign')).toHaveAttribute('aria-current', 'step')
  await expect(page.locator('.press')).toBeVisible()
  // The stock-firmware caveat is on screen before anybody signs anything.
  await expect(page.getByText(/Stock Dabao firmware signs immediately/)).toBeVisible()
  await page.getByRole('button', { name: 'Sign the rules' }).click()
  await expect(page.locator('p.ok', { hasText: 'signed one root' }).first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Signed by a key in this page, not by the device.')).toBeVisible()
  await page.getByRole('button', { name: 'Next' }).click()

  // --- g. send --------------------------------------------------------------------------
  await expect(step(page, 'Send')).toHaveAttribute('aria-current', 'step')
  await page.getByRole('button', { name: /^Send to / }).click()
  await expect(page.locator('p.ok', { hasText: 'Vault updated' }).first()).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Next' }).click()

  // --- h. the setup code -------------------------------------------------------------------
  await expect(step(page, 'Server')).toHaveAttribute('aria-current', 'step')
  const code = page.locator('.step-body .mono').first()
  await expect(code).not.toBeEmpty()
  await expect(page.getByText('./cellier connect')).toBeVisible()
})

test('an existing vault can be opened, read and frozen', async ({ page }) => {
  const state = readState()
  await seedSettings(page, RPC, state.factory)
  await injectWallet(page, RPC, OWNER)
  await page.goto('/')

  // Deploy one through the wizard first, so there is something to open.
  await page.getByRole('button', { name: 'Connect wallet' }).click()
  await page.getByText('Developer: sign with a key in this page instead').click()
  await page.getByPlaceholder('0x… 32-byte dev key').fill(DEV_KEY)
  await page.getByRole('button', { name: 'Use software Dabao (DEV)' }).click()
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByLabel('Server hot key', { exact: true }).fill(HOT_KEY)
  await page.getByRole('button', { name: /^Deploy on / }).click()
  // "deployed" the first time this suite runs, "already at" on a rerun against the same
  // anvil: either way the address is what the next step needs.
  const deployed = page.locator('p.ok', { hasText: /vault 0x|deployed 0x|already at 0x/ }).first()
  await expect(deployed).toBeVisible({ timeout: 30_000 })
  const vault = (await deployed.innerText()).match(/0x[0-9a-fA-F]{40}/)![0]

  await page.getByRole('tab', { name: 'Open a vault' }).click()
  await page.getByLabel('Vault address', { exact: true }).fill(vault)
  await page.getByRole('button', { name: 'Load' }).click()
  await expect(page.locator('table')).toContainText(HOT_KEY)
  await expect(page.locator('table')).toContainText('no')

  await page.getByRole('button', { name: 'Freeze now' }).click()
  await expect(page.locator('p.ok', { hasText: 'frozen' }).first()).toBeVisible({ timeout: 30_000 })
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
