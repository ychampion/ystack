// Pure logic for prompt-diet: measuring, deciding what to defer, compacting the skill listing. No engine calls.

/** Tools that stay in front whatever the history says. */
export const CORE_TOOLS = new Set([
  'Bash', 'PowerShell', 'Read', 'Edit', 'Write', 'Grep', 'Glob', 'Agent', 'Skill', 'ToolSearch',
  'AskUserQuestion', 'TaskStop', 'Monitor', 'WebFetch', 'WebSearch',
])
export const FIND_SKILL = 'mcp__prompt-diet__find_skill'

/** Reminders that make something reachable or carry content Claude asked for: never dropped. */
const PROTECTED_TYPES = new Set(['skill_listing', 'deferred_tools_delta', 'agent_listing_delta', 'mcp_instructions_delta', 'file', 'edited_text_file', 'queued_command', 'nested_memory', 'instructions', 'compact_file_reference', 'directory'])
export const isProtectedAttachment = (type: string) => PROTECTED_TYPES.has(type) || /listing|delta|file|memory|instruction|command|mention/i.test(type)

export const estimateTokens = (chars: number) => Math.round(chars / 4)
export const k = (tokens: number) => (tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : String(tokens))

/** One session's use, as stored under `usage:<sessionId>`. */
export type Usage = {
  at: number
  tools: Record<string, number>
  skills: Record<string, number>
  /** Subagent types the Agent tool started. */
  agents?: Record<string, number>
  /** Whether a person was at the prompt; absent on records from before 0.2.0. */
  isInteractive?: boolean
}

/**
 * Interactive sessions and headless runs (`claude -p`, the SDK, workflow agents) keep separate histories: a
 * fleet of headless runs that only read and grep says nothing about what a person at the prompt uses.
 * Records from before 0.2.0 carry no flag; a run that answered through StructuredOutput was headless.
 */
export const isInteractiveUsage = (u: Usage) => u.isInteractive ?? !('StructuredOutput' in u.tools)

/** What this session decided, frozen when it first needed it, stored under `plan:<sessionId>`. */
export type Plan = {
  at: number
  /** How many earlier sessions the history held (at most `unusedSessions`). */
  historyCount: number
  recentTools: string[]
  recentSkills: string[]
  recentAgents: string[]
  /** How many of those sessions recorded agent types (records from before 0.2.0 did not). */
  agentHistoryCount: number
  /** Which history the plan was frozen from: interactive sessions or headless runs. */
  isInteractive: boolean
  /** Tools put behind ToolSearch with /diet defer. */
  defer: string[]
  /** Reminder types left out with /diet drop. */
  drop: string[]
  /** /diet restore: automatic deferral and skill compaction off for this session. */
  isRestored: boolean
}

/** Freezes the recent-use sets from the last `n` earlier sessions of the same kind (interactive or headless). */
export function freezePlan(history: readonly (Usage & { id: string })[], sessionId: string, n: number, now: number, isInteractive = true): Plan {
  const last = history
    .filter(h => h.id !== sessionId && isInteractiveUsage(h) === isInteractive)
    .sort((a, b) => b.at - a.at)
    .slice(0, n)
  const tools = new Set<string>()
  const skills = new Set<string>()
  const agents = new Set<string>()
  for (const h of last) {
    for (const t of Object.keys(h.tools)) tools.add(t)
    for (const s of Object.keys(h.skills)) skills.add(s)
    for (const a of Object.keys(h.agents ?? {})) agents.add(a)
  }
  return {
    at: now,
    historyCount: last.length,
    recentTools: [...tools].sort(),
    recentSkills: [...skills].sort(),
    recentAgents: [...agents].sort(),
    agentHistoryCount: last.filter(h => h.agents !== undefined).length,
    isInteractive,
    defer: [],
    drop: [],
    isRestored: false,
  }
}

/** Whether decisions that need a usage history may act: enough sessions recorded, and not restored. */
export const hasHistory = (plan: Plan, n: number) => !plan.isRestored && plan.historyCount >= n

