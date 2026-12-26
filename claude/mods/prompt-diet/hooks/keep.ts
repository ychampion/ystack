import type { EngineInterface } from 'claude-code'

import { type SkillEntry, type Usage, isInteractiveUsage } from './diet.ts'

// What prompt-diet keeps between sessions. The store holds 4 MiB in all and refuses every write past that, so the
// full texts are kept once and shared (each session keeps only their ids), and old records are cleared.

export const KEEP_SESSIONS = 60
const KEEP_CATALOGS = 40
const TEXTS = 'texts'
type Texts = Record<string, SkillEntry>

/** Saves when it can. A store that refuses (full, or locked) must never stop the shortening itself. */
export async function trySet($: EngineInterface, key: string, value: unknown): Promise<boolean> {
  try {
    await $.store.set(key, value)
    return true
  } catch {
    return false
  }
}

/** A short id for one text (FNV-1a, two seeds): the same skill in two sessions is stored once. */
export function textId(e: SkillEntry): string {
  const s = `${e.kind ?? 'skill'}\0${e.label}\0${e.description}`
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193) >>> 0
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0
  }
  return a.toString(36) + b.toString(36)
}

const asTexts = (v: unknown): Texts => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Texts) : {})

/** Adds to the shared texts; another session may be writing them too, so a lost race is tried again. */
async function changeTexts($: EngineInterface, change: (t: Texts) => Texts | undefined): Promise<void> {
  for (let i = 0; i < 5; i++) {
    const held = await $.store.get(TEXTS, { isVersioned: true })
    const next = change(asTexts(held.value))
    if (!next) return
    const { isSet } = await $.store.set(TEXTS, next, { ifVersion: held.version })
    if (isSet) return
  }
}

const withEntries = (t: Texts, entries: readonly SkillEntry[]): Texts | undefined => {
  const fresh = entries.filter(e => !(textId(e) in t))
  return fresh.length === 0 ? undefined : { ...t, ...Object.fromEntries(fresh.map(e => [textId(e), e])) }
}

export async function saveCatalog($: EngineInterface, sid: string, entries: readonly SkillEntry[]): Promise<void> {
  await $.store.set(`names:${sid}`, entries.map(textId)) // first, so another session's clearing keeps the texts
  await changeTexts($, t => withEntries(t, entries))
}

export async function readCatalog($: EngineInterface, sid: string): Promise<SkillEntry[]> {
  const ids = await $.store.get(`names:${sid}`)
  if (Array.isArray(ids)) {
    const t = asTexts(await $.store.get(TEXTS))
    return ids.flatMap(id => t[String(id)] ?? [])
  }
  const whole = await $.store.get(`catalog:${sid}`) // as versions before 0.3.0 kept it
  return Array.isArray(whole) ? (whole as SkillEntry[]) : []
}

/** Clears what no longer matters. Keys come oldest first. `history` is every session's usage; `sid` is always kept. */
export async function prune($: EngineInterface, sid: string, history: readonly (Usage & { id: string })[]): Promise<void> {
  // Whole catalogs, one per session, are what filled the store: read them, free the room, then keep each text once.
  const old: { id: string; entries: SkillEntry[] }[] = []
  const catalogs = (await $.store.keys()).filter(k => k.startsWith('catalog:'))
  for (const key of catalogs) {
    const v = await $.store.get(key)
    if (Array.isArray(v)) old.push({ id: key.slice(8), entries: v as SkillEntry[] })
  }
  for (const key of catalogs) await $.store.delete(key)
  const moved = old.slice(-KEEP_CATALOGS)
  if (moved.length > 0) await changeTexts($, t => withEntries(t, moved.flatMap(c => c.entries)))
  for (const c of moved) await $.store.set(`names:${c.id}`, c.entries.map(textId), { ifVersion: 0 })

  // The newest sessions of each kind, so a burst of headless runs never pushes out the interactive history.
  const sorted = [...history].sort((a, b) => b.at - a.at)
  const gone = [true, false].flatMap(kind => sorted.filter(h => isInteractiveUsage(h) === kind).slice(KEEP_SESSIONS))
  for (const h of gone) if (h.id !== sid) await $.store.delete(`usage:${h.id}`)

  // A plan is also kept for sessions that never used a tool, so plans are counted by themselves.
  const keys = await $.store.keys()
  const beyond = (prefix: string, n: number) => keys.filter(k => k.startsWith(prefix) && k !== prefix + sid).slice(0, -n)
  for (const key of beyond('plan:', KEEP_SESSIONS * 2)) await $.store.delete(key)
  const namesGone = beyond('names:', KEEP_CATALOGS)
  if (namesGone.length === 0) return
  for (const key of namesGone) await $.store.delete(key)
  const used = new Set<string>()
  for (const key of await $.store.keys()) if (key.startsWith('names:')) for (const id of ((await $.store.get(key)) as string[] | undefined) ?? []) used.add(id)
  await changeTexts($, t => {
    const kept = Object.entries(t).filter(([id]) => used.has(id))
    return kept.length === Object.keys(t).length ? undefined : Object.fromEntries(kept)
  })
}
