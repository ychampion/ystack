import { expect, test } from 'claude-code/testing'

import { intervalMs, isDue, parseDeadline, signalLine } from '../hooks/signal.ts'

const MIN = 60_000
const NOW = new Date(2026, 11, 9, 14, 5, 0).getTime() // 14:05 local

test('relative deadlines', async () => {
  expect(parseDeadline('45m', NOW)).toBe(NOW + 45 * MIN)
  expect(parseDeadline('2h', NOW)).toBe(NOW + 120 * MIN)
  expect(parseDeadline('1h30m', NOW)).toBe(NOW + 90 * MIN)
  expect(parseDeadline('1.5h', NOW)).toBe(NOW + 90 * MIN)
  expect(parseDeadline('90', NOW)).toBe(NOW + 90 * MIN)
  expect(parseDeadline(' 20 min ', NOW)).toBe(NOW + 20 * MIN)
})

test('clock times are the next time the clock shows them', async () => {
  expect(parseDeadline('15:30', NOW)).toBe(new Date(2026, 11, 9, 15, 30).getTime())
  expect(parseDeadline('09:00', NOW)).toBe(new Date(2026, 11, 10, 9, 0).getTime())
  expect(parseDeadline('25:00', NOW)).toBe(undefined)
})

test('clearing and nonsense', async () => {
  expect(parseDeadline('off', NOW)).toBe(null)
  expect(parseDeadline('', NOW)).toBe(null)
  expect(parseDeadline('soon', NOW)).toBe(undefined)
  expect(parseDeadline('0m', NOW)).toBe(undefined)
})

test('signals come more often near a deadline', async () => {
  expect(intervalMs(10, NOW, undefined)).toBe(10 * MIN)
  expect(intervalMs(10, NOW, NOW + 120 * MIN)).toBe(10 * MIN)
  expect(intervalMs(10, NOW, NOW + 20 * MIN)).toBe(5 * MIN)
  expect(intervalMs(10, NOW, NOW + 4 * MIN)).toBe(2 * MIN)
  expect(intervalMs(10, NOW, NOW - MIN)).toBe(2 * MIN)
  expect(isDue(undefined, NOW, 10, undefined)).toBe(true)
  expect(isDue(NOW - 9 * MIN, NOW, 10, undefined)).toBe(false)
  expect(isDue(NOW - 10 * MIN, NOW, 10, undefined)).toBe(true)
})

test('the line: clock, run time, deadline, context', async () => {
  const l = signalLine({ now: NOW, startedAt: NOW - 37 * MIN, deadline: NOW + 85 * MIN, context: { tokens: 212_400, window: 1_000_000 } })
  expect(l).toBe('resource-signals: it is 14:05 here; this session has run 37 min. Deadline 15:30, 1 h 25 min left: use the time it allows, and keep enough at the end to check the work and report. Context: 212k of 1,000k tokens.')
})

test('a passed deadline and a subagent', async () => {
  const l = signalLine({ now: NOW, startedAt: NOW - 12 * MIN, isSubagent: true, deadline: NOW - 4 * MIN })
  expect(l).toBe('resource-signals: it is 14:05 here; this subagent has run 12 min. The deadline (14:01) passed 4 min ago: finish what is in hand, check it and report.')
})

test('no deadline, unknown context fill: just the clock', async () => {
  expect(signalLine({ now: NOW, startedAt: NOW, context: { window: 200_000 } })).toBe('resource-signals: it is 14:05 here; this session has run 0 min.')
})