export type ToolFacts = { tool: string; providerPlugin: string; isDeferred: boolean }

/** Auto-defer: an MCP or plugin tool, not core, unused in each of the last `n` sessions, once `n` sessions of history exist. */
export function shouldAutoDefer(t: ToolFacts, plan: Plan, n: number): boolean {
  if (t.isDeferred || CORE_TOOLS.has(t.tool) || t.tool === FIND_SKILL) return false
  if (t.providerPlugin === 'engine') return false
  if (!hasHistory(plan, n)) return false
  return !plan.recentTools.includes(t.tool)
}

export type SkillEntry = { id: string; label: string; description: string; kind?: 'agent' | 'MCP server' }
export type Listing = { head: string[]; entries: SkillEntry[]; tail: string[] }

/**
 * Reads a listing reminder: a header, then `- name: description` entries (descriptions may run on).
 * With `hasTail`, text after a blank line that follows the entries is a closing note, kept as it is
 * (the agent listing ends with one); without it, such lines run on into the last entry.
 */
export function parseListing(text: string, hasTail = false): Listing {
  const head: string[] = []
  const entries: SkillEntry[] = []
  const tail: string[] = []
  let isAfterBlank = false
  for (const line of text.split('\n')) {
    const m = /^- (.+?)(?:: (.*))?$/.exec(line)
    if (m && tail.length === 0) {
      const label = (m[1] ?? '').trim()
      entries.push({ id: label.split(' ')[0] ?? label, label, description: (m[2] ?? '').trim() })
      isAfterBlank = false
      continue
    }
    const last = entries[entries.length - 1]
    if (!last) head.push(line)
    else if (line.trim() === '') isAfterBlank = true
    else if (hasTail && (isAfterBlank || tail.length > 0)) tail.push(line)
    else last.description = `${last.description}\n${line}`.trim()
  }
  return { head, entries, tail }
}

/** Marks instructions this mod shortened, so the catalog never takes them for the full text. */
export const SHORTENED_MARK = 'Unused lately, so shortened'

/**
 * Adds entries to the find_skill catalog. A listing the engine re-sends after an invalidate or a resume holds the
 * text this mod already shortened, so an entry without a description, or a shortened one, never replaces a full one.
 */
export function mergeCatalog(into: Map<string, SkillEntry>, entries: readonly SkillEntry[]): boolean {
  let isChanged = false
  for (const e of entries) {
    const key = `${e.kind ?? 'skill'}:${e.id}`
    const isFull = e.description !== '' && !e.description.includes(SHORTENED_MARK)
    const had = into.get(key)
    if (had && (!isFull || had.description === e.description)) continue
    if (!had || isFull) {
      into.set(key, e)
      isChanged = true
    }
  }
  return isChanged
}

export const COMPACT_NOTE =
  `Skills listed by name only work exactly the same with the Skill tool. To read what one does, call ${FIND_SKILL} with a few words (or the name).`
export const AGENT_NOTE = `Agent types listed by name only work exactly the same. To read what one is for, call ${FIND_SKILL} with a few words (or the name).`

/** Keeps full entries for recently used skills (or agent types); the rest become name-only. Nothing is removed. */
export function compactListing(text: string, keep: ReadonlySet<string>, note = COMPACT_NOTE, hasTail = false): string {
  const { head, entries, tail } = parseListing(text, hasTail)
  if (entries.length === 0 || entries.every(e => !e.description || keep.has(e.id))) return text
  const body = entries.map(e => (e.description && !keep.has(e.id) ? `- ${e.label}` : `- ${e.label}${e.description ? `: ${e.description}` : ''}`))
  return [...head, ...body, ...(tail.length > 0 ? ['', ...tail] : []), '', note].join('\n')
}

