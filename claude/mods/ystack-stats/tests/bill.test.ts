import { expect, test } from 'claude-code/testing'

import { bareSettings } from '../hooks/bare.ts'
import { BASE, OTHER_HOOKS, modOf, settled } from '../hooks/bill.ts'
import { type Entry, feedLine, newEntry } from '../hooks/core.ts'
import { dollars, readRate } from '../hooks/prices.ts'
import { MIN_TASKS, cacheLines, median, modLines, modelLines } from '../hooks/views.ts'

const T0 = Date.parse('2026-06-15T08:00:00Z')
const MIN = 60_000
const OPUS = 'claude-opus-5-6'
type C = { read?: number; write?: number; out?: number; model?: string; effort?: string; hour?: boolean; content?: unknown[] }
let id = 0
const at = (min: number) => new Date(T0 + min * MIN).toISOString()
const call = (min: number, c: C) =>
  JSON.stringify({
    type: 'assistant', timestamp: at(min), cwd: '/w/app', effort: c.effort ?? 'high',
    message: { id: `m${id++}`, model: c.model ?? OPUS, content: c.content ?? [], usage: { input_tokens: 0, cache_read_input_tokens: c.read ?? 0, cache_creation_input_tokens: c.write ?? 0, output_tokens: c.out ?? 0, cache_creation: { ephemeral_1h_input_tokens: c.hour === false ? 0 : (c.write ?? 0) } } },
  })
const typed = (min: number) => JSON.stringify({ type: 'user', timestamp: at(min), origin: { kind: 'human' }, message: { role: 'user', content: 'go on' } })
const boundary = (min: number) => JSON.stringify({ type: 'system', subtype: 'compact_boundary', timestamp: at(min) })
const note = (min: number, text: string) => JSON.stringify({ type: 'attachment', timestamp: at(min), attachment: { type: 'hook_additional_context', content: [text], hookName: 'tool.call' } })
const listing = (min: number, type: string, chars: number) => JSON.stringify({ attachment: { type, content: 'short' }, type: 'attachment', timestamp: at(min), rendered: [{ content: 'x'.repeat(chars) }] })
function feed(lines: string[], kind: 'main' | 'sub' = 'main', cut = 0): Entry {
  const e = newEntry({ kind, session: 's', size: 1, mtime: 1 }, cut)
  const seen = new Set<string>()
  for (const l of lines) feedLine(e, l, seen)
  return e
}
const misses = (lines: string[], kind: 'main' | 'sub' = 'main') => Object.fromEntries(Object.entries(feed(lines, kind).bill.miss).map(([c, v]) => [c, v?.[0]]))

test('a warm cache is no miss, however long the session', async () => {
  expect(misses([typed(0), call(0, { write: 100_000 }), call(50, { read: 100_000, write: 5_000 }), call(100, { read: 105_000, write: 500 })])).toEqual({})
})

test('each miss gets the cause that explains it', async () => {
  const warm = call(0, { write: 100_000 })
  expect(misses([warm, typed(90), call(90, { write: 100_000 })])).toEqual({ idle: 1 })
  expect(misses([warm, call(90, { write: 100_000 })])).toEqual({ wait: 1 })
  expect(misses([call(0, { write: 100_000, hour: false }), call(6, { write: 100_000, hour: false })], 'sub')).toEqual({ wait: 1 })
  expect(misses([warm, call(6, { write: 100_000 })])).toEqual({ 'prefix changed': 1 }) // a 1-hour cache still lives after 6 minutes
  expect(misses([warm, call(1, { write: 100_000, model: 'claude-opus-5-5' })])).toEqual({ 'model switch': 1 })
  expect(misses([warm, call(1, { write: 100_000, effort: 'low' })])).toEqual({ 'effort switch': 1 })
  expect(misses([warm, boundary(1), call(1, { read: 20_000, write: 30_000 })])).toEqual({ compaction: 1 })
  const handed = JSON.stringify({ type: 'user', timestamp: at(1), message: { role: 'user', content: '[context-meter] This conversation was handed off to keep the context small' } })
  expect(misses([warm, boundary(1), handed, call(1, { read: 20_000, write: 30_000 })])).toEqual({ handoff: 1 })
})

test('words about a handoff inside a tool result are not a handoff', async () => {
  const quoted = JSON.stringify({ type: 'user', timestamp: at(1), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: '[context-meter] This conversation was handed off' }] } })
  expect(misses([call(0, { write: 100_000 }), quoted, call(1, { read: 100_000 })])).toEqual({})
})

test('baggage is billed as sent, once at the write price and then at the read price, and again after a compaction', async () => {
  const e = feed([listing(0, 'skill_listing', 40_000), call(0, { write: 50_000 }), call(1, { read: 50_000 }), boundary(2), listing(2, 'skill_listing', 40_000), call(2, { read: 40_000, write: 10_000 })])
  expect(e.bill.bag['skill listing']?.slice(0, 2)).toEqual([2, 80_000])
  expect(Math.round(e.bill.bag['skill listing']?.[2] ?? 0)).toBe(20_000 + 500 + 20_000)
  expect(e.bill.bag[BASE]?.[1]).toBe(160_000)
  expect(cacheLines([e], 14).some(l => l.text.startsWith('skill listing: about 10k tokens each time, sent 2 times'))).toBe(true)
})

