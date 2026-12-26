// What each log file adds to the bill: cache misses by cause, the fixed baggage, each mod's text, handoffs, and tasks
// per model. Fed line by line beside core.ts, keeps numbers only. Costs are input-token equivalents, as in core.ts.

import { dollars, modelKey } from './prices.ts'

/** Mods of this marketplace. Their text in a log starts with their name ("resource-signals: it is 14:05..."). */
export const MODS = [
  'assumptions-ledger', 'auto-claudeception', 'brief-linter', 'code-threads', 'codex-ladder', 'context-meter', 'decision-inbox', 'fresh-look',
  'image-theme', 'iron-rules', 'keep-going', 'lanes', 'living-themes', 'loop-breaker', 'memory-recall', 'model-checkup', 'model-router', 'night-shift',
  'operator-context', 'output-diet', 'owner-view', 'package-bouncer', 'pin', 'prompt-diet', 'push-guard', 'receipts', 'resource-signals', 'review-panel', 'session-board',
  'session-recovery', 'slop-guard', 'spec-sharpener', 'test-guard', 'transcript-compress', 'twins', 'undo', 'user-voice', 'vault', 'verify', 'visual-push', 'weekly-digest',
  'ystack-setup', 'ystack-stats',
]
const KNOWN = new Map<string, string>([...MODS.map((m): [string, string] => [m, m]), ['live-tests', 'verify']])
export const OTHER_HOOKS = 'other hooks'

/** Which mod wrote a piece of injected text. */
export function modOf(text: string): string {
  const m = /^\s*(?:<[^>]+>\s*)?\[?([a-z][a-z0-9-]+)\]?[ :,(]/.exec(text)
  return KNOWN.get(m?.[1] ?? '') ?? OTHER_HOOKS
}

export const BASE = 'system prompt, tools and first message'
const BAGGAGE: Record<string, string> = {
  instructions: 'CLAUDE.md and memory',
  skill_listing: 'skill listing',
  mcp_instructions_delta: 'MCP server instructions',
  deferred_tools_delta: 'list of tools to load on demand',
  agent_listing_delta: 'agent listing',
  invoked_skills: 'skills already used, sent again',
}

export type Cause = 'idle' | 'wait' | 'compaction' | 'handoff' | 'model switch' | 'effort switch' | 'prefix changed'
/** Times, characters, cost. */
export type Sum = [number, number, number]
/** A handoff or compaction: context before, context a few calls later, calls until the next one, what it saved (or, below zero, cost). */
export type Move = { kind: 'handoff' | 'compaction'; before: number; after: number; calls: number; net: number }
/** One task: from a prompt a person typed to the next one, or a subagent's whole run. */
export type Task = { model: string; isAgent: boolean; edited: number; calls: number; out: number; usd: number; seconds: number; tools: number }

type Live = { name: string; isMod: boolean; tokens: number; isNew: boolean }
type Open = Move & { cost: number; rate: number }
export type Bill = {
  miss: Partial<Record<Cause, [number, number]>>
  bag: Record<string, Sum>
  /** Per day: cost, calls, and each mod's text. */
  days: Record<string, { cost: number; calls: number; mods: Record<string, Sum> }>
  moves: Move[]
  tasks: Task[]
  // Where the reading stands, so a grown file is carried on.
  live: Live[]
  last: { ctx: number; t: number; isHour: boolean; model: string; effort: string } | null
  moved: 'handoff' | 'compaction' | null
  isPrompted: boolean
  open: Open | null
  task: (Task & { t: number }) | null
}

export const newBill = (): Bill => ({ miss: {}, bag: {}, days: {}, moves: [], tasks: [], live: [], last: null, moved: null, isPrompted: false, open: null, task: null })

/** The window starts here: what was counted before it goes, what is still in the context stays. */
export function startCounting(b: Bill): void {
  Object.assign(b, { miss: {}, bag: {}, days: {}, moves: [], tasks: [] })
}

const tokens = (chars: number) => chars / 4
const add = (into: Record<string, Sum>, name: string, n: number, chars: number, cost: number) => {
  const s = (into[name] ??= [0, 0, 0])
  s[0] += n
  s[1] += chars
  s[2] += cost
}
const dayOf = (t: number) => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const dayBill = (b: Bill, t: number) => (b.days[dayOf(t)] ??= { cost: 0, calls: 0, mods: {} })

const HANDED_OFF = /"(?:content|text)":"\[context-meter\] This conversation was handed off/
const STAMP = /"timestamp":"(\d{4}-[^"]+)"/

