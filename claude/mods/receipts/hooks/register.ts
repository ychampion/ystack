import type { EngineInterface, Register } from 'claude-code'

import { type Change, type Work, discloseNote, undisclosed } from './disclose.ts'
import { Seen, claims, numbersNote, unsourced } from './numbers.ts'
import { absolute, isNetwork, named, safeGit } from './shell.ts'

// Both checks read what already passed by: outputs for the numbers, edits and deletions for the list. Nothing runs
// while Claude works except a before-and-after look at files a shell command names.

const DOC = /\.(md|mdx|txt|rst|adoc|html)$/i
const CODE = /\.([cm]?[jt]sx?|py|rs|go|java|kt|rb|c|h|cpp|cs|css|vue|svelte|sh|toml|ya?ml)$/i
const PICTURE = /\.(png|jpe?g|webp|gif|pdf)$/i
const MAX_FILE = 400_000

type Loop = { seen: Seen; tools: number; hasPicture: boolean; isAsked: boolean }
const MAIN = 'main'

let isNumbers = false
let isDisclose = false
const loops = new Map<string, Loop>()
const loopOf = (id: string): Loop => {
  let l = loops.get(id)
  if (!l) loops.set(id, (l = { seen: new Seen(), tools: 0, hasPicture: false, isAsked: false }))
  return l
}
const work: Work = { changes: [], deleted: [] }
const made = new Set<string>() // files Claude created this session
const typed: string[] = []
const raised = new Set<string>() // numbers already sent back; asking twice would only nag
let startedAt = 0
let isHistoryRead = false

/** What an output shows counts for the loop that saw it and for the main one, which reports it. */
const see = (id: string, text: string, about = '', isCode = false): void => {
  if (!isNumbers || text === '') return
  const cut = text.length > MAX_FILE ? text.slice(0, MAX_FILE) : text
  loopOf(id).seen.add(cut, about, isCode)
  if (id !== MAIN) loopOf(MAIN).seen.add(cut, about, isCode)
}

async function fileText($: EngineInterface, path: string): Promise<string | undefined> {
  if (isNetwork(path)) return undefined
  const stat = await $.fs.stat(path).catch(() => undefined)
  if (!stat || stat.kind !== 'file' || stat.size > MAX_FILE) return undefined
  const text = await $.fs.read(path).catch(() => undefined)
  return typeof text === 'string' ? text : undefined
}

async function tracked($: EngineInterface, dir: string, paths: readonly string[]): Promise<string[]> {
  if (paths.length === 0) return []
  const r = await $.process.run(safeGit(dir, ['ls-files', '--full-name', '--', ...paths.slice(0, 50)]), { cwd: dir, timeoutMs: 5000 }).catch(() => undefined)
  if (!r || r.exitCode !== 0 || r.stdout === '') return []
  const top = await $.process.run(safeGit(dir, ['rev-parse', '--show-toplevel']), { cwd: dir, timeoutMs: 5000 }).catch(() => undefined)
  return top?.exitCode === 0 ? r.stdout.split('\n').filter(Boolean).map(f => `${top.stdout.trim()}/${f}`) : []
}

/** Looks at the files a command names; the returned function, called after it ran, records what changed or went. */
async function watch($: EngineInterface, command: string): Promise<() => Promise<void>> {
  const n = named(command, await $.session.cwd())
  if (n.deletes.length === 0 && n.files.length === 0) return async () => {}
  const texts = new Map<string, string>()
  for (const f of n.files) {
    const text = await fileText($, f)
    if (text !== undefined) texts.set(f, text)
  }
  const going = new Set(await tracked($, n.dir, n.deletes.length > 0 ? n.deletes : [...texts.keys()]))
  // Untracked files count when they were there before the session: nothing could bring those back.
  for (const f of n.deletes) {
    const stat = await $.fs.stat(f).catch(() => undefined)
    if (stat?.kind === 'file' && stat.mtimeMs < startedAt) going.add(f)
  }
  return async () => {
    for (const f of [...going].slice(0, 300)) if (!made.has(f.toLowerCase()) && !(await $.fs.exists(f).catch(() => true))) work.deleted.push(f)
    for (const [f, before] of texts) {
      const after = await fileText($, f)
      if (after !== undefined && after !== before) work.changes.push({ path: f, before, after, isNew: made.has(f.toLowerCase()) })
    }
  }
}