test('text is billed to the mod that wrote it, by day', async () => {
  expect(modOf('resource-signals: it is 14:05 here')).toBe('resource-signals')
  expect(modOf('live-tests: bun test FAILED')).toBe('verify')
  expect(modOf('[context-meter] checkpoint')).toBe('context-meter')
  expect(modOf('Remember to run the linter')).toBe(OTHER_HOOKS)
  expect(modOf('note: verify this')).toBe(OTHER_HOOKS)
  const withText = feed([note(0, `lanes: ${'x'.repeat(393)}`), ...Array.from({ length: 5 }, (_, i) => call(i, { read: 10_000 }))])
  const bare = feed(Array.from({ length: 5 }, (_, i) => call(i, { read: 10_000 })))
  const text = modLines([withText, bare], 14).map(l => l.text).join('\n')
  expect(text).toContain('lanes: 100 tokens a day in 1 notes')
  expect(text).toContain('with: 1 sessions')
  expect(text).toContain('without: 1 sessions')
})

test('a handoff that is followed by few calls cost more than it saved', async () => {
  const move = (calls: number) => settled(feed([call(0, { write: 300_000 }), boundary(1), ...Array.from({ length: calls }, (_, i) => call(1 + i, i === 0 ? { read: 20_000, write: 40_000 } : { read: 60_000 }))]).bill).moves[0]
  expect((move(2)?.net ?? 0) < 0).toBe(true)
  expect((move(40)?.net ?? 0) > 0).toBe(true)
})

test('a task runs from one typed prompt to the next; headless prompts and mixed models are no task', async () => {
  const edit = (n: number) => ({ type: 'tool_use', name: 'Edit', input: { new_string: 'y'.repeat(n) } })
  const e = feed([typed(0), call(1, { write: 1000, out: 100, content: [edit(500)] }), call(2, { read: 1000, out: 50 }), typed(30), call(31, { read: 1000, out: 7 })])
  expect(settled(e.bill).tasks.map(t => [t.calls, t.out, t.edited, t.tools, t.seconds])).toEqual([[2, 150, 500, 1, 120], [1, 7, 0, 0, 60]])
  expect(settled(feed([typed(0).replace('"type":"user"', '"type":"user","entrypoint":"sdk-cli"'), call(1, { write: 1000 })]).bill).tasks.length).toBe(0)
  expect(settled(feed([typed(0), call(1, { write: 1000 }), call(2, { write: 1000, model: 'claude-opus-5-5' })]).bill).tasks.length).toBe(0)
  const script = JSON.stringify({ type: 'assistant', isVirtual: true, timestamp: at(1), message: { id: 'v', model: '<synthetic>', usage: { input_tokens: 0 }, content: [edit(300)] } })
  expect(settled(feed([typed(0), call(1, { write: 1000 }), script]).bill).tasks[0]?.edited).toBe(300)
})

test('two models are compared only with enough tasks of one size', async () => {
  const runs = (model: string, n: number, out: number) => Array.from({ length: n }, () => feed([typed(0), call(1, { write: 1000, out, model })]))
  const few = modelLines([...runs('claude-opus-5-5', MIN_TASKS - 1, 100), ...runs(OPUS, 20, 200)], 14).map(l => l.text).join('\n')
  expect(few).toContain('Not enough data')
  const enough = modelLines([...runs('claude-opus-5-5', MIN_TASKS, 1000), ...runs(OPUS, 20, 2000)], 14, ['5.5', '5.6']).map(l => l.text).join('\n')
  expect(enough).toContain('claude-opus-5-6 wrote 100% more output tokens')
  expect(modelLines(runs(OPUS, 20, 1), 14)[0]?.text).toContain('Only one model')
})

test('what happened before the window is not billed', async () => {
  const e = feed([typed(0), call(0, { write: 100_000 }), call(90, { write: 100_000 }), call(91, { read: 100_000 })], 'main', T0 + 91 * MIN)
  expect(e.bill.miss).toEqual({})
  expect(Object.values(e.bill.days).reduce((n, d) => n + d.calls, 0)).toBe(1)
})

test('list prices: newer models read the cache for less', async () => {
  expect(readRate('claude-opus-5-6[1m]')).toBe(0.05)
  expect(readRate('claude-opus-5')).toBe(0.1)
  expect(readRate('claude-fable-5-2')).toBe(0.025)
  expect(readRate(undefined)).toBe(0.1)
  expect(dollars(OPUS, 1e6, 0)).toBe(4)
  expect(dollars('claude-unknown-9', 1e6, 0)).toBeUndefined()
  expect(median([3, 1, 2, 10])).toBe(2.5)
})

test('a day without ystack turns off its mods and nothing else', async () => {
  const user = { enabledPlugins: { 'lanes@ystack': true, 'vault@my-mods': true, 'pin@ystack': false, 'other@shop': true }, env: { CLAUDE_CODE_PLUGIN_DIRS: '~/.claude/mods/verify;~/mine/own-mod', KEY: 'secret' } }
  const { off, text } = bareSettings(user)
  expect(off).toEqual(['lanes@ystack', 'vault@my-mods', '~/.claude/mods/verify'])
  expect(JSON.parse(text)).toEqual({ enabledPlugins: { 'lanes@ystack': false, 'vault@my-mods': false }, env: { CLAUDE_CODE_PLUGIN_DIRS: '~/mine/own-mod' } })
  expect(bareSettings({ enabledPlugins: { 'other@shop': true } }).off).toEqual([])
})
