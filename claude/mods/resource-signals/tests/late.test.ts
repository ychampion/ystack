import type { On } from 'claude-code'
import { type Engine, expect, mock, test } from 'claude-code/testing'

import { Fill, isOpenEnded, lateLine, stepOf } from '../hooks/left.ts'

const COMPACTS = { at: 200_000, isCompacted: true }
const ENDS = { at: 200_000, isCompacted: false }

test('steps start at 60% of the limit', async () => {
  expect([10_000, 119_000, 120_000, 159_000, 161_000, 191_000, 250_000].map(t => stepOf(t, COMPACTS))).toEqual([0, 0, 60, 70, 80, 95, 95])
})

test('early on a number is enough; near the end the line says what to do, and never to stop', async () => {
  expect(lateLine(122_000, COMPACTS, 60)).toBe('resource-signals: 122k of 200k tokens used, 78k left before this conversation is summarised to make room.')
  expect(lateLine(172_000, ENDS, 85)).toContain('Write the results you have')
  expect(lateLine(172_000, COMPACTS, 85)).toContain('Work goes on')
})

type Usage = { tokens: number; threshold?: number }
function engine(on: On, u: Usage): { asked: () => number } {
  let asked = 0
  mock.clock(on, { now: 1_000_000 })
  mock.env(on, {})
  on('session.usage' as never, ((_: unknown, e: { breakdown?: string }) => {
    if (e.breakdown !== undefined) asked++
    const breakdown = { rawMaxTokens: 1_000_000, isAutoCompactEnabled: u.threshold !== undefined, autoCompactThreshold: u.threshold }
    return { value: { startedAt: 0, context: { tokens: u.tokens, window: 1_000_000, ...(e.breakdown !== undefined ? { breakdown } : {}) } } }
  }) as never)
  on('tool.call', () => ({ result: {}, text: 'ok' }) as never)
  return { asked: () => asked }
}
const run = async ($: Engine, agentId?: string) =>
  (((await $.tool.call({ tool: 'Bash', command: 'ls', ...(agentId ? { agentId } : {}) } as never)) as { context?: string[] }).context ?? []).filter(c => / tokens used, /.test(c))

test('off by default, however full the context', async ($, on) => {
  engine(on, { tokens: 390_000, threshold: 400_000 })
  expect(await run($)).toEqual([])
})

test('on: silent below 60% of the compaction size, one line per step, and again after a compaction', { options: { tokensLeftLate: true } }, async ($, on) => {
  const u: Usage = { tokens: 200_000, threshold: 400_000 }
  const e = engine(on, u)
  expect(await run($)).toEqual([])
  u.tokens = 250_000
  expect(await run($, 'a1')).toEqual([]) // a subagent has a context of its own
  expect((await run($))[0]).toContain('250k of 400k')
  u.tokens = 260_000
  expect(await run($)).toEqual([])
  u.tokens = 330_000
  expect((await run($)).length).toBe(1)
  u.tokens = 60_000
  expect(await run($)).toEqual([])
  u.tokens = 245_000
  expect((await run($)).length).toBe(1)
  expect(e.asked()).toBe(1)
})

test('files read since the last reply count too, and a script counts by what it hands back', async () => {
  const f = new Fill()
  expect(f.now(100_000, 30_000, 'Read')).toBe(110_000)
  expect(f.now(100_000, 30_000, 'Read')).toBe(120_000)
  expect(f.now(121_000, 300, 'Read')).toBe(121_100)
  const s = new Fill()
  s.add('REPL', 0)
  expect(s.now(100_000, 90_000, 'Read')).toBe(100_000)
  expect(s.now(100_000, 3_000, 'REPL')).toBe(101_000)
})

const LONG = Array.from({ length: 260 }, () => 'word').join(' ')
test('open-ended: something to make, all of it, and no time named', async () => {
  for (const t of ['build the whole app from the spec', 'Rewrite it from scratch in Go', `implement this: ${LONG}`]) expect(isOpenEnded(t)).toBe(true)
  for (const t of [
    'fix the typo in the header',
    'build the whole app, you have 3 hours',
    'rewrite it from scratch by 17:30',
    'quickly build it end to end',
    'how does the entire system work?',
    '/build the whole app',
    `is this done? <pasted_content id="1">build the whole product. ${LONG}</pasted_content id="1">`,
  ]) expect(isOpenEnded(t)).toBe(false)
})

const toasts = async ($: Engine, on: On): Promise<string[]> => {
  const said: string[] = []
  engine(on, { tokens: 1000 })
  on('ui.toast' as never, ((_: unknown, e: { text?: string }) => (said.push(String(e.text)), { value: undefined })) as never)
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  for (let i = 0; i < 2; i++) await $.prompt.submit({ text: 'build the whole app from the spec', origin: { kind: 'composer' } } as never)
  return said
}
test('askDeadline is off by default', async ($, on) => {
  expect(await toasts($, on)).toEqual([])
})
test('askDeadline: the person is told once', { options: { askDeadline: true } }, async ($, on) => {
  const said = await toasts($, on)
  expect(said.length).toBe(1)
  expect(said[0]).toContain('/deadline 2h')
})
