import { type TestBody, expect, mock, test } from 'claude-code/testing'

import { paceOf } from '../hooks/register.ts'

type $T = Parameters<TestBody>[0]
type OnT = Parameters<TestBody>[1]

const HOUR = 3_600_000
const START = Date.UTC(2026, 11, 25, 20)
const RESET = new Date(START + 168 * HOUR).toISOString()
const week = (percentUsed: number, resetsAt: string | undefined = RESET, kind = 'seven_day') => ({ kind, percentUsed, ...(resetsAt ? { resetsAt } : {}) })

async function setup($: $T, on: OnT) {
  const clock = mock.clock(on, { now: START })
  const notes: string[] = []
  on('command.register', () => ({ value: undefined }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.toast', () => ({ value: undefined }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  on('ui.notify', (_, e) => {
    notes.push(e.text)
    return { value: { delivered: true } } as never
  })
  on('session.measure', (_, e) => ({ changed: e.changed }) as never)
  on('tool.call', () => ({ result: { stdout: 'ok' }, text: 'ok' }) as never)
  await $.session.start({ cwd: '/home/me/work', surface: 'terminal', isInteractive: true })
  const measure = (...limits: ReturnType<typeof week>[]) => $.session.measure({ context: { tokens: 50_000, window: 1_000_000 }, rateLimits: limits, changed: ['rateLimits'] } as never)
  const run = async (agentId?: string): Promise<string> => {
    const r = await $.tool.call({ tool: 'Bash', command: 'ls', ...(agentId ? { agentId } : {}) } as never)
    return ((r as { context?: string[] }).context ?? []).join('\n')
  }
  return { clock, notes, measure, run }
}

test('paceOf: only the weekly window, from 30% used and 15 points ahead', () => {
  const now = START + 26 * HOUR // 15% of the week
  expect(paceOf(week(31), now)).toMatchObject({ used: 31, gone: 15 })
  expect(paceOf(week(29), now)).toBe(undefined)
  expect(paceOf(week(31), START + 34 * HOUR)).toBe(undefined) // 20% gone
  expect(paceOf(week(95, RESET, 'five_hour'), now)).toBe(undefined)
  expect(paceOf({ kind: 'seven_day', percentUsed: 95 }, now)).toBe(undefined)
  expect(paceOf(week(95), START + 169 * HOUR)).toBe(undefined) // a figure from before the reset
  expect(paceOf(week(95, 'soon'), now)).toBe(undefined)
  // 50% in 42 hours: the other half lasts 42 more
  expect(paceOf(week(50), START + 42 * HOUR)?.endsAt).toBe(START + 84 * HOUR)
  expect(paceOf(week(104), now)?.endsAt).toBe(now)
})

test('off by default: says nothing to anyone', async ($, on) => {
  const s = await setup($, on)
  await s.clock.advance(26 * HOUR)
  await s.measure(week(60))
  expect(s.notes).toEqual([])
  expect(await s.run()).toBe('')
})

test('tells the person at once and Claude with the next result, once per step', { options: { pace: true } }, async ($, on) => {
  const s = await setup($, on)
  await s.clock.advance(26 * HOUR)
  await s.measure(week(31))
  expect(s.notes.length).toBe(1)
  expect(s.notes[0]).toContain('31% used with 15% of the week gone')
  expect(await s.run('agent-1')).toBe('') // the main loop's note, not a subagent's
  expect(await s.run()).toContain('The task stands')
  expect(await s.run()).toBe('')
  await s.measure(week(40))
  expect(s.notes.length).toBe(1)
  await s.measure(week(46))
  expect(s.notes.length).toBe(2)
})

test('a note still waiting when the week resets is dropped', { options: { pace: true } }, async ($, on) => {
  const s = await setup($, on)
  await s.clock.advance(100 * HOUR)
  await s.measure(week(90))
  await s.clock.advance(69 * HOUR)
  expect(await s.run()).toBe('')
})

test('a new week starts over', { options: { pace: true } }, async ($, on) => {
  const s = await setup($, on)
  await s.clock.advance(26 * HOUR)
  await s.measure(week(90))
  await s.clock.advance(168 * HOUR)
  await s.measure(week(35, new Date(START + 336 * HOUR).toISOString()))
  expect(s.notes.length).toBe(2)
})