/** An MCP server's name as tool names spell it: `claude.ai Gmail` is `claude_ai_Gmail`. */
export const serverKey = (name: string) => name.replace(/[^a-zA-Z0-9_-]/g, '_')
/** The server part of an MCP tool name, or undefined for any other tool. */
export const serverOf = (tool: string) => /^mcp__(.+?)__./.exec(tool)?.[1]

/** A server with at least this many deferred tools in one list is named once instead of tool by tool. */
export const COLLAPSE_AT = 10

/**
 * Shortens the deferred-tool list: a server with many deferred tools becomes one line naming the server and
 * how many tools it has, keeping the names of tools used lately. Tool search still finds every one.
 */
export function collapseDeferred(text: string, keep: ReadonlySet<string>): string {
  const lines = text.split('\n')
  const out: string[] = []
  let run: string[] = []
  // Only lists of tools that are now available collapse; a list of removed ones is passed on as it is.
  let isRemovedList = false
  const flush = () => {
    if (isRemovedList) {
      out.push(...run)
      run = []
      return
    }
    const byServer = new Map<string, string[]>()
    for (const name of run) {
      const s = serverOf(name) ?? ''
      byServer.set(s, [...(byServer.get(s) ?? []), name])
    }
    for (const [server, names] of byServer) {
      if (!server || names.length < COLLAPSE_AT) {
        out.push(...names)
        continue
      }
      const kept = names.filter(n => keep.has(n))
      out.push(...kept)
      out.push(`mcp__${server}__* (${names.length - kept.length} ${kept.length ? 'more ' : ''}tools of this server, not listed by name: tool search finds them by the server name and a few words)`)
    }
    run = []
  }
  for (const line of lines) {
    if (/^mcp__\S+$/.test(line.trim())) {
      run.push(line.trim())
      continue
    }
    flush()
    if (line.trim() !== '') isRemovedList = /no longer|removed|disconnected|unavailable/i.test(line)
    out.push(line)
  }
  flush()
  const next = out.join('\n')
  return next.length < text.length ? next : text
}

/** One server's block of the MCP instructions reminder. */
export type ServerBlock = { name: string; body: string }

/** The first sentence of a server's instructions (its first paragraph may wrap), markdown headings skipped, at most 200 characters. */
export function firstSentence(body: string): string {
  const lines = body.split('\n').map(l => l.trim())
  const start = lines.findIndex(l => l !== '' && !l.startsWith('#'))
  const paragraph: string[] = []
  for (const l of start >= 0 ? lines.slice(start) : []) {
    if (l === '' || l.startsWith('#')) break
    paragraph.push(l)
  }
  const line = paragraph.join(' ')
  const end = line.search(/[.!?](\s|$)/)
  const s = end >= 0 ? line.slice(0, end + 1) : line
  return s.length > 200 ? `${s.slice(0, 199)}…` : s
}

/**
 * Reads the MCP instructions reminder into server blocks. A `## name` line starts a block only when it names a
 * known server, so headings inside a server's own instructions stay in its body.
 */
export function parseInstructions(text: string, known: ReadonlySet<string>): { head: string[]; blocks: ServerBlock[] } {
  const head: string[] = []
  const blocks: ServerBlock[] = []
  for (const line of text.split('\n')) {
    const m = /^## (.+)$/.exec(line)
    if (m && known.has(serverKey((m[1] ?? '').trim()))) {
      blocks.push({ name: (m[1] ?? '').trim(), body: '' })
      continue
    }
    const last = blocks[blocks.length - 1]
    if (last) last.body = last.body ? `${last.body}\n${line}` : line
    else head.push(line)
  }
  for (const b of blocks) b.body = b.body.trim()
  return { head, blocks }
}

/** Instructions shorter than this are kept whole: shortening them saves next to nothing. */
const SHORTEN_OVER = 400

/**
 * Keeps full instructions for servers used lately; long ones of the rest become their first sentence.
 * A block that holds a `## ` heading may hold a server not yet known, and the last block may carry a closing
 * notice (a server that disconnected): neither is cut, so nothing is lost when a heading is misread.
 */
