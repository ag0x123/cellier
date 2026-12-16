import { defineConfig } from '@playwright/test'

/**
 * Drives the real UI in a real browser against a real chain.
 *
 * `globalSetup` starts one anvil and deploys the factory on it; the test then does what an
 * operator does — pick a recipe, fill in the addresses, read the summary, deploy, sign,
 * set the policy — and ends with the setup code the server would be given.
 *
 * The Dabao is the software one: WebHID cannot be driven from a test, and there is no
 * board to drive. That boundary is the point of `local/test/dabao.test.ts`, which pins the
 * wire format the hardware path uses.
 */
export default defineConfig({
  testDir: './e2e-ui',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  globalSetup: './e2e-ui/setup.ts',
  globalTeardown: './e2e-ui/teardown.ts',
  use: {
    baseURL: 'http://127.0.0.1:4848',
    headless: true,
  },
  webServer: {
    command: 'npx vite --port 4848 --strictPort',
    url: 'http://127.0.0.1:4848',
    reuseExistingServer: true,
    timeout: 60_000,
  },
})
