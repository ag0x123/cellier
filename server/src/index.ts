#!/usr/bin/env node
import { init, connect, status, exec, swarmTopup, rotate, Args, CommandError } from './commands.js'
import { startApi } from './api.js'

const USAGE = `cellier — a server key that can only spend inside the rules

  cellier init                       make the hot key, print its address
  cellier connect <code>             adopt the setup code from the local UI
  cellier status [--chain N]         what is left to spend today
  cellier exec --chain N --to 0x… --data 0x… [--value wei] [--dry-run]
  cellier swarm-topup <batchId> <amount> [--chain N] [--dry-run]
  cellier rotate [--finish]          stage a new hot key, then promote it
  cellier serve [--port 4849]        loopback API for apps on this box

The private key never leaves ~/.cellier/key and is never printed.
`

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv
  const args = new Args(rest)

  switch (command) {
    case 'init':
      return say(await init())
    case 'connect':
      return say(await connect(args.positional[0] ?? ''))
    case 'status':
      return say(await status(args))
    case 'exec':
      return say(await exec(args))
    case 'swarm-topup':
      return say(await swarmTopup(args))
    case 'rotate':
      return say(await rotate(args))
    case 'serve': {
      const port = args.number('port') ?? 4849
      startApi(port)
      process.stdout.write(`listening on http://127.0.0.1:${port} (loopback only)\n`)
      return -1 // keep running
    }
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      process.stdout.write(USAGE)
      return 0
    default:
      process.stderr.write(`cellier: unknown command "${command}"\n\n${USAGE}`)
      return 2
  }
}

function say(lines: string[]): number {
  process.stdout.write(`${lines.join('\n')}\n`)
  return 0
}

const code = await main(process.argv.slice(2)).catch((e: unknown) => {
  // A CommandError is something the operator can act on, so it prints as a sentence. Any
  // other error keeps its stack, because then it is ours.
  if (e instanceof CommandError || (e as Error)?.name?.endsWith('Error')) {
    process.stderr.write(`cellier: ${(e as Error).message}\n`)
    return 1
  }
  throw e
})

if (code >= 0) process.exit(code)
