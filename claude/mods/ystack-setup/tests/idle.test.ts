import { type TestBody, expect, mock, test } from 'claude-code/testing'

import { CLAIM_MS, IDLE_MS } from '../hooks/autoupdate.ts'

type $T = Parameters<TestBody>[0]
type OnT = Parameters<TestBody>[1]

const NOW = Date.UTC(2026, 11, 29)

/** A session on a machine with a ystack checkout; `ran` lists every program the mod starts. */
async function session($: $T, on: OnT, isInteractive: boolean, env: Record<string, string> = {}) {
  const kept = new Map<string, unknown>()
  const ran: string[] = []
  const clock = mock.clock(on, { now: NOW })
  mock.env(on, { HOME: '/home/u', ...env })
  on('store.get', (_, e) => ({ value: kept.get(e.key) }) as never)
  on('store.set', (_, e) => (kept.set(e.key, e.value), { value: undefined }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', () => ({ text: '' }) as never)
  on('ui.toast', () => ({ value: undefined }) as never)
  on('fs.exists', () => ({ value: false }) as never)
  on('fs.list', () => ({ value: [] }) as never)
  on('process.run', (_, e) => (ran.push(e.argv.join(' ')), { value: { exitCode: 1, stdout: '', stderr: '' } }) as never)
  await $.session.start({ cwd: '/work', surface: isInteractive ? 'terminal' : null, isInteractive } as never)
  const turn = () => $.turn.complete({ answer: 'done', durationMs: 1, exitReason: 'done' } as never)
  return { ran, clock, turn }
}

test('an app session updates once a turn is over and the session is still open, never before', async ($, on) => {
  const s = await session($, on, false)
  await s.clock.advance(10 * 60_000)
  expect(s.ran).toEqual([])
  await s.turn()
  await s.clock.advance(IDLE_MS - 1)
  expect(s.ran).toEqual([])
  await s.clock.advance(CLAIM_MS + 1)
  expect(s.ran.length).toBeGreaterThan(0)
  const once = s.ran.length
  await s.turn()
  await s.clock.advance(IDLE_MS + CLAIM_MS)
  expect(s.ran.length).toBe(once)
})

test('nothing starts by itself in CI', async ($, on) => {
  const s = await session($, on, false, { CI: 'true' })
  await s.turn()
  await s.clock.advance(IDLE_MS + CLAIM_MS)
  expect(s.ran).toEqual([])
})
