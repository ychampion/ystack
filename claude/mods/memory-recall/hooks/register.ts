import type { EngineInterface, Register } from 'claude-code'

import { type NoteFile, auditMemory, formatAudit, namedPaths } from './audit.ts'
import { type Entry, type Index, buildIndex, focus, headIndex, match, matchPrompt, parseNote, projectDir, promptPointer } from './index.ts'
import { findArchived, readArchive } from './archive.ts'
import { type Folder, archiveCommand, markDay, markUsed, sweep } from './expiry.ts'
import { notesNamed } from './usage.ts'
import { type Ask, gather, isBuilt, open, recall, stillTalkedOf } from './journal.ts'
import { type Correction, DRAFT_SYSTEM, alike, correctionsIn, draftInput, draftText, draftedRule, isWritten, readCorrections } from './draft.ts'
import { type Uses, COVERED_SYSTEM, counted, coveredInput, coveredNote, didNotHold, isCheckable, isRepeatedCorrection, saidBefore, staleTag, unusedNotes } from './trust.ts'

type Indexes = { all: Index; notes: Index }

let indexes: Indexes | undefined
let building: Promise<Indexes> | undefined
const told = new Set<string>()
let own: Set<string> | undefined // this session's memory folders: its project's and the home folder's
let recallOnPrompt = true
let expireDays = 0
let isHistoryOn = false
let toldOfRecall = false
let lookedOn = 0 // when this session last looked for notes to archive
let folder: Folder | undefined
let offer: string | undefined // a drafted CLAUDE.md line, offered when this turn ends

/** Prompts that start or steer a task: typed, sent from a phone, or an SDK host's turn. Not notifications or peers. */
const TYPED = new Set(['composer', 'bridge', 'sdk'])

const RECALL = 'mcp__memory-recall__recall'
const ABOUT_RECALL = `memory-recall: the tool ${RECALL} searches everything done on this machine before: notes (archived ones too), old sessions, commits and why they were made. Use it before you change or explain something you didn't build in this session, when earlier work is mentioned, and before you call something unknown or start it over.`

type Asked = Ask & { open?: string }
async function answer($: EngineInterface, a: Asked): Promise<string> {
  const h = await home($)
  const also = Array.isArray(a.also) ? a.also.slice(0, 5).map(String) : []
  return (a.open ? open($, h, String(a.open)) : recall($, h, { ...a, query: String(a.query ?? ''), also })).catch((err: unknown) => `recall: the search failed: ${String(err).slice(0, 200)}`)
}

