// expireDays: notes nobody used for that many days on which Claude ran here move to memory/.archive/. Never deleted, never
// on the first run (that one only lists them), and /memory-archive restore puts a note and its index line back.

import type { EngineInterface } from 'claude-code'

import { archiveNotes, findArchived, keepNote, readArchive, restoreNote } from './archive.ts'
import { DAY, type Idle, dayOf, idleNotes, lastUses, readNotes, scanUsage } from './usage.ts'

type State = {
  days: string[] // days Claude ran in this project
  used: Record<string, number> // note file to its last use
  floor: number // no note counts as unused from before this; 0 unless the transcripts could not be read
  scanAt?: number // a first scan is running since then
  listedFor?: number // the limit the first list was made for: a shorter one gets a list of its own
  doneOn?: string // the day of the last list or move
}
const EMPTY: State = { days: [], used: {}, floor: 0 }
const names = (list: readonly { file: string }[], most = 5) => list.slice(0, most).map(n => n.file.replace(/\.md$/, '')).join(', ') + (list.length > most ? ` and ${list.length - most} more` : '')
const count = (n: number) => `${n} note${n === 1 ? '' : 's'}`

/** talkedOf: with the history option, which notes' subjects still come up in the work. Those don't age. */
export type Folder = { project: string; dir: string; talkedOf?: (names: readonly string[], since: number) => Promise<Set<string>> }

async function change($: EngineInterface, project: string, fn: (s: State) => State | undefined): Promise<State | undefined> {
  for (let k = 0; k < 5; k++) {
    const { value, version } = await $.store.get(`expiry:${project}`, { isVersioned: true })
    const next = fn({ ...EMPTY, ...(value as Partial<State> | undefined) })
    if (!next) return undefined
    if ((await $.store.set(`expiry:${project}`, next, { ifVersion: version })).isSet) return next
  }
  return undefined
}

/** A day counts once Claude runs on it, so a holiday empties nothing. */
export async function markDay($: EngineInterface, f: Folder): Promise<void> {
  const today = dayOf(await $.clock.now())
  await change($, f.project, s => (s.days.includes(today) ? undefined : { ...s, days: [...s.days, today].sort().slice(-400) }))
}

export async function markUsed($: EngineInterface, f: Folder, files: readonly string[]): Promise<void> {
  const now = await $.clock.now()
  await change($, f.project, s => ({ ...s, used: { ...s.used, ...Object.fromEntries(files.map(n => [n, now])) } }))
}

async function idle($: EngineInterface, f: Folder, s: State, limit: number): Promise<Idle[]> {
  const { keep } = await readArchive($, f.dir)
  const notes = (await readNotes($, f.dir)).filter(n => !keep.includes(n.file))
  const last = lastUses(notes, new Map(Object.entries(s.used)))
  for (const [file, at] of last) if (at < s.floor) last.set(file, s.floor)
  const now = await $.clock.now()
  const due = idleNotes(notes, last, s.days, now, limit)
  if (due.length === 0 || !f.talkedOf) return due
  const alive = await f.talkedOf(due.map(n => n.name), now - limit * DAY)
  return due.filter(n => !alive.has(n.name))
}

/** The first run: finds each note's last use in the transcripts and only says what would go. */
async function firstList($: EngineInterface, f: Folder, limit: number): Promise<string | undefined> {
  const now = await $.clock.now()
  const claim = await change($, f.project, s => (s.scanAt !== undefined && now - s.scanAt < 15 * 60_000 ? undefined : { ...s, scanAt: now }))
  if (!claim) return undefined // another session is at it
  const found = await scanUsage($, f.dir.replace(/\/memory$/, ''), now - Math.max(90, limit * 7) * DAY)
  const s = await change($, f.project, ({ scanAt: _, ...s }) => {
    const used = { ...s.used }
    for (const u of found?.uses ?? []) for (const n of u.files) used[n] = Math.max(used[n] ?? 0, u.at)
    return { ...s, used, days: [...new Set([...s.days, ...(found?.days ?? [])])].sort().slice(-400), floor: found ? s.floor : now, listedFor: limit, doneOn: dayOf(now) }
  })
  if (!s) return undefined
  if (!found) return `memory-recall: the transcripts could not be read, so every note counts as used today. After ${limit} days of work here, unused ones move to memory/.archive/.`
  const due = await idle($, f, s, limit)
  if (due.length === 0) return `memory-recall: expireDays is on. No note here has gone unused for ${limit} working days.`
  return `memory-recall: ${count(due.length)} unused for ${limit}+ working days would move to memory/.archive/ from tomorrow: ${names(due)}. Nothing moved yet. /memory-archive lists them, /memory-archive keep <name> keeps one.`
}

