import { type Engine, type MockClock, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { passedDate, passedText } from '../hooks/dates'

const NOW = new Date(2026, 11, 22, 9, 0, 0).getTime()

test('decision dates that went by', async () => {
  expect(passedDate('**Pass by 2026-12-16 (Commit):** at least 3 teams', NOW)).toEqual({ date: '2026-12-16', daysAgo: 6 })
  expect(passedDate('**Kill / pivot by 2026-12-16:** no pull', NOW)?.date).toBe('2026-12-16')
  expect(passedDate('Deadline: 2026-12-21', NOW)?.daysAgo).toBe(1)
  expect(passedDate('Pass by 2026-11-17. Kill by 2026-12-20.', NOW)?.date).toBe('2026-12-20')
  for (const t of ['Pass by 2026-12-22', 'Pass by 2027-01-15', '_Updated 2026-12-06 (commit to the sprint)_', 'Parked: the app passed its 2026-11-17 pass/kill date', 'Current bet (committed 2026-12-06): tests'])
    expect([t, passedDate(t, NOW)]).toEqual([t, undefined])
  expect(passedText({ date: '2026-12-21', daysAgo: 1 })).toContain('yesterday')
})

function engine(on: On, bottleneck?: string, stored: Record<string, string> = {}): { toasts: string[]; clock: MockClock } {
  const toasts: string[] = []
  const clock = mock.clock(on, { now: NOW })
  mock.store(on, stored)
  mock.env(on, { HOME: '/home/t' })
  on('fs.read' as never, ((_: unknown, e: { path: string }) => {
    if (bottleneck === undefined || !e.path.replace(/\\/g, '/').endsWith('/home/t/founder/bottleneck.md')) throw new Error('ENOENT')
    return { value: bottleneck }
  }) as never)
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  on('ui.toast', (_, e) => {
    toasts.push((e as unknown as { text: string }).text)
    return { value: undefined }
  })
  return { toasts, clock }
}
const ask = async (clock: MockClock, $: Engine, kind: 'composer' | 'sdk') => {
  await $.prompt.submit({ text: 'fix the build', origin: { kind }, wait: false } as Parameters<typeof $.prompt.submit>[0])
  await clock.settle()
}

test('the person hears it with the first prompt they type, headless runs never do', async ($, on) => {
  const { toasts, clock } = engine(on, 'Pass by 2026-12-16')
  await ask(clock, $, 'sdk')
  expect(toasts).toEqual([])
  await ask(clock, $, 'composer')
  await ask(clock, $, 'composer')
  expect(toasts).toHaveLength(1)
  expect(toasts[0]).toContain('6 days ago')
})

test('once a day across sessions', async ($, on) => {
  const { toasts, clock } = engine(on, 'Pass by 2026-12-16', { datesTold: '2026-12-22' })
  await ask(clock, $, 'composer')
  expect(toasts).toEqual([])
})

test('no hub, no word', async ($, on) => {
  const { toasts, clock } = engine(on)
  await ask(clock, $, 'composer')
  expect(toasts).toEqual([])
})
