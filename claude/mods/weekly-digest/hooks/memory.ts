// memoryDiff: once a week, at most five notes worth moving to CLAUDE.md and five nobody uses. A list; each item waits for a yes.

import type { EngineInterface } from 'claude-code'

import type { MemoryItem } from '../types'
import { archiveNotes, findArchived, keepNote, readArchive, restoreNote } from './archive.ts'
import { DAY, type Note, type Usage, dayOf, idleNotes, lastUses, readNotes, scanUsage } from './usage.ts'

const MOST = 5
const OPEN_DAYS = 5 // opened on this many of the last 30 days
const IDLE_DAYS = 10 // working days; the first notes memory-recall's expireDays would take

const flatText = (s: string) => s.replace(/\s+/g, ' ').trim()
const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [])

/** The CLAUDE.md line for a note: its description, or its first sentence when that is long. None when neither is short enough. */
export function lineFor(description: string): string | undefined {
  const all = flatText(description)
  const text = all.length <= 220 ? all : (all.match(/^.{20,219}?[.!](?=\s)/)?.[0] ?? '')
  return text.length < 15 ? undefined : `- ${text.replace(/[.\s]+$/, '')}.`
}

/** One line of the file already holds most of the words. */
export function isCovered(line: string, file: string): boolean {
  const own = [...words(line)]
  return own.length > 0 && file.split('\n').some(l => {
    const there = words(l)
    return own.filter(w => there.has(w)).length >= own.length * 0.6
  })
}

/** Notes opened on many separate days, and seldom changed: a rule or a pointer, not the state of a project. */
export function toPromote(notes: readonly Note[], usage: Usage, now: number, claudeMd: string): MemoryItem[] {
  const opened = new Map<string, Set<string>>()
  const edited = new Map<string, Set<string>>()
  for (const u of usage.uses) {
    if (u.how === 'recall' || u.at < now - 30 * DAY) continue
    const into = u.how === 'edit' ? edited : opened
    for (const f of u.files) (into.get(f) ?? into.set(f, new Set()).get(f)!).add(dayOf(u.at))
  }
  const out: MemoryItem[] = []
  for (const n of notes) {
    const days = opened.get(n.file)?.size ?? 0
    if ((n.type !== 'feedback' && n.type !== 'reference') || days < OPEN_DAYS || (edited.get(n.file)?.size ?? 0) * 2 > days) continue
    const line = lineFor(n.description)
    if (line !== undefined && !isCovered(line, claudeMd)) out.push({ kind: 'promote', file: n.file, line, days, state: 'open' })
  }
  return out.sort((a, b) => b.days - a.days || a.file.localeCompare(b.file)).slice(0, MOST)
}

type Week = { at: number; items: MemoryItem[]; skipped: Record<string, number> }
const EMPTY: Week = { at: 0, items: [], skipped: {} }
export type Place = { root: string; projects: string } // the session's folder, and Claude Code's projects folder

const projectOf = (p: Place) => p.root.replace(/[\\/]+$/, '').replace(/[^A-Za-z0-9]/g, '-')
const dirOf = (p: Place) => `${p.projects}/${projectOf(p)}/memory`
const claudeMdOf = (p: Place) => `${p.root.replace(/\\/g, '/').replace(/\/+$/, '')}/CLAUDE.md`

async function readWeek($: EngineInterface, p: Place): Promise<Week> {
  return { ...EMPTY, ...((await $.store.get(`memory:${projectOf(p)}`)) as Partial<Week> | undefined) }
}
async function saveWeek($: EngineInterface, p: Place, w: Week): Promise<void> {
  await $.store.set(`memory:${projectOf(p)}`, w)
}

/** This week's list. Made anew when seven days are over; undefined when it isn't due and only a due one was asked for. */
export async function weekList($: EngineInterface, p: Place, isDueOnly: boolean): Promise<MemoryItem[] | undefined> {
  const now = await $.clock.now()
  const week = await readWeek($, p)
  if (now - week.at < 7 * DAY) return isDueOnly ? undefined : week.items
  await saveWeek($, p, { ...week, at: now }) // first, so that a second session doesn't read everything too
  const usage = await scanUsage($, dirOf(p).replace(/\/memory$/, ''), now - 90 * DAY)
  if (!usage) {
    await saveWeek($, p, week)
    throw new Error('the transcripts could not be read')
  }
  const skipped = Object.fromEntries(Object.entries(week.skipped).filter(([, at]) => now - at < 90 * DAY))
  const { keep } = await readArchive($, dirOf(p))
  const notes = await readNotes($, dirOf(p))
  // Only a CLAUDE.md that exists: starting one is the person's choice.
  const claudeMd = await $.fs.read(claudeMdOf(p)).catch(() => undefined)
  const promote = typeof claudeMd === 'string' ? toPromote(notes.filter(n => skipped[n.file] === undefined), usage, now, claudeMd) : []
  const used = new Map<string, number>()
  for (const u of usage.uses) for (const f of u.files) used.set(f, Math.max(used.get(f) ?? 0, u.at))
  const prune = idleNotes(notes.filter(n => !keep.includes(n.file)), lastUses(notes, used), usage.days, now, IDLE_DAYS)
  const items = [...promote, ...prune.slice(0, MOST).map((n): MemoryItem => ({ kind: 'prune', file: n.file, line: '', days: n.idle, state: 'open' }))]
  await saveWeek($, p, { at: now, items, skipped })
  return items
}

