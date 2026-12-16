import { readState, clearState } from './anvil.js'

export default function globalTeardown(): void {
  try {
    process.kill(readState().pid)
  } catch {
    /* already gone */
  }
  clearState()
}
