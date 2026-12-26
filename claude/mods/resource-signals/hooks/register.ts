import type { EngineInterface, Register } from 'claude-code'

import { AGAIN_MS, CHECK_FAILED, checkArgv, isStartFailure, memoryWarning, readCheck } from './memory.ts'
import { Fill, type Limit, isOpenEnded, lateLine, stepOf } from './left.ts'
import { type Unlanded, hoursUnlanded, isLanding, worked } from './run.ts'
import { isDue, leftLine, parseDeadline, signalLine } from './signal.ts'

// Shows Claude the clock, the deadline, the context fill and how long nothing has landed. Hidden limits
// make a model start work it can't finish or stop with time left; a visible, real limit lets it plan.
// Nothing here enforces anything: hard limits stay where they are, as backstops.

let isEnabled = true
let everyMinutes = 10
let deadlineMinutes = 0
let showContext = true
let showLanded = true
let tokensLeft = false
let tokensLeftLate = false
let askDeadline = false
let lowMemoryGB = 6 // 0: no memory checks

let deadline: number | undefined
let deadlineSource = ''
const lastAt = new Map<string, number>() // loop ('main' or a subagent id) -> when it last got the line
const agentStart = new Map<string, number>() // subagent id -> its first turn

// Prompts a person or a program sent as the task, not the engine's own messages.
const TASK_ORIGINS = new Set(['composer', 'bridge', 'sdk', 'scheduled-trigger'])

let unlanded: Unlanded = { activeMs: 0, edits: 0 } // main conversation only
let lastCallAt: number | undefined
let toldHours = 0

let limit: (Limit & { window: number }) | undefined // asked for once per window size
let toldStep = 0
const REPLY_ROOM = 20_000
const fill = new Fill()
let hasAsked = false

let memoryAt: number | undefined // when memory was last checked
let memoryNote: string | undefined // what Claude has yet to read about it

/**
 * One look at Windows' memory: once after a session opens, then only when something failed to start. Never on a
 * timer, so the check can't become the load it looks for.
 */
async function checkMemory($: EngineInterface, isAfterFailure: boolean): Promise<void> {
  if (!isEnabled || lowMemoryGB <= 0) return
  const now = await $.clock.now()
  if (memoryAt !== undefined && now - memoryAt < AGAIN_MS) return
  memoryAt = now
  if ((await $.session.info()).platform !== 'windows') return
  const root = (await $.env.get('SystemRoot')) || undefined
  const ran = await $.process.run(checkArgv(lowMemoryGB, root), { timeoutMs: 20_000 }).catch(() => undefined)
  const memory = ran && readCheck(ran.stdout)
  const warning = memory ? memoryWarning(memory, lowMemoryGB) : isAfterFailure ? CHECK_FAILED : undefined
  if (!warning) return
  memoryNote = warning.claude
  $.ui.toast(warning.person, { timeoutMs: 15_000 })
}

/** The late counter: nothing until the context passes 60% of its limit, then one line per step. */
async function roomLeft($: EngineInterface, context: { tokens?: number; window: number } | undefined): Promise<string | undefined> {
  if (context?.tokens === undefined || context.window <= 0) return undefined
  if (limit?.window !== context.window) {
    if (context.tokens < 20_000) return undefined
    const parts = (await $.session.usage({ breakdown: 'summary' })).context.breakdown // counted on this machine, no request
    const at = parts?.isAutoCompactEnabled ? parts.autoCompactThreshold : undefined
    // With compaction off, Claude Code still keeps about 20k for the reply: a 200k window stops at about 180k.
    limit = { at: Math.min(at ?? Infinity, parts?.rawMaxTokens ?? Infinity, context.window - REPLY_ROOM), isCompacted: at !== undefined, window: context.window }
  }
  const step = stepOf(context.tokens, limit)
  const isNews = step > toldStep
  toldStep = step
  return isNews ? lateLine(context.tokens, limit, step) : undefined
}

function takeMemoryNote(): string[] {
  const note = memoryNote
  memoryNote = undefined
  return note === undefined ? [] : [note]
}

async function line($: EngineInterface, loop: string, now: number): Promise<string> {
  const usage = await $.session.usage().catch(() => undefined)
  const isSubagent = loop !== 'main'
  const hours = showLanded && !isSubagent ? hoursUnlanded(unlanded) : 0
  const isNews = hours > toldHours
  if (isNews) toldHours = hours
  return signalLine({
    now,
    startedAt: isSubagent ? (agentStart.get(loop) ?? now) : (usage?.startedAt ?? now),
    isSubagent,
    ...(deadline !== undefined ? { deadline } : {}),
    ...(showContext && !isSubagent && usage ? { context: usage.context } : {}),
    ...(isNews ? { unlanded } : {}),
  })
}

function describe(now: number): string {
  if (deadline === undefined) return 'resource-signals: no deadline. Set one with /deadline 45m, /deadline 2h, /deadline 17:30.'
  const left = Math.round((deadline - now) / 60_000)
  const at = new Date(deadline).toTimeString().slice(0, 5)
  return `resource-signals: deadline ${at} (${left >= 0 ? `${left} min left` : `passed ${-left} min ago`}), from ${deadlineSource}. /deadline off clears it.`
}