export type Answer = 'yes' | 'no' | 'undo'

async function carryOut($: EngineInterface, p: Place, item: MemoryItem, answer: Answer): Promise<string> {
  const dir = dirOf(p)
  if (item.kind === 'prune') {
    if (answer === 'yes') {
      const moved = await archiveNotes($, dir, [item.file], await $.clock.now())
      if (moved.length === 0) throw new Error(`${item.file} could not be moved: it is gone, or its line in MEMORY.md can't be told from another note's`)
      return `${item.file} moved to memory/.archive/. Undo brings it back.`
    }
    if (answer === 'no') {
      await keepNote($, dir, item.file)
      return `${item.file} stays and won't be listed again.`
    }
    const a = findArchived((await readArchive($, dir)).notes, item.file)
    if (!a) throw new Error(`${item.file} is not in the archive`)
    return (await restoreNote($, dir, a)) ?? `${item.file} and its line in MEMORY.md are back.`
  }
  if (answer === 'no') return `${item.file} stays a note.`
  const path = claudeMdOf(p)
  const text = await $.fs.read(path)
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  if (answer === 'yes') {
    const body = text.replace(/\s+$/, '')
    const isAfterList = /^\s*[-*+] /.test(body.split('\n').at(-1) ?? '')
    await $.fs.write(path, `${body}${body === '' ? '' : isAfterList ? eol : eol + eol}${item.line}${eol}`)
    return 'Added to the end of CLAUDE.md. Not committed. The note stays too.'
  }
  const lines = text.split('\n')
  const i = lines.findLastIndex(l => l.replace(/\r$/, '') === item.line)
  if (i < 0) throw new Error('that line is no longer in CLAUDE.md')
  lines.splice(i, 1)
  await $.fs.write(path, lines.join('\n'))
  return 'Taken out of CLAUDE.md again.'
}

/** One item's answer. An item answered once takes only an undo; nothing else ever changes a file. */
export async function settle($: EngineInterface, p: Place, n: number, answer: Answer): Promise<{ text: string; items: MemoryItem[] }> {
  const week = await readWeek($, p)
  const item = week.items[n - 1]
  if (!item) return { text: `There is no item ${n}. /digest memory lists them.`, items: week.items }
  if ((answer === 'undo') !== (item.state === 'done')) return { text: answer === 'undo' ? `Item ${n} has nothing to undo.` : `Item ${n} was already answered.`, items: week.items }
  const text = await carryOut($, p, item, answer).catch((err: unknown) => `Not done: ${String(err).replace(/^Error: /, '').slice(0, 200)}.`)
  if (text.startsWith('Not done')) return { text, items: week.items }
  const items = week.items.map((x, i): MemoryItem => (i === n - 1 ? { ...x, state: answer === 'yes' ? 'done' : answer === 'no' ? 'left' : 'open' } : x))
  const skipped = answer === 'no' ? { ...week.skipped, [item.file]: await $.clock.now() } : week.skipped
  await saveWeek($, p, { ...week, items, skipped })
  return { text, items }
}

export function headline(items: readonly MemoryItem[]): string {
  const up = items.filter(i => i.kind === 'promote').length
  const parts = [...(up > 0 ? [`${up} used often enough for CLAUDE.md`] : []), ...(items.length > up ? [`${items.length - up} nobody uses`] : [])]
  return parts.length === 0 ? 'No memory notes to move or prune this week.' : `Memory notes this week: ${parts.join(', ')}.`
}
export const about = (i: MemoryItem): string => (i.kind === 'promote' ? `${i.file}, opened on ${i.days} of the last 30 days. Line for CLAUDE.md:` : `${i.file}, unused for ${i.days} working days`)

export function listText(items: readonly MemoryItem[]): string {
  if (items.length === 0) return headline(items)
  const state = { open: '', done: ' (done)', left: ' (left as it is)' }
  return [headline(items), ...items.map((i, k) => `${k + 1}. ${about(i)}${state[i.state]}${i.line ? `\n   ${i.line}` : ''}`), 'Nothing changes without your yes: /digest memory yes <number>, no <number>, undo <number>, or the buttons in the pane.'].join('\n')
}
