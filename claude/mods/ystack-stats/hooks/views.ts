// The words of /ystack-stats cache, mods and models, from the per-file bills. No engine calls.

import type { ViewLine } from '../types'
import { type Cause, type Move, OTHER_HOOKS, type Sum, type Task, settled } from './bill.ts'
import type { Entry } from './core.ts'
import { modelKey } from './prices.ts'

const M = (x: number) => (Math.abs(x) >= 10e6 ? `${Math.round(x / 1e6).toLocaleString('en-US')}M` : Math.abs(x) >= 1e5 ? `${(x / 1e6).toFixed(1)}M` : k(x))
const k = (x: number) => (Math.abs(x) >= 1000 ? `${Math.round(x / 1000)}k` : String(Math.round(x)))
const pct = (x: number) => (x > 0 && x < 0.01 ? 'under 1%' : `${Math.round(x * 100)}%`)
const share = (part: number, whole: number) => (whole > 0 ? part / whole : 0)
export const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length === 0 ? 0 : s.length % 2 ? (s[mid] ?? 0) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2
}
const sum = (xs: readonly number[]) => xs.reduce((n, x) => n + x, 0)

const CAUSES: Record<Cause, { name: string; fix: string }> = {
  idle: { name: 'you came back after the cache had lapsed', fix: 'hand off or start fresh before a long break' },
  wait: { name: 'a wait inside a run outlived the cache', fix: 'split waits into slices shorter than the cache life (an hour in the main session, 5 minutes in subagents)' },
  compaction: { name: 'compaction', fix: 'each one sends all baggage again: see the table below' },
  handoff: { name: 'handoff', fix: 'the price of starting small again: see what it saved below' },
  'model switch': { name: 'model switched mid-session', fix: 'switch in a fresh session' },
  'effort switch': { name: 'effort switched mid-session', fix: 'set the effort before the first message' },
  'prefix changed': { name: 'the start of the prompt changed', fix: 'a tool, server or instruction changed while the session ran' },
}

/** Files with calls inside the window: the rest hold only older numbers. */
const inWindow = (all: readonly Entry[]) => all.filter(e => e.n > 0)

export function cacheLines(all: readonly Entry[], days: number): ViewLine[] {
  const entries = inWindow(all)
  const L: ViewLine[] = []
  const total = sum(entries.map(e => e.real)) || 1
  const causes = new Map<string, { who: string; cause: Cause; n: number; cost: number }>()
  const sessions = new Map<string, { folder: string; miss: number; bag: number; by: Map<Cause, number> }>()
  const bag = new Map<string, Sum>()
  const moves: { who: string; m: Move }[] = []
  for (const e of entries) {
    const b = settled(e.bill)
    const who = e.kind === 'main' ? 'main' : 'subagents'
    const s = sessions.get(e.session) ?? { folder: '', miss: 0, bag: 0, by: new Map() }
    if (e.kind === 'main' || !s.folder) s.folder = e.folder || s.folder
    for (const [cause, [n, cost]] of Object.entries(b.miss) as [Cause, [number, number]][]) {
      const c = causes.get(`${who}:${cause}`) ?? { who, cause, n: 0, cost: 0 }
      c.n += n
      c.cost += cost
      causes.set(`${who}:${cause}`, c)
      s.miss += cost
      s.by.set(cause, (s.by.get(cause) ?? 0) + cost)
    }
    for (const [name, [n, chars, cost]] of Object.entries(b.bag)) {
      const g = bag.get(name) ?? [0, 0, 0]
      bag.set(name, [g[0] + n, g[1] + chars, g[2] + cost])
      s.bag += cost
    }
    for (const m of b.moves) moves.push({ who, m })
    sessions.set(e.session, s)
  }
  const missed = sum([...causes.values()].map(c => c.cost))
  L.push({ heading: `Cache misses, last ${days} days`, text: `${M(missed)} of ${M(total)} (${pct(share(missed, total))}) went on writing context again.` })
  for (const c of [...causes.values()].sort((a, b) => b.cost - a.cost)) if (c.cost > total * 0.001) L.push({ text: `${c.who}: ${CAUSES[c.cause].name}: ${c.n} times, ${M(c.cost)} (${pct(share(c.cost, total))}). ${CAUSES[c.cause].fix}.` })
  L.push({ heading: 'Sessions that lost the most to misses', text: '' })
  for (const s of [...sessions.values()].sort((a, b) => b.miss - a.miss).slice(0, 5)) {
    const top = [...s.by.entries()].sort((a, b) => b[1] - a[1])[0]
    if (s.miss > 0) L.push({ text: `${s.folder || '(unknown)'}: ${M(s.miss)}${top ? `, mostly: ${CAUSES[top[0]].name}` : ''}` })
  }
  L.push({ heading: 'Baggage: what is sent before any work, and again after every compaction', text: '' })
  for (const [name, [n, chars, cost]] of [...bag.entries()].sort((a, b) => b[1][2] - a[1][2])) if (n > 0) L.push({ text: `${name}: about ${k(chars / 4 / n)} tokens each time, sent ${n} times, ${M(cost)} (${pct(share(cost, total))})` })
  L.push({ text: 'prompt-diet shortens the lists. Tokens are estimated as characters / 4.', dim: true })
  L.push({ heading: 'What handoffs and compactions saved', text: '' })
  for (const who of ['main', 'subagents'])
    for (const kind of ['handoff', 'compaction'] as const) {
      const ms = moves.filter(x => x.who === who && x.m.kind === kind).map(x => x.m)
      if (ms.length === 0) continue
      const net = sum(ms.map(m => m.net))
      L.push({
        text: `${who}, ${kind}s: ${ms.length}, from ${k(median(ms.map(m => m.before)))} to ${k(median(ms.map(m => m.after)))} (median, four calls later), then ${Math.round(median(ms.map(m => m.calls)))} calls until the next. ${net >= 0 ? 'Saved' : 'Lost'} ${M(Math.abs(net))} in all; ${ms.filter(m => m.net < 0).length} of them cost more than they saved.`,
      })
    }
  L.push({ text: 'Compared with carrying the old context on at its size. A full window would have forced a compaction anyway, and redone work is not counted.', dim: true })
  return L
}

