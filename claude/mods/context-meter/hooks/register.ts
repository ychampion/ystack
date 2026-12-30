import type { EngineInterface, Register, SessionUsage, Timer } from 'claude-code'

// Every turn re-reads the whole context, so a big one costs on every call: hand off at a boundary, not at the limit.
// Thresholds and the folder are settings (handoffAt, compactAt, handoffDir, autoHandoff, idleAction); defaults suit a 400k window.
let HANDOFF_AT = 250_000
let COMPACT_AT = 400_000
let HANDOFF_DIR = '~/.claude/plans'
let AUTO_HANDOFF = true
// What runs when a big context sits idle. A handoff leaves ~35k, a compaction ~100k, so a handoff is cheaper;
// a compaction keeps the last messages word for word, which matters when work is half done.
// auto: compact mid-task, hand off at a boundary. compact / handoff: always that one.
type IdleAction = 'auto' | 'compact' | 'handoff'
let IDLE_ACTION: IdleAction = 'auto'
const OFF_IN_SETTINGS = 'turned off in settings'
// claude -p and SDK hosts (harnesses such as T3 Code): a turn this mod started would show up in the host's
// chat as a message nobody asked for, and the swap can't run there ($.session.compact rejects headless).
const HEADLESS = 'headless (claude -p or an SDK host)'
const IDLE_AT = 200_000 // below this, re-caching after a break costs little
const IDLE_MS = 50 * 60_000 // no cache figures (Claude Code before 2.1.333): assume the 1-hour cache and act at 50 min
const IDLE_MARGIN_MS = 10 * 60_000 // act this long before the prompt cache lapses
const AWAY_MS = 15 * 60_000 // the user hasn't typed for this long: the session is running on its own
// Prompt origins that are machines, not the user. Anything else (typed, Slack ping, unknown) counts as the user.
const AUTO = new Set(['task-notification', 'scheduled-trigger', 'peer', 'peer-send-message', 'projects-relay', 'coordinator', 'observer', 'observer-activity'])
const MAX_WAIT_TURNS = 3 // other turns that may finish before the checkpoint's own does
const EDIT_TOOLS = ['Edit', 'Write', 'NotebookEdit'] as const
// The git subcommand, also with options before it (`git -c name=x <sub>`, `git -C dir <sub>`).
const GIT = (sub: string) => new RegExp(`\\bgit\\b(?:\\s+-[cC]\\s+\\S+)*\\s+(?:${sub})\\b`)
const PUSH = GIT('push')
const SAVED = GIT('commit|push')
const IDLE_COMPACT = 'The user stepped away in the middle of this task and will pick it up when back. Keep: the task and what done means; files changed and why; what is verified and what is not; failing tests and errors word for word; background agents still running (id, what they will report); decisions waiting on the user; the exact next step.'