export const register: Register = (on, options) => {
  isEnabled = options.enabled !== false
  if (typeof options.everyMinutes === 'number' && options.everyMinutes > 0) everyMinutes = options.everyMinutes
  if (typeof options.deadlineMinutes === 'number' && options.deadlineMinutes > 0) deadlineMinutes = options.deadlineMinutes
  if (options.showContext === false) showContext = false
  if (options.showLanded === false) showLanded = false
  if (options.tokensLeft === true) tokensLeft = true
  if (options.tokensLeftLate === true) tokensLeftLate = true
  if (options.askDeadline === true) askDeadline = true
  if (typeof options.lowMemoryGB === 'number' && options.lowMemoryGB >= 0) lowMemoryGB = options.lowMemoryGB

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({ name: 'deadline', description: 'resource-signals: show or set the deadline Claude plans around', argumentHint: '[45m | 2h | 17:30 | off]' })
    const now = await $.clock.now()
    const env = await $.env.get('CLAUDE_DEADLINE').catch(() => undefined)
    const fromEnv = typeof env === 'string' && env.trim() !== '' ? parseDeadline(env, now) : undefined
    if (typeof fromEnv === 'number') {
      deadline = fromEnv
      deadlineSource = 'CLAUDE_DEADLINE'
    } else if (deadlineMinutes > 0) {
      const usage = await $.session.usage().catch(() => undefined)
      deadline = (usage?.startedAt ?? now) + deadlineMinutes * 60_000
      deadlineSource = 'the deadlineMinutes setting'
    }
    // After the opening rush of hooks and servers, and only where a person can act on it.
    if (e.isInteractive) $.clock.after(20_000, () => void checkMemory($, false).catch(() => {}))
    return started
  })

  // A settings hook that failed: the row Claude Code keeps for it.
  on('session.append', { door: 'hook-context' }, ($, e, next) => {
    if (e.message.name === 'hook_non_blocking_error') void checkMemory($, true).catch(() => {})
    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'deadline' }, async ($, e) => {
    const now = await $.clock.now()
    const arg = e.args.trim()
    if (arg === '') return { text: describe(now) }
    const at = parseDeadline(arg, now)
    if (at === undefined) return { text: `resource-signals: couldn't read "${arg}". Try 45m, 2h, 1h30m, 17:30 or off.` }
    deadline = at ?? undefined
    deadlineSource = '/deadline'
    lastAt.clear() // the next prompt or tool result carries the new deadline
    return { text: describe(now) }
  })

  // With each task prompt: one line of facts.
  on('prompt.submit', async ($, e, next) => {
    if (!isEnabled || e.isMeta || e.command !== undefined || !TASK_ORIGINS.has(e.origin.kind)) return next(e)
    const now = await $.clock.now()
    lastAt.set('main', now)
    if (askDeadline && !hasAsked && deadline === undefined && e.origin.kind !== 'sdk' && isOpenEnded(e.text)) {
      hasAsked = true
      $.ui.toast('This could run long. /deadline 2h (or 17:30) lets Claude plan the time; without one it works until it is done.', { timeoutMs: 12_000 })
    }
    return next({ ...e, context: [...(e.context ?? []), await line($, 'main', now), ...takeMemoryNote()] })
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined && !agentStart.has(e.agentId)) agentStart.set(e.agentId, await $.clock.now())
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) {
      agentStart.delete(e.agentId)
      lastAt.delete(e.agentId)
    }
    return next(e)
  })

  // During a long turn: the line again on a tool result, every few minutes. Subagents get it only
  // when there is a deadline to plan around.
  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (!isEnabled || ran.deny !== undefined) return ran
    const loop = e.agentId ?? 'main'
    const now = await $.clock.now()
    if (loop === 'main') {
      const isOk = ran.isError !== true && !/^Exit code [1-9]/.test(ran.text ?? '')
      unlanded = { ...unlanded, activeMs: worked(unlanded.activeMs, lastCallAt, now) }
      lastCallAt = now
      if (isOk && (e.tool === 'Bash' || e.tool === 'PowerShell') && isLanding(e.command)) {
        unlanded = { activeMs: 0, edits: 0 }
        toldHours = 0
      } else if (isOk && (e.tool === 'Edit' || e.tool === 'Write' || e.tool === 'NotebookEdit')) unlanded = { ...unlanded, edits: unlanded.edits + 1 }
    }

    if ((ran.isError === true || /^Exit code [1-9]/.test(ran.text ?? '')) && isStartFailure(ran.text ?? '')) await checkMemory($, true).catch(() => {})

    const extra: string[] = loop === 'main' ? takeMemoryNote() : []
    if ((tokensLeft || tokensLeftLate) && loop === 'main') {
      const said = (await $.session.usage().catch(() => undefined))?.context
      const context = said?.tokens === undefined ? said : { window: said.window, tokens: fill.now(said.tokens, (ran.text ?? '').length, e.tool) }
      const left = tokensLeft ? leftLine(context) : await roomLeft($, context).catch(() => undefined)
      if (left !== undefined) extra.push(left)
    }
    if ((loop === 'main' || deadline !== undefined) && isDue(lastAt.get(loop), now, everyMinutes, deadline)) {
      lastAt.set(loop, now)
      extra.push(await line($, loop, now))
    }
    return extra.length > 0 ? { ...ran, context: [...(ran.context ?? []), ...extra] } : ran
  }).catch(($, e, next) => next(e))
}