/** A prompt a person typed, not one a program sent. Older logs have no origin: there, a plain text row that is no command, note or summary. */
const isTyped = (line: string) =>
  !line.includes('"entrypoint":"sdk') &&
  (line.includes('"origin":{"kind":"human"') ||
  (!line.includes('"origin":{') && /"role":"user","content":"[^<]/.test(line) && !line.includes('"isMeta":true') && !line.includes('"isCompactSummary":true')))

/** The rows that are not API calls. Told apart by their text, since parsing every tool result would take minutes. */
export function feedRow(b: Bill, line: string, isAgent: boolean): void {
  if (line.includes('"subtype":"compact_boundary"') && !line.includes('"type":"user"')) {
    b.moved = 'compaction'
    b.live = b.live.filter(l => l.name === BASE)
    return
  }
  if (line.includes('"attachment":{"type":"')) return feedAttachment(b, line)
  if (!line.includes('"type":"user"') || line.includes('"tool_use_id":"')) return
  if (HANDED_OFF.test(line)) b.moved = 'handoff'
  else if (!isAgent && isTyped(line)) {
    const t = Date.parse(STAMP.exec(line)?.[1] ?? '')
    if (!Number.isFinite(t)) return
    b.isPrompted = true
    closeTask(b)
    b.task = { ...newTask(false), t }
  }
}

type Attachment = { type?: string; content?: unknown; heldContent?: unknown; plugin?: string; addedBlocks?: unknown; addedLines?: unknown }

function feedAttachment(b: Bill, line: string): void {
  const type = /"attachment":\{"type":"([a-z_]+)"/.exec(line)?.[1] ?? ''
  const isMod = type === 'hook_additional_context' || type === 'plugin_note'
  const name = BAGGAGE[type]
  if (!isMod && !name) return
  let r: { attachment?: Attachment; rendered?: unknown; timestamp?: string }
  try {
    r = JSON.parse(line) as typeof r
  } catch {
    return
  }
  const t = Date.parse(r.timestamp ?? '')
  if (!Number.isFinite(t)) return
  const a = r.attachment ?? {}
  if (name) {
    // `rendered` is the text as sent; logs before it existed keep the parts it was made of.
    const chars = sizeOf(r.rendered ?? a.addedBlocks ?? a.addedLines ?? a.content)
    if (chars === 0) return
    add(b.bag, name, 1, chars, 0)
    b.live.push({ name, isMod: false, tokens: tokens(chars), isNew: true })
    return
  }
  const texts = [a.content, a.heldContent].flat().filter((s): s is string => typeof s === 'string')
  for (const s of texts) {
    const mod = a.plugin ?? modOf(s)
    add(dayBill(b, t).mods, mod, 1, s.length, 0)
    b.live.push({ name: mod, isMod: true, tokens: tokens(s.length), isNew: true })
  }
}

/** Characters of every string inside a value. */
function sizeOf(v: unknown): number {
  if (typeof v === 'string') return v.length
  if (Array.isArray(v)) return v.reduce((n: number, x) => n + sizeOf(x), 0)
  return v && typeof v === 'object' ? sizeOf(Object.values(v)) : 0
}

const newTask = (isAgent: boolean): Task => ({ model: '', isAgent, edited: 0, calls: 0, out: 0, usd: 0, seconds: 0, tools: 0 })
const IDLE = 600_000

export type Call = { t: number; model: string; effort: string; ctx: number; read: number; write: number; isHour: boolean; out: number; cost: number; mu: number; rate: number }

/** One API call: why it missed the cache, what the text it carried cost, and the task and handoff it belongs to. */
export function feedCall(b: Bill, c: Call, isAgent: boolean): void {
  const p = b.last
  const lost = p ? p.ctx - c.read : 0
  const isMiss = p !== null && lost > 20_000 && c.read < 0.8 * p.ctx
  if (p && b.moved) {
    closeMove(b)
    b.open = { kind: b.moved, before: p.ctx, after: c.ctx, calls: 0, net: 0, cost: c.write * c.mu, rate: c.rate }
  }
  if (p && isMiss) {
    const cause: Cause =
      b.moved ?? (p.model !== c.model ? 'model switch' : c.t - p.t > (p.isHour ? 3_600_000 : 300_000) * 0.97 ? (b.isPrompted ? 'idle' : 'wait') : p.effort !== c.effort ? 'effort switch' : 'prefix changed')
    // A restart writes its new context; any other miss writes again what a warm cache would have read.
    const cost = b.moved ? c.write * c.mu : Math.min(lost, c.write) * (c.mu - c.rate)
    const m = (b.miss[cause] ??= [0, 0])
    m[0]++
    m[1] += cost
  }
  if (!p) b.live.push({ name: BASE, isMod: false, tokens: Math.max(0, c.ctx - b.live.reduce((n, l) => n + l.tokens, 0)), isNew: true })
  const day = dayBill(b, c.t)
  day.cost += c.cost
  day.calls++
  const merged = new Map<string, Live>()
  for (const l of b.live) {
    add(l.isMod ? day.mods : b.bag, l.name, l.name === BASE && l.isNew ? 1 : 0, l.name === BASE && l.isNew ? l.tokens * 4 : 0, l.tokens * (l.isNew || (isMiss && l.name !== BASE) ? c.mu : c.rate))
    const had = merged.get(l.name)
    if (had) had.tokens += l.tokens
    else merged.set(l.name, { ...l, isNew: false })
  }
  b.live = [...merged.values()]
  if (b.open) {
    b.open.calls++
    if (b.open.calls <= 4) b.open.after = c.ctx
  }
  if (isAgent) b.task ??= { ...newTask(true), t: c.t }
  if (b.task) countCall(b.task, c)
  b.last = { ctx: c.ctx, t: c.t, isHour: c.isHour, model: c.model, effort: c.effort }
  b.moved = null
  b.isPrompted = false
}

function countCall(k: NonNullable<Bill['task']>, c: Call): void {
  k.model = k.model === '' || k.model === c.model ? c.model : 'mixed'
  k.calls++
  k.out += c.out
  k.usd += dollars(c.model, c.cost, c.ctx) ?? 0
  k.seconds += Math.min(IDLE, Math.max(0, c.t - k.t)) / 1000
  k.t = c.t
}

type Block = { type?: string; name?: string; input?: { new_string?: unknown; content?: unknown; new_source?: unknown } }
/** Tool calls of a logged reply: how many, and how much text they wrote to files (the size of the task). */
export function feedBlocks(b: Bill, content: unknown): void {
  if (!b.task || !Array.isArray(content)) return
  for (const x of content as Block[]) {
    if (x?.type !== 'tool_use') continue
    b.task.tools++
    if (x.name === 'Edit' || x.name === 'Write' || x.name === 'NotebookEdit') b.task.edited += sizeOf(x.input?.new_string ?? x.input?.content ?? x.input?.new_source)
  }
}

function closeTask(b: Bill): void {
  if (b.task && b.task.calls > 0 && b.task.model !== 'mixed') {
    const { t: _t, ...task } = b.task
    b.tasks.push({ ...task, model: modelKey(task.model), usd: Math.round(task.usd * 1e4) / 1e4, seconds: Math.round(task.seconds) })
  }
  b.task = null
}

function closeMove(b: Bill): void {
  if (!b.open) return
  const { cost, rate, ...m } = b.open
  // Saved: the smaller context on every later call. Paid: the new context, and for a handoff the turn that wrote it.
  const checkpoint = m.kind === 'handoff' ? m.before * rate + 5 * 4_000 : 0
  b.moves.push({ ...m, net: (m.before - m.after) * rate * m.calls - cost - checkpoint })
  b.open = null
}

/** The bill with its unfinished task and handoff counted in; the original stays open for the next read. */
export function settled(b: Bill): Bill {
  const c = { ...b, moves: [...b.moves], tasks: [...b.tasks] }
  closeTask(c)
  closeMove(c)
  return c
}