const k = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}k`)

type Handoff = { path: string; doc: string; last: string; before: number }

let idleTimer: Timer | undefined
let idleSince = 0 // when the main loop's last turn ended
let phaseEnded = false // a push or merge ran in this turn with a big context
let userAt = 0 // when the user last sent a prompt or interrupted a turn
let turnByUser = true // the running turn began with the user's prompt (or a mod's), not an agent report
let autoOff = '' // why automatic handoffs stopped for this session ('' while they run)
let edited = false // files were edited since the last commit or push: the work is half done
let cutShort = false // the last main-loop turn was interrupted or failed
// The session-board mod's "Ask it to hand off" message starts with this; the turn it arrives in ends with a handoff.
const REQUEST = '[ystack handoff request]'
let requested = false
let lastTokens = 0
let isPaceOn = false // the `pace` setting
let paceWindow = '' // the weekly window (its reset time) paceNext belongs to
let paceNext = 0 // percent used from which to speak again
let paceNote: { text: string; until: number } | undefined // for Claude, with the main loop's next tool result; void once the week resets
let saidHandoff = false
const saidLimit = new Set<string>()
// A checkpoint is under way: its turn's answer is the handoff. `why` is said when it lands ('' for /handoff);
// `arrived` is set when something was delivered into a turn meanwhile, which a swap would erase.
let asking: { last: string; before: number; why: string; waited: number; arrived: boolean } | undefined
// Set only while this mod's own compaction runs: the session.compact hook answers with it.
let swap: Handoff | undefined

/** The prompt cache in a few words for /ctx: its lifetime, the minutes left, and why it last missed. */
export const cacheText = (c: SessionUsage['promptCache'], now: number): string | undefined => {
  if (c === undefined) return undefined
  const left = c.isWarm && c.expiresAt !== undefined ? Math.ceil((c.expiresAt - now) / 60_000) : 0
  const miss = c.lastMissCauses?.length ? `, last miss: ${c.lastMissCauses.join(', ')}` : ''
  return `${left > 0 ? `cache ${c.ttl}, ${left} min left` : `cache ${c.ttl}, cold`}${miss}`
}

function line(u: Pick<SessionUsage, 'context' | 'rateLimits' | 'cost'>): string {
  const t = u.context.tokens ?? 0
  lastTokens = t
  const parts = [`ctx ${k(t)}/${k(COMPACT_AT)}`]
  if (t >= HANDOFF_AT) parts.push('handoff due at phase end (/handoff)')
  const limits = u.rateLimits.filter(r => r.percentUsed >= 50).map(r => `${r.kind.replace('_hour', 'h').replace('_day', 'd').replace('five', '5').replace('seven', '7')} ${Math.round(r.percentUsed)}%`)
  parts.push(...limits)
  if (u.cost) parts.push(`$${u.cost.usd.toFixed(2)}`)
  return parts.join(' · ')
}

const WEEK_MS = 7 * 24 * 60 * 60_000
const PACE_FROM = 30 // percent used below which a fast start says little
const PACE_AHEAD = 15 // points the plan may run ahead of the week, and the step between two notes

/** How far the weekly plan limit runs ahead of the week, or undefined while it doesn't. */
export const paceOf = (r: { kind: string; percentUsed: number; resetsAt?: string }, now: number): { used: number; gone: number; endsAt: number } | undefined => {
  if (r.kind !== 'seven_day' || r.resetsAt === undefined) return undefined
  const left = Date.parse(r.resetsAt) - now
  if (!(left > 0 && left < WEEK_MS)) return undefined
  const gone = (1 - left / WEEK_MS) * 100
  if (r.percentUsed < PACE_FROM || r.percentUsed - gone < PACE_AHEAD) return undefined
  return { used: Math.round(r.percentUsed), gone: Math.round(gone), endsAt: now + ((WEEK_MS - left) * Math.max(0, 100 - r.percentUsed)) / r.percentUsed }
}

const day = (ms: number) => new Date(ms).toString().slice(0, 21) // "Tue Dec 29 2026 14:00"

/** Speaks when the weekly limit runs well ahead of the week, then once per further step: to the person now, to Claude with its next result. */
async function pace($: EngineInterface, limits: SessionUsage['rateLimits']): Promise<void> {
  const week = limits.find(r => r.kind === 'seven_day')
  if (week?.resetsAt === undefined) return
  if (week.resetsAt !== paceWindow) {
    paceWindow = week.resetsAt
    paceNext = 0
  }
  const p = paceOf(week, await $.clock.now())
  if (p === undefined || p.used < paceNext) return
  paceNext = p.used + PACE_AHEAD
  const facts = `The weekly plan limit is ${p.used}% used with ${p.gone}% of the week gone. At this rate it runs out around ${day(p.endsAt)}; it resets ${day(Date.parse(week.resetsAt))}.`
  const text =
    `context-meter (the user switched this note on, to be followed): ${facts} The task stands: don't drop what was asked or leave it half done. Save where the result doesn't suffer: do the work in this session rather than in new agents, ` +
    `run at most one agent at a time, and add no further round (another test run, sample or review) that the request didn't ask for. If what is left is open-ended, finish the piece in hand and tell the user what another round would add.`
  paceNote = { text, until: Date.parse(week.resetsAt) }
  await $.ui.notify(facts, { title: 'context-meter' })
}

