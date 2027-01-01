// Reads Claude Code's transcripts, line by line, into turns: what the person typed, and what Claude said and did.
// No model, no network, and nothing here writes.

import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { redact } from './redact.mjs'

export const slash = p => String(p ?? '').replace(/\\/g, '/')
const DAY = 86_400_000
const LONGEST = 4_000_000 // a pasted picture; nothing in it is worth parsing

export const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
export const slugOf = dir => dir.replace(/[^A-Za-z0-9]/g, '-')
export const clip = (s, n) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`)
const flat = s => (typeof s === 'string' ? s : JSON.stringify(s) ?? '').replace(/\s+/g, ' ').trim()
/** Keys go out before text is cut, or half a key would stay. The first cut only keeps huge texts cheap. */
const safe = (s, n) => clip(redact(clip(s, n * 3 + 2000)), n)
/** The start and the end of an output: a traceback names its error last. */
function ends(s, n) {
  const text = redact(s.length > 30_000 ? `${s.slice(0, 15_000)}\n${s.slice(-15_000)}` : s)
  return text.length <= n ? text : `${text.slice(0, n / 2)}\n…\n${text.slice(-n / 2)}`
}

/** Transcript files, newest first. `roots` keeps one project, its worktrees and the folders under them; without it, every project. */
export function transcripts({ logs, roots, days, now = Date.now() }) {
  const out = []
  const wants = roots?.map(r => slugOf(r).toLowerCase())
  for (const project of list(logs)) {
    if (wants && !wants.some(w => project.toLowerCase().startsWith(w))) continue
    const dir = join(logs, project)
    for (const name of list(dir)) {
      if (name.endsWith('.jsonl')) push(join(dir, name), false)
      else for (const sub of list(join(dir, name, 'subagents'))) if (sub.endsWith('.jsonl')) push(join(dir, name, 'subagents', sub), true)
    }
  }
  function push(path, isAgent) {
    const s = statSync(path)
    if (now - s.mtimeMs <= days * DAY && s.size > 0) out.push({ path, isAgent, size: s.size, at: s.mtimeMs })
  }
  return out.sort((a, b) => b.at - a.at)
}
function list(dir) {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/** Only what the person typed themselves: pasted blocks, code and quoted lines are somebody else's words. */
export const ownWords = text =>
  text
    .replace(/<pasted_content[\s\S]*?(?:<\/pasted_content[^>]*>|$)/g, ' ')
    .replace(/<([a-z][\w-]*)\b[^>]*>[\s\S]*?<\/\1>/g, ' ')
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/\[(?:Image|Pasted text|Screenshot)[^\]\n]{0,40}\]/g, ' ')
    .replace(/^\s*>.*$/gm, ' ')
    .trim()

const PERSON = new Set(['human', 'composer', 'bridge'])
const NOT_TYPED = /^(?:<(?!pasted_content)|\[Request interrupted|Caveat: |This session is being continued)/
/** A mod or another agent wrote this, whatever the row says: "[context-meter] This conversation was handed off ...". */
const BY_A_MOD = /^\s*\[(?:[a-z][a-z0-9]*(?:-[a-z0-9]+)+|ystack [a-z ]+)\]|^[^\n]{0,300}\b(?:the )?(?:user|owner) did not write this\b|^[^\n]{0,200}\bnot the owner\]/
const DENIED = /^The user doesn't want to (?:proceed with this tool use|take this action)/
const SAID_WHY = /the user said:\s*([\s\S]+)$/i

/** How Claude Code was started when a program sent the prompts: `claude -p`, the Agent SDK, the GitHub action. */
const PROGRAM = /^(?:sdk-|mcp$|claude-code-github-action)/

const textOf = c => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n') : '')

const pathOf = input => [input?.file_path, input?.notebook_path].find(p => typeof p === 'string') ?? ''

/** A tool call on one line, as it is shown to a model and matched by a pattern. */
export function callLine(tool, given) {
  const input = given && typeof given === 'object' ? given : {}
  const path = pathOf(input) || (typeof input.path === 'string' ? input.path : '')
  if (tool === 'Bash' || tool === 'PowerShell') return `${tool}: ${typeof input.command === 'string' ? input.command : flat(input.command)}`
  if (tool === 'Skill') return `Skill: ${input.skill ?? input.command ?? ''}`
  if (path && input.new_string !== undefined) return `Edit: ${slash(path)} ${flat(input.new_string)}`
  if (path && input.content !== undefined) return `Write: ${slash(path)} ${flat(input.content)}`
  if (path) return `${tool}: ${slash(path)}`
  return `${tool}: ${flat(JSON.stringify(input))}`
}

/**
 * One transcript as turns. A turn: { you, own, id, t, steps, isStopped, tokens, calls }, where a step is
 * { k: 'do', tool, line, input, isError, out } or { k: 'say', text }.
 */
export async function readSession(file, { roots, seen } = {}) {
  const s = { id: '', path: file.path, isAgent: file.isAgent, isProgram: false, cwd: '', branch: '', model: '', start: '', turns: [], calls: 0, skills: new Set() }
  let isByHand = false
  const open = new Map()
  const counted = new Set()
  let turn
  const begin = (you, own, row) => s.turns.push((turn = { you, own, id: row.uuid ?? '', t: row.timestamp ?? '', ended: row.timestamp ?? '', steps: [], isStopped: false, denied: [], tokens: 0, calls: 0, model: '' }))
  const lines = createInterface({ input: createReadStream(file.path, 'utf8'), crlfDelay: Infinity })
  for await (const line of lines) {
    if (line.length > LONGEST || !(line.includes('"type":"user"') || line.includes('"type":"assistant"') || line.includes('"type": "user"') || line.includes('"type": "assistant"'))) continue
    let j
    try {
      j = JSON.parse(line)
    } catch {
      continue // cut short while being written
    }
    // Rows of a subagent inside the main file are not the person's.
    if ((j?.type !== 'user' && j?.type !== 'assistant') || !j.message || (j.isSidechain && !file.isAgent)) continue
    // A resumed or forked session starts with a copy of the old one's rows.
    if (seen && j.uuid) {
      if (seen.has(j.uuid)) continue
      seen.add(j.uuid)
    }
    if (j.cwd && !s.cwd) {
      s.cwd = slash(j.cwd)
      if (roots && !roots.some(r => isInside(s.cwd, r))) {
        lines.close()
        return undefined
      }
    }
    s.id ||= j.sessionId ?? ''
    s.start ||= j.timestamp ?? ''
    s.branch ||= j.gitBranch ?? ''
    if (PROGRAM.test(j.entrypoint ?? '')) s.isProgram = true
    const content = j.message.content
    const at = j.timestamp ?? ''
    if (j.type === 'assistant') {
      const m = j.message
      if (m.model && m.model !== '<synthetic>') s.model = m.model
      if (!turn) begin('', '', j)
      if (m.model && m.model !== '<synthetic>') turn.model ||= m.model
      if (m.usage && !counted.has(m.id)) {
        counted.add(m.id)
        const u = m.usage
        s.calls++
        turn.calls++
        turn.tokens += (u.input_tokens ?? 0) + 1.25 * (u.cache_creation_input_tokens ?? 0) + 0.1 * (u.cache_read_input_tokens ?? 0) + 5 * (u.output_tokens ?? 0)
      }
      for (const b of Array.isArray(content) ? content : []) {
        if (b?.type === 'text' && typeof b.text === 'string' && b.text.trim()) turn.steps.push({ k: 'say', text: safe(b.text.trim(), 1500) })
        if (b?.type !== 'tool_use') continue
        const step = { k: 'do', tool: b.name, line: safe(callLine(b.name, b.input), 1200), path: slash(pathOf(b.input)), isError: false, out: '', t: at, ended: at }
        if (turn) turn.ended = at
        if (b.name === 'Skill') s.skills.add(String(b.input?.skill ?? b.input?.command ?? '').replace(/^\//, ''))
        turn.steps.push(step)
        open.set(b.id, step)
      }
      continue
    }
    const results = Array.isArray(content) ? content.filter(b => b?.type === 'tool_result') : []
    for (const r of results) {
      const step = open.get(r.tool_use_id)
      const out = textOf(r.content)
      if (turn) turn.ended = at
      if (step) Object.assign(step, { ended: at, isError: r.is_error === true, out: r.is_error === true ? ends(out.trim(), 700) : safe(out.trim(), 700) })
      if (turn && DENIED.test(out)) turn.denied.push({ line: step?.line ?? '', why: safe(SAID_WHY.exec(out)?.[1]?.trim() ?? '', 600) })
    }
    if (results.length > 0) continue
    const text = textOf(content).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
    if (text.startsWith('[Request interrupted') && turn) turn.isStopped = true
    const name = /<command-name>\/?([^<]+)<\/command-name>/.exec(text)?.[1]
    if (name) s.skills.add(name.trim())
    if (!text || j.isMeta || j.isCompactSummary || (j.origin?.kind !== undefined && !PERSON.has(j.origin.kind)) || NOT_TYPED.test(text)) continue
    if (BY_A_MOD.test(text)) {
      begin('', '', j) // what follows is not the work of the prompt before it
      continue
    }
    if (j.origin?.kind === 'human') isByHand = true
    begin(safe(text, 6000), safe(ownWords(text), 4000), j)
  }
  // An app built on the SDK can say that a person typed it.
  if (isByHand) s.isProgram = false
  return s.turns.length > 0 ? s : undefined
}

/**
 * Which sessions count. The ones a program started are not the person's words, so they stay out; but a chat in an app built
 * on the Agent SDK looks the same from outside, so those that went on with prompts of their own are counted apart.
 * `also` is 'apps' to keep those chats, 'scripted' to keep everything.
 */
export function byHand(sessions, also) {
  const mine = sessions.filter(s => !s.isAgent)
  const programs = mine.filter(s => s.isProgram)
  const shape = t => t.you.slice(0, 200).toLowerCase().replace(/[\d\s]+/g, ' ')
  const later = s => s.turns.filter(t => t.you).slice(1)
  // The same follow-up in three sessions is a script's too.
  const sent = new Map()
  for (const s of programs) for (const text of new Set(later(s).map(shape))) sent.set(text, (sent.get(text) ?? 0) + 1)
  const chats = programs.filter(s => later(s).some(t => sent.get(shape(t)) < 3))
  const kept = new Set(also === 'scripted' ? programs : also === 'apps' ? chats : [])
  const ids = new Set(mine.filter(s => !s.isProgram || kept.has(s)).map(s => s.id))
  return { sessions: sessions.filter(s => !s.isProgram || kept.has(s) || (s.isAgent && ids.has(s.id))), left: programs.length - kept.size, chats: chats.filter(s => !kept.has(s)) }
}

export function isInside(cwd, root) {
  const a = `${slash(cwd).toLowerCase().replace(/\/$/, '')}/`
  return a.startsWith(`${slash(root).toLowerCase().replace(/\/$/, '')}/`)
}

/** The file a fix means: a path from the project's own folder first, so CLAUDE.md is the project's and not the one in the home folder. */
export function pick(files, wanted, base) {
  const w = slash(wanted).replace(/^~(?=\/)/, slash(homedir())).replace(/^\.\//, '')
  const same = (a, b) => a.toLowerCase() === b.toLowerCase()
  // The end of a path is enough for a skill. For an instruction file it isn't: .claude/CLAUDE.md is not the one in the home folder.
  const isNear = f => f.file.toLowerCase().endsWith(`/${w.toLowerCase()}`) && (f.file.endsWith('/SKILL.md') || isInside(f.file, base))
  return files.find(f => same(f.file, `${slash(base).replace(/\/$/, '')}/${w}`)) ?? files.find(f => same(f.file, w)) ?? (w.includes('/') ? files.find(isNear) : undefined)
}

/** The instruction files Claude reads in this project today. */
export function instructions(root, home = claudeDir()) {
  const files = [join(home, 'CLAUDE.md')]
  if (root) {
    files.push(...['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md'].map(f => join(root, f)))
    files.push(...list(join(root, '.claude', 'rules')).filter(f => f.endsWith('.md')).map(f => join(root, '.claude', 'rules', f)))
  }
  const out = new Map()
  // CLAUDE.md can take in other files with @path; Claude reads those too.
  const add = (file, depth) => {
    if (out.has(slash(file)) || !existsSync(file) || !statSync(file).isFile()) return
    const text = readFileSync(file, 'utf8')
    out.set(slash(file), redact(text))
    if (depth >= 5) return
    for (const m of text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, ' ').matchAll(/(?:^|\s)@((?:~|\.{1,2})?[\w./-]+\.\w+)/g)) {
      const path = m[1].startsWith('~/') ? join(homedir(), m[1].slice(2)) : resolve(dirname(file), m[1])
      if ((root && isInside(path, root)) || isInside(path, home)) add(path, depth + 1)
    }
  }
  for (const f of files) add(f, 0)
  return [...out].map(([file, text]) => ({ file, text }))
}

/** Skills the person has: name, and what the description says. */
export function installedSkills(root, home = claudeDir()) {
  const out = new Map()
  for (const dir of [join(home, 'skills'), ...(root ? [join(root, '.claude', 'skills')] : [])])
    for (const name of list(dir)) {
      let text
      try {
        text = readFileSync(join(dir, name, 'SKILL.md'), 'utf8')
      } catch {
        continue
      }
      out.set(name, skillFrom(name, slash(join(dir, name, 'SKILL.md')), text))
    }
  return [...out.values()]
}
export function skillFrom(name, file, text) {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? ''
  const at = /^description:[ \t]*(?:[|>][-+]?[ \t]*)?(.*(?:\r?\n[ \t]+.*)*)/m.exec(front)?.[1] ?? ''
  return { name, file, front: redact(clip(front, 3000)), description: flat(at).replace(/^["']|["']$/g, ''), isAsked: /^disable-model-invocation:\s*true/m.test(front) }
}

/** What memory-recall kept of sessions Claude Code has deleted: only the person's prompts are used. */
export function olderAsks(roots, known, home = claudeDir()) {
  const out = []
  const dir = join(home, 'recall')
  const wants = roots?.map(r => slugOf(r).toLowerCase())
  for (const project of list(dir)) {
    if (wants && !wants.some(w => project.toLowerCase().startsWith(w))) continue
    for (const f of list(join(dir, project)).filter(n => /^\d{4}-\d\d\.\d+\.jsonl$/.test(n)))
      for (const row of readFileSync(join(dir, project, f), 'utf8').split('\n')) {
        if (!row.includes('"k":"ask"')) continue
        try {
          const p = JSON.parse(row)
          if (!known.has(p.s)) out.push({ session: p.s, t: p.t, own: ownWords(p.x) })
        } catch {
          // cut short
        }
      }
  }
  return out
}
