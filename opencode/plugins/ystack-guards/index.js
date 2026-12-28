// ystack-guards for OpenCode: push-guard and package-bouncer, run before each shell command. They are the
// scripts the Antigravity, Devin and Codex plugins ship, called in process. OpenCode 2 reads `id` and
// `setup`; OpenCode 1 (1.18.29 or later) reads `server`. Throwing stops the command, and the agent gets the
// message. No dependencies.
import { decide as bouncer } from './scripts/package-bouncer.mjs'
import { decide as pushGuard } from './scripts/push-guard.mjs'

const GUARDS = [
  ['push-guard', pushGuard],
  ['package-bouncer', bouncer],
]
const SHELL_TOOLS = new Set(['bash', 'shell'])
const BUDGET_MS = 20_000

const log = msg => {
  try {
    process.stderr.write(`[ystack-guards] ${msg}\n`)
  } catch {}
}

function within(ms, promise) {
  let timer
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms)
  })
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}

/**
 * Why this shell command must not run, or undefined. A guard that crashes or runs out of time has no
 * objection. A hook can't put a question to the user here, so an "ask" stops the command too and has the
 * agent ask.
 */
export async function objection(command, cwd, { guards = GUARDS, budgetMs = BUDGET_MS } = {}) {
  if (typeof command !== 'string' || !command.trim()) return undefined
  const input = { tool_name: 'shell_command', tool_input: { command, cwd } }
  for (const [name, decide] of guards) {
    let answer
    try {
      answer = await within(budgetMs, Promise.resolve().then(() => decide(input)))
    } catch (err) {
      log(`${name} let a command through: ${err?.message ?? err}`)
      continue
    }
    if (answer?.decision === 'deny') return answer.reason
    if (answer?.decision === 'ask') return `${answer.reason}\n\nAsk the user before going further. If they want it, they run the command themselves.`
  }
  return undefined
}

async function guard(tool, args, directory) {
  if (!SHELL_TOOLS.has(tool)) return
  const why = await objection(args?.command, args?.workdir ?? args?.cwd ?? directory)
  if (why) throw new Error(why)
}

export default {
  id: 'ystack-guards',
  async setup(ctx) {
    await ctx.tool.hook('execute.before', event => guard(event.tool, event.input, ctx.location.directory))
  },
  async server({ directory }) {
    return { 'tool.execute.before': (input, output) => guard(input.tool, output.args, directory) }
  },
}