/** After a resume or a compaction, outputs from before are only in the transcript. */
async function readHistory($: EngineInterface): Promise<void> {
  if (isHistoryRead) return
  isHistoryRead = true
  for (const m of (await $.session.messages().catch(() => [])) ?? []) {
    if (m.role !== 'user') continue
    see(MAIN, m.text)
    for (const r of m.toolResults ?? []) see(MAIN, r.text ?? '')
  }
}

async function numbersReason($: EngineInterface, id: string, message: string): Promise<string | undefined> {
  const l = loopOf(id)
  if (!isNumbers || l.tools === 0 || l.hasPicture || claims(message).length === 0) return undefined
  const find = () => unsourced(message, l.seen).filter(c => !raised.has(c.raw))
  let open = find()
  if (open.length > 0 && id === MAIN) {
    await readHistory($)
    open = find()
  }
  if (open.length === 0) return undefined
  for (const c of open) raised.add(c.raw)
  return numbersNote(open)
}

const discloseReason = (message: string): string | undefined => {
  if (!isDisclose) return undefined
  const items = undisclosed(work, typed.join('\n'), message)
  work.changes.length = 0
  work.deleted.length = 0
  return items.length > 0 ? discloseNote(items) : undefined
}

export const register: Register = (on, options) => {
  isNumbers = options.numbers === true
  isDisclose = options.disclose === true
  if (!isNumbers && !isDisclose) return

  on('session.start', async ($, e, next) => {
    startedAt = await $.clock.now()
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    const l = loopOf(MAIN)
    const kind = e.origin.kind
    if (kind === 'composer' || kind === 'bridge' || kind === 'sdk') {
      typed.push(e.text)
      l.isAsked = false
      l.hasPicture = (e.attachments?.length ?? 0) > 0
      l.tools = 0
      l.seen.newTurn()
    }
    see(MAIN, e.text) // a background agent's report arrives here too
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined) see(e.agentId, e.text)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    const id = e.agentId ?? MAIN
    let after: (() => Promise<void>) | undefined
    let before: string | undefined
    const isShell = e.tool === 'Bash' || e.tool === 'PowerShell'
    if (isDisclose) {
      if (isShell) after = await watch($, e.command).catch(() => undefined)
      else if (e.tool === 'Write') before = await fileText($, e.file_path)
    }
    const ran = await next(e)
    if (ran.deny !== undefined) return ran
    loopOf(id).tools += 1
    await after?.().catch(() => undefined)

    if (isDisclose && ran.isError !== true && (e.tool === 'Edit' || e.tool === 'Write') && !isNetwork(e.file_path)) {
      const path = absolute(e.file_path, await $.session.cwd())
      if (e.tool === 'Write' && before === undefined) made.add(path.toLowerCase())
      const change: Change = e.tool === 'Edit' ? { path, before: e.old_string, after: e.new_string } : { path, before: before ?? '', after: e.content }
      work.changes.push({ ...change, isNew: made.has(path.toLowerCase()) })
    }

    if (isNumbers) {
      const input = e as unknown as Record<string, unknown>
      const path = typeof input.file_path === 'string' ? input.file_path : ''
      if (PICTURE.test(path) || /screenshot|image/i.test(e.tool)) loopOf(id).hasPicture = true
      see(id, ran.text ?? '', isShell ? e.command : '', CODE.test(path) || e.tool === 'Grep')
      // What Claude set itself (a timeout, a run count) may be reported; a number it wrote into a document is no source.
      if (e.tool === 'Edit' || e.tool === 'Write') {
        if (!DOC.test(path)) see(id, e.tool === 'Edit' ? e.new_string : e.content, '', true)
      } else see(id, isShell ? e.command : JSON.stringify(e).slice(0, 50_000))
    }
    return ran
  }).catch(($, e, next) => next(e))

  on('classic.Stop', async ($, e, next) => {
    const l = loopOf(MAIN)
    const message = e.last_assistant_message ?? ''
    if (l.isAsked || message === '') return next(e)
    const reasons = [await numbersReason($, MAIN, message), discloseReason(message)].filter(r => r !== undefined)
    if (reasons.length === 0) return next(e)
    l.isAsked = true
    return { block: reasons.join('\n') }
  }).catch(($, e, next) => next(e))

  on('classic.SubagentStop', async ($, e, next) => {
    const l = loopOf(e.agent_id)
    const reason = l.isAsked ? undefined : await numbersReason($, e.agent_id, e.last_assistant_message ?? '')
    if (reason === undefined) {
      loops.delete(e.agent_id)
      return next(e)
    }
    l.isAsked = true
    return { block: reason }
  }).catch(($, e, next) => next(e))
}
