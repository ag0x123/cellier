import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { readState, RPC } from './anvil.js'

const HOT_KEY = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'
const PAYOUT = '0x90F79bf6EB2c4f870365E785982E1f101E93b906'
const OWNER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const DEV_KEY = `0x${'42'.repeat(32)}`

/**
 * A minimal EIP-1193 provider over the anvil RPC.
 *
 * anvil's accounts are unlocked, so `eth_sendTransaction` can go straight to the node with
 * `from` set — which is exactly what a wallet would do after the user approved it. This
 * stands in for MetaMask; it is not pretending to be one.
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
    ({ rpc, factory }) => {
      localStorage.setItem(
        'cellier.settings.v1',
        JSON.stringify([{ chainId: 10200, label: 'local anvil', rpc, factory }]),
      )
    },
    { rpc, factory },
  )
}

test('the page comes up and puts the checked recipes first', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Cellier', level: 1 })).toBeVisible()
  await expect(page.locator('.chip', { hasText: 'wallet not connected' })).toBeVisible()

  const badges = page.locator('.recipe .badge')
  await expect(badges.first()).toHaveText('verified')
  await expect(page.locator('.recipe', { hasText: 'Swarm gateway' })).toBeVisible()
})

test('a community recipe is called out before anything is signed', async ({ page }) => {
  await page.goto('/')
  await page.locator('.recipe', { hasText: 'Payroll' }).click()
  await expect(page.locator('.card.warn')).toContainText('Nobody has checked this one')
})

test('the whole flow, from recipe to setup code, against a live chain', async ({ page }) => {
  const state = readState()
  await seedSettings(page, RPC, state.factory)
  await injectWallet(page, RPC, OWNER)
  await page.goto('/')

  // The dev signer, which the UI marks as a key in the page rather than a device.
  await page.getByText('Developer: sign with a key in this page instead').click()
  await page.getByPlaceholder('0x… 32-byte dev key').fill(DEV_KEY)
  await page.getByRole('button', { name: 'Use software Dabao (DEV)' }).click()
  await expect(page.locator('.chip.dev')).toContainText('DEV key')

  await page.getByRole('button', { name: 'Connect wallet' }).click()
  await expect(page.locator('.chip.on').first()).toContainText('wallet')

  await page.locator('.recipe', { hasText: 'Swarm gateway' }).click()

  // Only the Gnosis side of this recipe, so the test has one chain to drive.
  await page.locator('label', { hasText: 'Base Sepolia' }).locator('input').uncheck()

  await page.getByLabel('Server hot key', { exact: true }).fill(HOT_KEY)
  await page.getByLabel('Payout address', { exact: true }).fill(PAYOUT)
  await page.getByLabel('PostageStamp contract — chain 10200', { exact: true }).fill(state.postage)
  await page.getByLabel('xBZZ — chain 10200', { exact: true }).fill(state.token)

  // The summary is the thing a person reads before signing, so it is what is asserted.
  const summary = page.locator('.summary')
  await expect(summary).toContainText('exactly these calls, and no others')
  await expect(summary).toContainText('0.05 xDAI')
  await expect(summary).toContainText('Changing any of this needs your Dabao')
  await expect(page.locator('.card', { hasText: 'Chain 10200' })).toContainText(
    'signed by a key in this page',
  )

  await page.getByRole('button', { name: 'Deploy vault on 10200' }).click()
  await expect(page.locator('.card', { hasText: 'Chain 10200' }).locator('.ok').first()).toContainText(
    'vault 0x',
    { timeout: 30_000 },
  )

  await page.getByRole('button', { name: 'Sign policy for 10200' }).click()
  await expect(page.locator('p.ok', { hasText: 'signed policy' })).toBeVisible({ timeout: 30_000 })

  await page.getByRole('button', { name: 'Set policy on 10200' }).click()
  await expect(page.locator('p.ok', { hasText: 'policy set on 10200' })).toBeVisible({ timeout: 30_000 })

  // The end of the flow: the string the server is given.
  const code = page.locator('.card', { hasText: 'Setup code' })
  await expect(code).toBeVisible()
  await expect(code.locator('.mono')).not.toBeEmpty()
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
      chains: [{ chainId: 10200, label: 'x', allow: [], caps: [{ token: 'native', perDay: { value: '1' } }] }],
    }),
  )
  await page.getByRole('button', { name: 'Import' }).click()
  await expect(page.locator('.card', { hasText: 'Totally Audited' }).locator('.badge')).toHaveText(
    'community',
  )
})