export function compactInstructions(text: string, known: ReadonlySet<string>, keep: ReadonlySet<string>): string {
  const { head, blocks } = parseInstructions(text, known)
  if (blocks.length === 0) return text
  const body = blocks.map((b, i) =>
    keep.has(serverKey(b.name)) || b.body.length <= SHORTEN_OVER || i === blocks.length - 1 || /^## /m.test(b.body)
      ? `## ${b.name}\n${b.body}`
      : `## ${b.name}\n${firstSentence(b.body)} (${SHORTENED_MARK}: ${FIND_SKILL} with "${b.name}" returns the full instructions.)`,
  )
  const next = [...head, body.join('\n\n')].join('\n')
  return next.length < text.length ? next : text
}

/** The description in a SKILL.md's frontmatter, on one line; empty when there is none. */
export function skillDescription(text: string): string {
  const head = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1]?.replace(/\r/g, '') ?? ''
  const lines = head.split('\n')
  const at = lines.findIndex(l => /^description:/.test(l))
  if (at < 0) return ''
  const first = (lines[at] ?? '').slice('description:'.length).trim()
  const body = /^[>|][+-]?$/.test(first) ? [] : [first]
  for (const l of lines.slice(at + 1)) {
    if (/^\S/.test(l)) break
    body.push(l.trim())
  }
  return body.join(' ').replace(/\s+/g, ' ').trim().replace(/^(["'])(.*)\1$/, '$2')
}

/** Ranks skills for a query: name matches first, then description matches. */
export function findSkills(entries: readonly SkillEntry[], query: string, limit = 10): SkillEntry[] {
  const words = query.toLowerCase().split(/[^a-z0-9:_-]+/).filter(w => w.length > 1)
  if (words.length === 0) return entries.slice(0, limit)
  const scored = entries
    .map(e => {
      const id = e.id.toLowerCase()
      const d = e.description.toLowerCase()
      let score = 0
      for (const w of words) {
        if (id === w) score += 10
        else if (id.includes(w)) score += 4
        if (d.includes(w)) score += 1
      }
      return { e, score }
    })
    .filter(s => s.score > 0)
    .sort((a, b) => b.score - a.score || a.e.id.localeCompare(b.e.id))
  return scored.slice(0, limit).map(s => s.e)
}

export function formatFound(found: readonly SkillEntry[], query: string): string {
  if (found.length === 0) return `No skill, agent type or MCP server matches "${query}". Try other words; every skill in the listing can still be called by name with the Skill tool.`
  return found
    .map(e => `- ${e.kind ? `${e.kind} ` : ''}${e.id}: ${e.description || '(this session’s listing gave no description; call it with the Skill tool to read it)'}`)
    .join('\n')
}

export type Row = { kind: 'section' | 'context' | 'reminder' | 'tool' | 'skill'; name: string; chars: number; count: number }

const KIND_LABEL: Record<Row['kind'], string> = {
  section: 'system prompt',
  context: 'context',
  reminder: 'reminder',
  tool: 'tool description',
  skill: 'skill entry',
}
export const labelOf = (r: Row) => `${r.name} (${KIND_LABEL[r.kind]}${r.count > 1 ? ` ×${r.count}` : ''})`

/** Largest first; returns the top rows and what the rest add up to. */
export function rank(rows: readonly Row[], top: number): { shown: Row[]; restCount: number; restChars: number; totalChars: number } {
  const counted = rows.filter(r => r.kind !== 'skill') // skill entries are inside the listing's reminder row
  const sorted = [...rows].filter(r => r.chars > 0).sort((a, b) => b.chars - a.chars)
  const shown = sorted.slice(0, top)
  const rest = sorted.slice(top).filter(r => r.kind !== 'skill')
  return {
    shown,
    restCount: rest.length,
    restChars: rest.reduce((n, r) => n + r.chars, 0),
    totalChars: counted.reduce((n, r) => n + r.chars, 0),
  }
}