async function home($: EngineInterface): Promise<string> {
  return ((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '').replace(/\\/g, '/')
}

async function load($: EngineInterface): Promise<Indexes> {
  const h = await home($)
  const notes: Entry[] = []
  const projects = await $.fs.list(`${h}/.claude/projects`).catch(() => [])
  for (const p of projects) {
    if (p.kind !== 'dir') continue
    const dir = `${h}/.claude/projects/${p.name}/memory`
    // An archived note is still found, so one that turns out to be needed is offered back.
    for (const at of expireDays > 0 ? [dir, `${dir}/.archive`] : [dir]) {
      const files = await $.fs.list(at).catch(() => [])
      for (const f of files) {
        if (f.kind !== 'file' || !f.name.endsWith('.md') || f.name === 'MEMORY.md') continue
        const text = await $.fs.read(`${at}/${f.name}`).catch(() => undefined)
        const e = typeof text === 'string' ? parseNote(`${at}/${f.name}`, text, false) : undefined
        if (e) notes.push({ ...e, project: p.name })
        if (notes.length > 3000) break
      }
    }
  }
  const skills: Entry[] = []
  const listed = await $.fs.list(`${h}/.claude/skills`).catch(() => [])
  for (const s of listed) {
    if (s.kind !== 'dir' && !s.isLink) continue
    const path = `${h}/.claude/skills/${s.name}/SKILL.md`
    const text = await $.fs.read(path).catch(() => undefined)
    const e = typeof text === 'string' ? parseNote(path, text.slice(0, 4000), true) : undefined
    if (e) skills.push({ ...e, name: `skill ${e.name}` })
  }
  return { all: buildIndex([...notes, ...skills]), notes: headIndex(notes) }
}

const ready = ($: EngineInterface) => (indexes ? Promise.resolve(indexes) : (building ??= load($).then(i => (indexes = i))))

async function ownFolders($: EngineInterface) {
  own ??= new Set([projectDir(await $.session.root()), projectDir(await home($))])
  return own
}

async function ownFolder($: EngineInterface): Promise<Folder> {
  const project = projectDir(await $.session.root())
  const h = await home($)
  return (folder ??= { project, dir: `${h}/.claude/projects/${project}/memory`, ...(isHistoryOn ? { talkedOf: (names, since) => stillTalkedOf($, h, names, since) } : {}) })
}

/** With expireDays: a use of this project's notes restarts their clock. Lost ones are caught by the next. */
async function used($: EngineInterface, text: string): Promise<void> {
  const f = await ownFolder($)
  const files = notesNamed(text, f.project)
  if (files.length > 0) await markUsed($, f, files).catch(() => undefined)
}

/** Once a day, behind a typed prompt: at session start a dialog would hide the message. */
async function expire($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  if (now - lookedOn < 3_600_000) return
  // Without the old sessions the first list would say that every note is in use, and the first move would come unannounced.
  if (isHistoryOn && !(await isBuilt($, await home($)))) return
  lookedOn = now
  const f = await ownFolder($)
  await markDay($, f)
  await ready($) // never move notes from under a half-built index
  const said = await sweep($, f, expireDays)
  indexes = building = undefined
  if (said !== undefined) $.ui.toast(said, { timeoutMs: 15_000 })
}

/** Counted so /memory-audit can say which notes nobody uses. Never in the way of the recall itself. */
async function count($: EngineInterface, paths: readonly string[]): Promise<void> {
  try {
    const uses = (await $.store.get('uses')) as Uses | undefined
    await $.store.set('uses', counted(uses, paths, await $.clock.now()))
    if (expireDays > 0) await used($, paths.join('\n'))
  } catch {
    // a lost count is fine
  }
}

/** What to say beside a note whose text names files that no longer exist. */
async function tagsFor($: EngineInterface, paths: readonly string[]): Promise<Map<string, string>> {
  const h = await home($)
  const tags = new Map<string, string>()
  for (const path of paths) {
    const text = await $.fs.read(path).catch(() => undefined)
    if (typeof text !== 'string') continue
    const gone: string[] = []
    for (const p of namedPaths(text).filter(p => isCheckable(p, h)).slice(0, 12)) {
      if (!(await $.fs.exists(p.startsWith('~') ? `${h}${p.slice(1)}` : p).catch(() => true))) gone.push(p)
    }
    const tag = staleTag(gone)
    const archived = path.match(/\/\.archive\/([^/]+)\.md$/)?.[1]
    if (archived !== undefined) tags.set(path, `${tag} [archived; if it helps, tell the user /memory-archive restore ${archived} brings it back]`)
    else if (tag !== '') tags.set(path, tag)
  }
  return tags
}

async function auditFolder($: EngineInterface, dir: string, h: string): Promise<{ text: string; count: number }> {
  const files = await $.fs.list(dir).catch(() => [])
  const notes: NoteFile[] = []
  for (const f of files) {
    if (f.kind !== 'file' || !f.name.endsWith('.md') || f.name === 'MEMORY.md') continue
    const text = await $.fs.read(`${dir}/${f.name}`).catch(() => undefined)
    if (typeof text === 'string') notes.push({ file: f.name, text })
  }
  const index = files.some(f => f.name === 'MEMORY.md') ? await $.fs.read(`${dir}/MEMORY.md`).catch(() => undefined) : undefined
  const missing = new Set<string>()
  let checked = 0
  for (const n of notes) {
    for (const p of namedPaths(n.text)) {
      if (!isCheckable(p, h)) continue
      if (checked++ >= 400) break
      const real = p.startsWith('~') ? `${h}${p.slice(1)}` : p
      if (!(await $.fs.exists(real).catch(() => true))) missing.add(p)
    }
  }
  const audit = auditMemory(notes, typeof index === 'string' ? index : undefined, missing)
  const archived = await readArchive($, dir).then(a => a.notes, () => [])
  audit.brokenLinks = audit.brokenLinks.filter(b => !findArchived(archived, b.link))
  const uses = (await $.store.get('uses').catch(() => undefined)) as Uses | undefined
  const unused = unusedNotes(uses, notes.map(n => `${dir}/${n.file}`), await $.clock.now())
  return { text: formatAudit(dir, audit, notes.length, typeof index === 'string', unused), count: notes.length }
}

/** Everything the instruction files say, to see whether a drafted line is already there. */
async function instructions($: EngineInterface): Promise<string> {
  const root = (await $.session.root()).replace(/\\/g, '/')
  const out: string[] = []
  for (const path of [`${root}/CLAUDE.md`, `${root}/CLAUDE.local.md`, `${root}/.claude/CLAUDE.md`, `${root}/AGENTS.md`, `${await home($)}/.claude/CLAUDE.md`]) {
    const text = await $.fs.read(path).catch(() => undefined)
    if (typeof text === 'string') out.push(text)
  }
  return out.join('\n')
}

/** Remembers a correction for this folder, and hands back the earlier ones that may be the same. */
async function earlierCorrections($: EngineInterface, text: string): Promise<Correction[]> {
  const now = correctionsIn(text)
  if (now.length === 0) return []
  const key = `corrections:${projectDir(await $.session.root())}`
  const past = readCorrections(await $.store.get(key).catch(() => undefined))
  const at = await $.clock.now()
  await $.store.set(key, [...past, ...now.map(t => ({ text: t, at }))].slice(-100))
  return alike(now, past)
}

export const register: Register = (on, options) => {
  isHistoryOn = options.history === true
  const isDraftOn = options.draftRule === true
  recallOnPrompt = options.recallOnPrompt !== false
  expireDays = typeof options.expireDays === 'number' && options.expireDays > 0 ? Math.ceil(options.expireDays) : 0

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'memory-audit',
      description: 'Report broken [[links]], index problems, likely duplicates and stale paths in memory notes (changes nothing)',
      argumentHint: '[all]',
    })
    // Turned off again, the command stays for as long as there is something to bring back.
    if (expireDays > 0 || (await $.fs.exists(`${(await ownFolder($)).dir}/.archive/archive.json`).catch(() => false))) {
      await $.command.register({ name: 'memory-archive', description: 'Notes that expireDays moved to memory/.archive/: list them, or bring one back', argumentHint: '[restore <name|all> | keep <name> | now]' })
    }
    if (expireDays > 0) void ownFolder($).then(f => markDay($, f)).catch(() => undefined)
    if (isHistoryOn) {
      await $.tool.register({
        name: 'recall',
        description:
          'Search everything done on this machine before: memory notes (archived ones too), what was asked, reported and decided in old sessions and by their subagents, and commits with the reason for them. ' +
          'Use it before you change or explain something you did not build in this session, when the person mentions earlier work, before you call something unknown, and before you rebuild or retry something. ' +
          'It matches words, not meaning: use the words the old work would have used (feature, file, command, error, product name) and put other phrasings in "also". Not found the first time? Try again in other words. ' +
          'Finds are dated and may be outdated: what you act on, check in the code.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'What to look for, 2 to 8 telling words' },
            also: { type: 'array', items: { type: 'string' }, description: 'Other phrasings of the same question, up to 5' },
            project: { type: 'string', description: 'Only this project or folder name (part of it is enough)' },
            since: { type: 'string', description: 'Only from this day on, YYYY-MM-DD' },
            until: { type: 'string', description: 'Only up to this day, YYYY-MM-DD' },
            limit: { type: 'number', description: 'How many finds, 8 unless given' },
            open: { type: 'string', description: 'Instead of searching: the id printed after "open:" in a find, to read what was said around it' },
          },
        },
        isDeferred: false,
        isReadOnly: true,
        isConcurrencySafe: true,
      })
      await $.command.register({ name: 'recall', description: 'Search old sessions, notes (archived too) and commits', argumentHint: '<words>' })
    }
    void ready($) // build in the background; the first prompt or error waits for it at most once
    return started
  })

  on('tool.call', async ($, e, next) => {
    // Here and not in a hook of its own: a second tool.call hook sends the type checker out of memory.
    if (isHistoryOn && String(e.tool) === RECALL) return { result: await answer($, e as unknown as Asked) }
    const ran = await next(e)
    if (e.tool === 'Read' && /[\\/]memory[\\/][^\\/]+\.md$/i.test(e.file_path)) void count($, [e.file_path.replace(/\\/g, '/')])
    if (expireDays > 0 && ran.deny === undefined) {
      if (e.tool === 'Edit' || e.tool === 'Write') void used($, e.file_path)
      else if (e.tool === 'Bash' || e.tool === 'PowerShell') void used($, e.command)
      // Claude may still hold an old MEMORY.md, or follow a [[link]]: say where the note went.
      const gone = e.tool === 'Read' && ran.isError === true ? e.file_path.replace(/\\/g, '/').match(/^(.*\/memory)\/([^/]+\.md)$/) : null
      const isOwn = gone?.[1]?.toLowerCase() === (await ownFolder($)).dir.toLowerCase()
      const a = gone && isOwn ? findArchived(await readArchive($, gone[1]!).then(a => a.notes, () => []), gone[2]!) : undefined
      if (a && ran.isError === true) return { ...ran, context: [...(ran.context ?? []), `memory-recall: that note was archived because nobody used it. It is at ${gone![1]}/.archive/${a.stored}; if it helps, tell the user /memory-archive restore ${a.file.replace(/\.md$/, '')} brings it back.`] }
    }
    if (ran.isError !== true || typeof ran.text !== 'string' || ran.text.length < 12) return ran
    const idx = (await ready($)).all
    // The error itself, not the command: a long command's paths and cmdlet names matched generic notes (seen live).
    const hits = match(idx, focus(ran.text), 2, await ownFolders($)).filter(m => !told.has(m.entry.path))
    if (hits.length === 0) return ran
    for (const h of hits) told.add(h.entry.path)
    const paths = hits.map(h => h.entry.path)
    void count($, paths)
    const tags = await tagsFor($, paths)
    const lines = hits.map(h => `- ${h.entry.name}: ${h.entry.description} (${h.entry.path})${tags.get(h.entry.path) ?? ''}`)
    return {
      ...ran,
      context: [
        ...(ran.context ?? []),
        `memory-recall: this error resembles something already learned. Read the note if it fits; ignore it if it does not.\n${lines.join('\n')}`,
      ],
    }
  })

  if (isHistoryOn) {
    on('command.run', { command: 'recall' }, async ($, e) => ({ text: await recall($, await home($), { query: e.args }) }))
    // An agent sees only its brief: without this line it never learns the tool is there.
    on('agent.spawn', async ($, e, next) => next(e.fork || e.resume !== undefined || e.prompt.includes(RECALL) ? e : { ...e, prompt: `${e.prompt}\n\n${ABOUT_RECALL}` })).catch(($, e, next) => next(e))
    on('session.compact', async ($, e, next) => {
      const done = await next(e)
      toldOfRecall = false // the line may not have survived
      return done
    })
  }

  // Task-start recall: a strong match between a typed request and a note's name and description adds a short pointer.
  on('prompt.submit', async ($, typed, next) => {
    let e = typed
    if (isHistoryOn && !e.command && !e.isMeta && TYPED.has(e.origin.kind)) {
      if (!toldOfRecall) e = { ...e, context: [...(e.context ?? []), ABOUT_RECALL] }
      toldOfRecall = true
    }
    const isTyped = !e.command && (e.origin.kind === 'composer' || e.origin.kind === 'bridge')
    const isGathering = isHistoryOn && !e.command && !e.isMeta && TYPED.has(e.origin.kind) && e.origin.kind !== 'sdk'
    // In this order: which notes are still in use is read from what was gathered.
    if (isGathering || (expireDays > 0 && isTyped))
      $.clock.after(0, () => void (isGathering ? home($).then(h => gather($, h)) : Promise.resolve()).catch(() => undefined).then(() => (expireDays > 0 && isTyped ? expire($) : undefined)).catch(() => undefined))
    if ((!recallOnPrompt && !isDraftOn) || e.command || e.isMeta || !TYPED.has(e.origin.kind) || e.text.trim().length < 15) return next(e)
    const { notes } = await ready($)
    const own = await ownFolders($)
    offer = undefined
    const earlier = isDraftOn ? await earlierCorrections($, e.text).catch(() => []) : []
    if (isRepeatedCorrection(e.text) || earlier.length > 0) {
      const mine = saidBefore(notes.entries, own)
      const r =
        mine.length > 0 || isDraftOn
          ? await $.model
              .complete({ model: await $.session.model(), system: isDraftOn ? DRAFT_SYSTEM : COVERED_SYSTEM, prompt: isDraftOn ? draftInput(e.text, earlier, mine) : coveredInput(e.text, mine), maxTokens: 1000, timeoutMs: 20_000 })
              .catch(() => undefined)
          : undefined
      const broken = r?.isAnswered ? coveredNote(isDraftOn ? (r.text.trim().split(/\r?\n/)[0] ?? '') : r.text, mine) : undefined
      const rule = isDraftOn && !broken && r?.isAnswered ? draftedRule(r.text, [e.text, ...earlier.map(c => c.text)].join('\n')) : undefined
      if (rule !== undefined && !isWritten(rule, await instructions($))) offer = draftText(rule, earlier.at(-1)?.at, await $.clock.now())
      if (broken) {
        told.add(broken.path)
        void count($, [broken.path])
        return next({ ...e, context: [...(e.context ?? []), didNotHold(broken.name, broken.path)] })
      }
    }
    if (!recallOnPrompt) return next(e)
    const hits = matchPrompt(notes, e.text, 3, own).filter(m => !told.has(m.entry.path))
    const pointer = promptPointer(hits, 3, await tagsFor($, hits.map(h => h.entry.path)))
    if (pointer === undefined) return next(e)
    for (const h of hits.slice(0, 3)) if (pointer.includes(`(${h.entry.path})`)) told.add(h.entry.path)
    void count($, hits.map(h => h.entry.path).filter(p => told.has(p)))
    return next({ ...e, context: [...(e.context ?? []), pointer] })
  }).catch(($, e, next) => next(e))

  if (isDraftOn) {
    on('classic.Stop', async ($, e, next) => {
      const text = offer
      offer = undefined
      if (text !== undefined) {
        $.ui.toast(`memory-recall: you have said this before and nothing holds it. ${text}`, { timeoutMs: 12_000 })
        void $.prompt.suggest({ text })
      }
      return next(e)
    }).catch(($, e, next) => next(e))
  }

  on('command.run', { command: 'memory-archive' }, async ($, e) => {
    if (isHistoryOn && e.args.trim() === 'now' && !(await isBuilt($, await home($)))) return { text: 'The old sessions are still being read for the first time. Try again in a few minutes.' }
    const f = await ownFolder($)
    const text = await archiveCommand($, f, expireDays, e.args).catch((err: unknown) => `Nothing more was changed: ${String(err).slice(0, 200)}`)
    indexes = building = undefined
    return { text }
  })

  on('command.run', { command: 'memory-audit' }, async ($, e) => {
    const h = await home($)
    if (e.args.trim() === 'all') {
      const projects = (await $.fs.list(`${h}/.claude/projects`).catch(() => [])).filter(p => p.kind === 'dir')
      const reports: string[] = []
      for (const p of projects) {
        const r = await auditFolder($, `${h}/.claude/projects/${p.name}/memory`, h)
        if (r.count > 0) reports.push(r.text)
      }
      return { text: reports.length > 0 ? reports.join('\n\n') : 'No memory notes found in any project.' }
    }
    if (e.args.trim() !== '') return { text: 'Use /memory-audit for this project’s memory folder, or /memory-audit all for every project’s.' }
    const dir = `${h}/.claude/projects/${projectDir(await $.session.root())}/memory`
    const r = await auditFolder($, dir, h)
    return { text: r.count > 0 ? r.text : `No memory notes in ${dir}.` }
  })
}