export function modLines(all: readonly Entry[], days: number): ViewLine[] {
  const entries = inWindow(all)
  const L: ViewLine[] = []
  const byDay = new Map<string, { cost: number; calls: number; mods: number }>()
  const mods = new Map<string, Sum>()
  const withMods = { cost: 0, calls: 0, sessions: 0 }
  const without = { cost: 0, calls: 0, sessions: 0 }
  for (const e of entries) {
    let hasMods = false
    for (const [day, d] of Object.entries(e.bill.days)) {
      const t = byDay.get(day) ?? { cost: 0, calls: 0, mods: 0 }
      t.cost += d.cost
      t.calls += d.calls
      for (const [mod, [n, chars, cost]] of Object.entries(d.mods)) {
        const s = mods.get(mod) ?? [0, 0, 0]
        mods.set(mod, [s[0] + n, s[1] + chars, s[2] + cost])
        if (mod === OTHER_HOOKS) continue
        t.mods += cost
        hasMods = true
      }
      byDay.set(day, t)
    }
    if (e.kind !== 'main' || e.n < 5) continue
    const side = hasMods ? withMods : without
    side.cost += e.real
    side.calls += e.n
    side.sessions++
  }
  const active = byDay.size || 1
  const total = sum([...byDay.values()].map(d => d.cost)) || 1
  const own = [...mods.entries()].filter(([m]) => m !== OTHER_HOOKS)
  L.push({ heading: `What each mod's text costs, per active day (${active} of the last ${days} days)`, text: `All mods: ${k(sum(own.map(([, s]) => s[1])) / 4 / active)} tokens added a day; carried in the context they cost ${M(sum(own.map(([, s]) => s[2])) / active)} a day, ${pct(share(sum(own.map(([, s]) => s[2])), total))} of the bill.` })
  for (const [mod, [n, chars, cost]] of [...mods.entries()].sort((a, b) => b[1][2] - a[1][2])) L.push({ text: `${mod}: ${k(chars / 4 / active)} tokens a day in ${Math.max(1, Math.round(n / active))} notes, costs ${M(cost / active)} a day` })
  L.push({ text: 'Counts text the mods add to prompts and tool results. Not counted: descriptions of tools they add, model calls they make themselves, and what they save or cause.', dim: true })
  L.push({ heading: 'Day by day', text: '' })
  for (const [day, d] of [...byDay.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 14)) L.push({ text: `${day}: ${M(d.cost)} in ${d.calls} calls (${k(d.cost / Math.max(1, d.calls))} a call), ${d.mods > 0 ? `mods ${pct(share(d.mods, d.cost))}` : 'without ystack'}` })
  const one = (s: typeof withMods) => `${s.sessions} sessions, ${k(s.cost / Math.max(1, s.calls))} a call`
  L.push({ heading: 'Main sessions with and without mod text', text: `with: ${one(withMods)}. without: ${one(without)}. The work differs too; for a fair look, run a day without: /ystack-stats bare.` })
  return L
}

