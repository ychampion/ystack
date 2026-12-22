// Pure logic: reading a deadline, when to signal again, and the line Claude reads.

import { type Unlanded } from './run.ts'

const MIN = 60_000

/**
 * A deadline from what a person or a script wrote: "45m", "2h", "1h30m", "90" (minutes), "15:30"
 * (the next time the clock shows it), or an ISO date-time. "off", "none" and "" clear it.
 * Returns ms since the epoch, null to clear, or undefined when the text can't be read.
 */
export function parseDeadline(text: string, now: number): number | null | undefined {
  const t = text.trim().toLowerCase()
  if (t === '' || t === 'off' || t === 'none' || t === 'clear') return null
  const rel = /^(?:(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:utes?)?)?)?$/.exec(t)
  if (rel && (rel[1] !== undefined || rel[2] !== undefined)) {
    const ms = Number(rel[1] ?? 0) * 60 * MIN + Number(rel[2] ?? 0) * MIN
    return ms > 0 ? now + ms : undefined
  }
  if (/^\d+$/.test(t)) return Number(t) > 0 ? now + Number(t) * MIN : undefined
  const clock = /^(\d{1,2}):(\d{2})$/.exec(t)
  if (clock) {
    const h = Number(clock[1])
    const m = Number(clock[2])
    if (h > 23 || m > 59) return undefined
    const d = new Date(now)
    d.setHours(h, m, 0, 0)
    if (d.getTime() <= now) d.setDate(d.getDate() + 1)
    return d.getTime()
  }
  if (/^\d{4}-\d{2}-\d{2}[t ]\d{2}:\d{2}/.test(t)) {
    const at = Date.parse(text.trim())
    return Number.isFinite(at) ? at : undefined
  }
  return undefined
}

/** Minutes between signals: the setting, shorter as a deadline nears (a quarter of what is left, at least 2). */
export function intervalMs(everyMinutes: number, now: number, deadline: number | undefined): number {
  const every = Math.max(1, everyMinutes) * MIN
  if (deadline === undefined) return every
  const left = deadline - now
  if (left <= 0) return 2 * MIN
  return Math.min(every, Math.max(2 * MIN, left / 4))
}

export const isDue = (lastAt: number | undefined, now: number, everyMinutes: number, deadline: number | undefined): boolean =>
  lastAt === undefined || now - lastAt >= intervalMs(everyMinutes, now, deadline)

const hhmm = (at: number): string => new Date(at).toTimeString().slice(0, 5)

function duration(ms: number): string {
  const m = Math.max(0, Math.round(ms / MIN))
  if (m < 60) return `${m} min`
  return m % 60 === 0 ? `${m / 60} h` : `${Math.floor(m / 60)} h ${m % 60} min`
}

const kTokens = (n: number): string => `${Math.round(n / 1000).toLocaleString('en-US')}k`

/** The counter for every tool result: the window minus what is used, or nothing while the use isn't known. */
export function leftLine(context: { tokens?: number; window: number } | undefined): string | undefined {
  if (context?.tokens === undefined || context.window <= 0) return undefined
  return `tokens remaining: ${Math.max(0, context.window - context.tokens)}`
}

export type Signal = {
  now: number
  /** When this loop (the session, or a subagent) started. */
  startedAt: number
  isSubagent?: boolean
  deadline?: number
  context?: { tokens?: number; window: number }
  /** Work since the last landing, passed only when it is worth saying. */
  unlanded?: Unlanded
}

/** The one line Claude reads. Facts first; the only advice is how to use a deadline. */
export function signalLine(s: Signal): string {
  const who = s.isSubagent ? 'this subagent has' : 'this session has'
  const parts = [`resource-signals: it is ${hhmm(s.now)} here; ${who} run ${duration(s.now - s.startedAt)}.`]
  if (s.deadline !== undefined) {
    const left = s.deadline - s.now
    parts.push(
      left > 0
        ? `Deadline ${hhmm(s.deadline)}, ${duration(left)} left: use the time it allows, and keep enough at the end to check the work and report.`
        : `The deadline (${hhmm(s.deadline)}) passed ${duration(-left)} ago: finish what is in hand, check it and report.`,
    )
  }
  if (s.context?.tokens !== undefined && s.context.window > 0) {
    parts.push(`Context: ${kTokens(s.context.tokens)} of ${kTokens(s.context.window)} tokens.`)
  }
  if (s.unlanded) {
    parts.push(`${duration(s.unlanded.activeMs)} of work and ${s.unlanded.edits} file edits since the last commit, push, PR or deploy: is there a finished part the person could already have?`)
  }
  return parts.join(' ')
}