/** Once a day (or when asked): the first time a list, after that the move. Answers what to tell the person, if anything. */
export async function sweep($: EngineInterface, f: Folder, limit: number, isAsked = false): Promise<string | undefined> {
  const today = dayOf(await $.clock.now())
  const s = { ...EMPTY, ...((await $.store.get(`expiry:${f.project}`)) as Partial<State> | undefined) }
  if (s.listedFor === undefined || limit < s.listedFor) return (await readNotes($, f.dir)).length > 0 ? firstList($, f, limit) : undefined
  const mine = await change($, f.project, s => (s.doneOn === today && !isAsked ? undefined : { ...s, doneOn: today }))
  if (!mine) return undefined
  const moved = await archiveNotes($, f.dir, (await idle($, f, mine, limit)).map(n => n.file), await $.clock.now())
  if (moved.length === 0) return undefined
  return `memory-recall: ${count(moved.length)} unused for ${limit}+ working days moved to memory/.archive/: ${names(moved.map(file => ({ file })))}. /memory-archive restore <name> brings one back.`
}

/** /memory-archive. `limit` 0: expireDays is off, and only what was archived before can be seen and restored. */
export async function archiveCommand($: EngineInterface, f: Folder, limit: number, args: string): Promise<string> {
  const [verb = '', ...rest] = args.trim().split(/\s+/)
  const name = rest.join(' ')
  const { notes: list } = await readArchive($, f.dir)
  if (verb === 'restore' && name !== '') {
    const picked = name === 'all' ? [...list].reverse() : [findArchived(list, name)].filter(a => a !== undefined)
    if (picked.length === 0) return `No archived note called "${name}". /memory-archive lists them.`
    const problems: string[] = []
    for (const a of picked) {
      const problem = await restoreNote($, f.dir, a)
      if (problem) problems.push(problem)
    }
    await markUsed($, f, picked.map(a => a.file))
    const back = picked.length - problems.length
    return [...(back > 0 ? [`Restored ${name === 'all' ? count(back) : picked[0]!.file} and its line in MEMORY.md.`] : []), ...problems].join('\n')
  }
  if (limit > 0 && verb === 'keep' && name !== '') {
    const flat = (s: string) => s.toLowerCase().replace(/\.md$/, '').replace(/[^\p{L}\p{N}]+/gu, '')
    const note = (await readNotes($, f.dir)).find(n => flat(n.file) === flat(name) || flat(n.name) === flat(name))
    if (!note) return `No note called "${name}" in ${f.dir}.`
    await keepNote($, f.dir, note.file)
    return `${note.file} stays, however long it goes unused.`
  }
  if (limit > 0 && verb === 'now') return ((await sweep($, f, limit, true)) ?? 'Nothing to move.').replace(/^memory-recall: /, '')
  if (verb !== '') return `Use /memory-archive, /memory-archive restore <name|all>${limit > 0 ? ', /memory-archive keep <name> or /memory-archive now' : ''}.`
  const out = [list.length === 0 ? 'No archived notes in this project.' : `Archived (${list.length}), back with /memory-archive restore <name>:`, ...list.map(a => `- ${a.stored} (${dayOf(a.at)})`)]
  if (limit > 0) {
    const s = { ...EMPTY, ...((await $.store.get(`expiry:${f.project}`)) as Partial<State> | undefined) }
    const due = s.listedFor === undefined ? [] : await idle($, f, s, limit)
    out.push('', s.listedFor === undefined ? 'Not looked at yet: the first list comes with your next prompt, or with /memory-archive now.' : due.length === 0 ? 'Nothing is due to go.' : `Next to go (${due.length}), kept with /memory-archive keep <name>:`)
    out.push(...due.map(n => `- ${n.file} (unused for ${n.idle} working days)`))
  }
  return out.join('\n')
}