const SIZES: [string, number][] = [['no files changed', 0], ['small change (under 2k characters)', 2_000], ['medium (2k-10k)', 10_000], ['large (over 10k)', Infinity]]
const sizeOf = (t: Task) => SIZES.findIndex(([, max]) => t.edited <= max)
/** Fewer tasks than this on a side and no comparison is shown. */
export const MIN_TASKS = 8

export function modelLines(all: readonly Entry[], days: number, wanted: readonly string[] = []): ViewLine[] {
  const tasks = inWindow(all).flatMap(e => settled(e.bill).tasks)
  const counts = new Map<string, number>()
  for (const t of tasks) counts.set(t.model, (counts.get(t.model) ?? 0) + 1)
  const known = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m)
  const pick = wanted.map(w => known.find(m => m === modelKey(w)) ?? known.find(m => m.includes(modelKey(w).replace(/[ .]/g, '-'))) ?? w)
  const [a, b] = [...new Set(pick.length >= 2 ? pick : known)].slice(0, 2).sort()
  if (a === undefined || b === undefined) return [{ heading: 'Two models, task by task', text: `Only one model in the last ${days} days${a ? ` (${a})` : ''}: nothing to compare.` }]
  const L: ViewLine[] = [{ heading: `${a} and ${b}, task by task, last ${days} days`, text: `${counts.get(a) ?? 0} and ${counts.get(b) ?? 0} tasks. A task is one typed prompt until the next, or one subagent run. Medians; ${a} first.` }]
  const ratios: { r: number; usd: number; w: number }[] = []
  for (const isAgent of [false, true])
    for (const [i, [label]] of SIZES.entries()) {
      const of = (m: string) => tasks.filter(t => t.model === m && t.isAgent === isAgent && sizeOf(t) === i)
      const [x, y] = [of(a), of(b)]
      if (x.length < MIN_TASKS || y.length < MIN_TASKS) continue
      const pair = (f: (t: Task) => number, show: (n: number) => string) => `${show(median(x.map(f)))} / ${show(median(y.map(f)))}`
      const [ox, oy, ux, uy] = [median(x.map(t => t.out)), median(y.map(t => t.out)), median(x.map(t => t.usd)), median(y.map(t => t.usd))]
      if (ox > 0 && oy > 0 && ux > 0 && uy > 0) ratios.push({ r: Math.log(oy / ox), usd: Math.log(uy / ux), w: Math.min(x.length, y.length) })
      L.push({
        text: `${isAgent ? 'subagents' : 'main'}, ${label} (${x.length} / ${y.length} tasks): output tokens ${pair(t => t.out, k)}, list price ${pair(t => t.usd, n => `$${n.toFixed(2)}`)}, model calls ${pair(t => t.calls, n => String(Math.round(n)))}, tool calls ${pair(t => t.tools, n => String(Math.round(n)))}, minutes ${pair(t => t.seconds / 60, n => n.toFixed(1))}`,
      })
    }
  const w = sum(ratios.map(r => r.w))
  if (w === 0) L.push({ text: `Not enough data: at least ${MIN_TASKS} tasks of one size on each model are needed.` })
  else {
    const gap = (f: (r: { r: number; usd: number }) => number) => {
      const x = Math.exp(sum(ratios.map(r => f(r) * r.w)) / w) - 1
      return `${Math.abs(Math.round(x * 100))}% ${x >= 0 ? 'more' : 'less'}`
    }
    L.push({ heading: 'Like for like by size', text: `${b} wrote ${gap(r => r.r)} output tokens and cost ${gap(r => r.usd)} at list price.` })
  }
  L.push({ text: 'These are different tasks, not the same task run twice: harder work, another effort level or new instructions show up here as a difference between models. Size is how much text was written to files.', dim: true })
  L.push({ text: 'Logs cannot show whether two models count the same text as the same number of tokens. Claude 4.7 and later share a tokenizer (Opus 5.5 and 5.6 gave the same count for the same 60,000 characters); it gives about 30% more tokens than older models did.', dim: true })
  return L
}
