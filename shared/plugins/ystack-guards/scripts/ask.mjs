// Puts one shell command to push-guard and package-bouncer and gives back one answer. OpenClaw's plugin imports
// `check`; Grok Build starts this file as a hook; Hermes' plugin starts it with {"command", "cwd"} on stdin.
// The guards are the scripts every other agent's plugin ships.
import { isMain, log } from './lib.mjs'
import { decide as bouncer } from './package-bouncer.mjs'
import { decide as pushGuard } from './push-guard.mjs'

const GUARDS = [
  ['push-guard', pushGuard],
  ['package-bouncer', bouncer],
]
const BUDGET_MS = 20_000

function within(ms, promise) {
  let timer
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms)
  })
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}

/**
 * `{ decision: 'deny' | 'ask', reason }` for a command that must not run as it is, or undefined. A deny from either
 * guard wins over an ask. A guard that crashes or runs out of time has no objection, and says so on stderr.
 */
export async function check(command, cwd, { guards = GUARDS, budgetMs = BUDGET_MS } = {}) {
  if (typeof command !== 'string' || !command.trim()) return undefined
  const input = { tool_name: 'shell_command', tool_input: { command, cwd } }
  let question
  for (const [name, decide] of guards) {
    let answer
    try {
      answer = await within(budgetMs, Promise.resolve().then(() => decide(input)))
    } catch (err) {
      log(name, `let a command through: ${err?.message ?? err}`)
      continue
    }
    if (answer?.decision === 'deny') return { decision: 'deny', reason: answer.reason }
    if (answer?.decision === 'ask') question ??= { decision: 'ask', reason: answer.reason }
  }
  return question
}

/** The command and folder on stdin: Grok Build's hook input, or `{ command, cwd }` as it is. */
export function commandOf(input) {
  return [(input?.tool_input ?? input)?.command, typeof input?.cwd === 'string' && input.cwd ? input.cwd : process.cwd()]
}

if (isMain(import.meta.url)) {
  let text = ''
  for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk
  let answer
  try {
    answer = await check(...commandOf(JSON.parse(text)))
  } catch (err) {
    log('ask', `let a command through: ${err?.message ?? err}`)
  }
  process.stdout.write(JSON.stringify(answer ?? {}), () => process.exit(0))
}