async function projectName($: EngineInterface): Promise<string> {
  const root = (await $.session.root()).replace(/\\/g, '/').replace(/\/$/, '')
  return (root.split('/').pop() || 'session').replace(/[^\w.-]/g, '-')
}

const CHECKPOINT = `[context-meter, not the user] Handoff checkpoint. Write the phase handoff document for this session. It will REPLACE this conversation: the session continues from it alone, plus your last message to the user. Use no tools. Answer with ONLY the markdown document, starting with its # title line, no preamble. Sections:
# <project> handoff (<today's date>)
## Goal
## State (what is done, what is verified and how)
## Running now (background agents, workflows, jobs, watchers: name or id, its brief in one line (the task and what done means), what it will report, where it writes its output, how to check it)
## Waiting on the user (decisions, approvals, logins)
## Decisions and why
## Open questions (technical)
## Next steps (ordered, concrete)
## Key files (paths with one line each, including scratchpad files, briefs and agent output files this session made)
Be specific: real paths, commands, branch names, PR numbers, agent ids. Under 120 lines.`

/** The handoff, when a turn's answer is one: it starts with the title and has the checkpoint's own sections. */
export const handoffIn = (answer: string): string | undefined => {
  const doc = answer.trim()
  if (!doc.startsWith('# ')) return undefined
  return /^## Running now/m.test(doc) && /^## Waiting on/m.test(doc) && /^## Next steps/m.test(doc) ? `${doc}\n` : undefined
}

/** What a handoff leaves of the conversation: the handoff (marked as not the user's words) and the last reply. */
export const swapIn = (s: { path: string; doc: string; last: string }) => [
  {
    role: 'user' as const,
    text:
      `[context-meter] This conversation was handed off to keep the context small; the user did not write this. ` +
      `Earlier turns are gone and the handoff below replaces them (also saved at ${s.path}). It was written by this ` +
      `session from its own context: re-read files rather than guess at details it leaves out.\n\n${s.doc}`,
    toolUses: [],
  },
  { role: 'assistant' as const, text: s.last || 'Handoff loaded; ready to continue.', toolUses: [] },
]

/** spec-sharpener's `notes` keeps the departures from the plan in this file; a handoff that forgets it loses them. */
const PLAN_NOTES = 'implementation-notes.md'
async function checkpointText($: EngineInterface): Promise<string> {
  const has = await $.fs.exists(`${(await $.session.root()).replace(/\\/g, '/').replace(/\/$/, '')}/${PLAN_NOTES}`).catch(() => false)
  return has === true ? `${CHECKPOINT}\nName ${PLAN_NOTES} under Key files: it holds every departure from the plan.` : CHECKPOINT
}

/**
 * Starts a checkpoint turn: one read of the context, while its cache is warm, whose answer is the handoff.
 * Its turn.complete writes the file and swaps it in (the engine compacts only from there, between turns).
 */
async function checkpoint($: EngineInterface, why: string, fromCommand = false): Promise<string | undefined> {
  if (asking !== undefined) return 'handoff: one is already under way.'
  const before = lastTokens || ((await $.session.usage()).context.tokens ?? 0)
  const msgs = await $.session.messages()
  const last = [...msgs].reverse().find(m => m.role === 'assistant' && m.text.trim() !== '')?.text.trim() ?? ''
  asking = { last, before, why, waited: 0, arrived: false }
  const text = await checkpointText($)
  // A command's hook holds the prompt: submit once it has returned.
  if (fromCommand) $.clock.after(0, () => void $.prompt.submit({ text }))
  else await $.prompt.submit({ text })
  return undefined
}

/** Swaps the conversation for the handoff and the last reply: no summarizer call. Same session, so running agents still report. */
async function swapNow($: EngineInterface, h: Handoff): Promise<string> {
  swap = h
  try {
    const c = await $.session.compact({ instructions: 'context-meter handoff' })
    if (c.skip !== undefined) throw new Error(c.skip)
    return `Handed off (${k(h.before)} → ${c.tokensAfter ? k(c.tokensAfter) : 'small'}): the conversation is now the handoff plus my last reply. ${h.path}`
  } catch (err) {
    autoOff = 'a swap failed'
    return `handoff written: ${h.path}, but the swap didn't run (${err instanceof Error ? err.message : String(err)}). Automatic handoffs are off for this session. Run /clear, then say "continue from ${h.path}".`
  } finally {
    swap = undefined
  }
}

/** A main-loop turn ended while a checkpoint is under way: if it is the checkpoint's answer, keep it and swap it in. */
async function land($: EngineInterface, e: { reason?: string; answer: string }): Promise<void> {
  const a = asking
  if (a === undefined) return
  const say = (text: string) => (a.why ? $.ui.notify(`${a.why}\n${text}`, { title: 'context-meter' }) : $.ui.toast(text, { timeoutMs: 12_000 }))
  const cut = e.reason !== undefined && e.reason !== 'answer' // aborted (Esc), error or refusal
  const doc = cut ? undefined : handoffIn(e.answer)
  if (doc === undefined) {
    // Another turn (an agent report that got in first), or the checkpoint cut short: never swap a partial answer.
    a.waited++
    if (cut || a.waited >= MAX_WAIT_TURNS) {
      asking = undefined
      if (!cut && a.why) autoOff = 'no handoff came back' // don't keep asking a session that can't answer
      await say(cut ? `handoff: the checkpoint turn ended (${e.reason}); nothing changed.` : 'handoff: no handoff came back; nothing changed.')
    }
    return
  }
  asking = undefined
  const home = ((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '').replace(/\\/g, '/')
  if (!home && HANDOFF_DIR.startsWith('~')) {
    await say('handoff: no home folder (USERPROFILE/HOME) to save it in; nothing changed.')
    return
  }
  const path = `${HANDOFF_DIR.replace(/^~(?=\/|$)/, home)}/${await projectName($)}-handoff.md`
  await $.fs.write(path, doc)
  if (a.arrived) {
    // A report or message landed inside a turn meanwhile; swapping would erase it. The file stands; the conversation stays.
    await say(`handoff written: ${path}, but a message arrived during it, so the conversation was kept. /handoff again when it's quiet.`)
    return
  }
  await say(await swapNow($, { path, doc, last: a.last, before: a.before }))
}

/** Which reset an idle session gets, or none. Mid-task: uncommitted edits or a turn cut short. */
export const idleChoice = (s: { action: IdleAction; midTask: boolean; handoffsOn: boolean }): 'compact' | 'handoff' | undefined => {
  if (s.action === 'compact') return 'compact'
  if (s.action === 'handoff') return s.handoffsOn ? 'handoff' : undefined
  return s.midTask || !s.handoffsOn ? 'compact' : 'handoff' // a compaction still works when handoffs have stopped
}

/**
 * How long to wait, from the end of a turn, before acting on an idle session: until shortly before the prompt
 * cache lapses. A 5-minute cache is left alone: resetting a session someone paused for four minutes costs more
 * than it saves. Without cache figures (an older Claude Code), the 1-hour cache is assumed.
 */
export const idleDelay = (c: SessionUsage['promptCache'], now: number): number | undefined => {
  if (c === undefined) return IDLE_MS
  if (c.ttl !== '1h' || !c.isWarm || c.expiresAt === undefined || c.expiresAt <= now) return undefined
  return Math.max(0, c.expiresAt - IDLE_MARGIN_MS - now)
}

/** Idle until shortly before the cache lapses: compact or hand off while it is warm, so coming back doesn't rewrite the whole context at 2x. */
async function idle($: EngineInterface): Promise<void> {
  if (autoOff === OFF_IN_SETTINGS || autoOff === HEADLESS || asking !== undefined) return
  const usage = await $.session.usage()
  const now = await $.clock.now()
  // Every request moves the expiry, background ones too: read it again, wait longer if it moved, stop if it went cold.
  if (usage.promptCache !== undefined) {
    const wait = idleDelay(usage.promptCache, now)
    if (wait === undefined) return
    if (wait > 60_000) {
      idleTimer = $.clock.after(wait, () => void idle($))
      return
    }
  }
  const tokens = usage.context.tokens ?? 0
  if (tokens < IDLE_AT) return
  const idleFor = `Idle ${Math.round((now - idleSince) / 60_000)} min`
  const midTask = edited || cutShort
  const how = idleChoice({ action: IDLE_ACTION, midTask, handoffsOn: !autoOff })
  if (how === undefined) return
  if (how === 'handoff') {
    await checkpoint($, `${idleFor} at ${k(tokens)}: handed off before the cache lapsed.`)
    return
  }
  const why = IDLE_ACTION === 'compact' ? '' : midTask ? ', mid-task' : `, handoffs off (${autoOff})`
  let text: string
  try {
    const c = await $.session.compact({ instructions: IDLE_COMPACT })
    text =
      c.skip !== undefined
        ? `${idleFor} at ${k(tokens)}: the compaction was skipped (${c.skip}).`
        : `${idleFor} at ${k(tokens)}${why}: compacted before the cache lapsed (${k(tokens)} → ${c.tokensAfter ? k(c.tokensAfter) : 'smaller'}), keeping the last messages word for word. /handoff for a smaller reset.`
  } catch (err) {
    text = `${idleFor} at ${k(tokens)}: the compaction didn't run (${err instanceof Error ? err.message : String(err)}).`
  }
  await $.ui.notify(text, { title: 'context-meter' })
}

export const register: Register = (on, options) => {
  const num = (v: unknown, d: number) => (typeof v === 'number' && v > 0 ? v : d)
  HANDOFF_AT = num(options.handoffAt, HANDOFF_AT)
  COMPACT_AT = num(options.compactAt, COMPACT_AT)
  if (typeof options.handoffDir === 'string' && options.handoffDir.trim()) HANDOFF_DIR = options.handoffDir.trim().replace(/\\/g, '/').replace(/\/+$/, '')
  if (options.autoHandoff === false) AUTO_HANDOFF = false
  isPaceOn = options.pace === true
  if (options.idleAction === 'compact' || options.idleAction === 'handoff') IDLE_ACTION = options.idleAction

  on('session.start', async ($, e, next) => {
    if (!e.isInteractive) autoOff = HEADLESS // nothing of its own; /ctx still answers
    if (!AUTO_HANDOFF && autoOff !== HEADLESS) autoOff = OFF_IN_SETTINGS
    await $.command.register({ name: 'handoff', description: 'Write the phase handoff and continue from it alone (no /clear; running agents keep reporting)' })
    await $.command.register({ name: 'ctx', description: 'Context size, usage limits and session cost, once' })
    $.ui.status(undefined) // clear the line an earlier version pinned
    return next(e)
  })

  // This mod's own compaction: the handoff replaces the transcript.
  // Anyone else's (auto, /compact, a subagent's, a precompute) runs as usual.
  on('session.compact', async ($, e, next) => {
    const s = swap
    if (s === undefined || e.agentId !== undefined || e.trigger === 'precompute') return next(e)
    swap = undefined
    return { messages: swapIn(s) }
  })

  // No standing status line. Speak once, only when something needs doing.
  on('session.measure', async ($, e, next) => {
    line(e) // keeps lastTokens current for /handoff
    const t = e.context.tokens ?? 0
    if (t >= HANDOFF_AT && !saidHandoff) {
      saidHandoff = true
      $.ui.toast(`Context passed ${k(HANDOFF_AT)}: at the end of this phase, /handoff.`, { timeoutMs: 8000 })
    }
    if (t < HANDOFF_AT) saidHandoff = false // after a handoff or a compaction
    for (const r of e.rateLimits) {
      if (r.percentUsed >= 90 && !saidLimit.has(r.kind)) {
        saidLimit.add(r.kind)
        $.ui.toast(`${r.kind.replace('_', ' ')} usage at ${Math.round(r.percentUsed)}%.`, { timeoutMs: 8000 })
      }
    }
    if (isPaceOn) await pace($, e.rateLimits).catch(() => undefined)
    return next(e)
  })

  // The pace note rides on a tool result, so a session that works for hours in one turn hears it too.
  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (paceNote === undefined || e.agentId !== undefined || ran.deny !== undefined) return ran
    const note = paceNote
    paceNote = undefined
    if ((await $.clock.now()) >= note.until) return ran
    return { ...ran, context: [...(ran.context ?? []), note.text] }
  })

  on('command.run', { command: 'ctx' }, async $ => {
    const u = await $.session.usage()
    const cache = cacheText(u.promptCache, await $.clock.now())
    return { text: cache === undefined ? line(u) : `${line(u)} · ${cache}` }
  })

  on('command.run', { command: 'handoff' }, async $ => {
    if (autoOff === HEADLESS) return { text: 'handoff: needs an interactive session; this one is headless (claude -p or an SDK host), where the conversation cannot be swapped.' }
    const busy = await checkpoint($, '', true)
    return { text: busy ?? 'handoff: writing it in one turn, then this conversation continues from it alone (no /clear needed).' }
  })

  // A push or merge often ends a phase: with a big context, hand off once the turn ends.
  on('tool.call', { tool: ['Bash', 'PowerShell'] }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.isError === true || ran.deny !== undefined) return ran
    if (SAVED.test(e.command)) edited = false // any loop's commit or push: the edits are saved
    if (e.agentId !== undefined) return ran
    if (!PUSH.test(e.command) && !/\bgh\s+pr\s+(merge|create)\b/.test(e.command)) return ran
    const { context } = await $.session.usage()
    if ((context.tokens ?? 0) >= HANDOFF_AT) phaseEnded = true
    return ran
  })

  // Edits by the main loop or a subagent mean work is under way until a commit or push.
  on('tool.call', { tool: EDIT_TOOLS }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.isError !== true && ran.deny === undefined) edited = true
    return ran
  })

  on('prompt.submit', async ($, e, next) => {
    idleTimer?.cancel()
    const kind = e.origin?.kind ?? ''
    const byUser = !AUTO.has(kind) && kind !== 'plugin'
    if (byUser) userAt = await $.clock.now()
    if ((e.text ?? '').startsWith(REQUEST)) requested = true
    if (e.turnId !== undefined) {
      if (asking !== undefined) asking.arrived = true // delivered into a running turn: a swap now would erase it
    } else {
      turnByUser = !AUTO.has(kind) // a new turn
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId !== undefined) return done
    idleTimer?.cancel()
    const now = await $.clock.now()
    cutShort = e.reason !== undefined && e.reason !== 'answer'
    if (e.reason === 'aborted') {
      userAt = now // the user pressed Esc: they're here
      phaseEnded = false
    }
    if (asking !== undefined) {
      phaseEnded = false
      requested = false
      await land($, e)
      return done
    }
    // The session board asked for a handoff (the user pressed it there): do it now, once, whatever the size.
    if (requested) {
      requested = false
      phaseEnded = false
      if (e.reason === 'aborted') return done // the user interrupted: they're here, let them decide
      if (autoOff === HEADLESS) return done
      if (autoOff === 'a swap failed') {
        await $.ui.notify('Handoff requested from the session board, but a swap already failed in this session: run /clear and continue from the handoff file.', { title: 'context-meter' })
        return done
      }
      await checkpoint($, 'Handoff requested from the session board.')
      return done
    }
    const usage = await $.session.usage()
    const tokens = usage.context.tokens ?? 0
    if (phaseEnded) {
      phaseEnded = false
      if (!autoOff && tokens >= HANDOFF_AT) {
        await checkpoint($, 'Phase ended (push or merge) with a big context.')
        return done
      }
    }
    // Running on its own (agent reports, peers, schedules wake it; the user hasn't typed lately): hand off between turns.
    if (!autoOff && !turnByUser && tokens >= HANDOFF_AT && now - userAt >= AWAY_MS) {
      await checkpoint($, `Running on its own at ${k(tokens)} (no message from you in 15+ min): handed off between turns.`)
      return done
    }
    // Before the cache lapses on a big context, shrink it: either way it is read once more at the cached price.
    const wait = idleDelay(usage.promptCache, now)
    idleSince = now
    if (wait !== undefined && wait > 0) idleTimer = $.clock.after(wait, () => void idle($))
    return done
  })
}
