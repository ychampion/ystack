import { expect, mock, test, type Engine } from 'claude-code/testing'

import { leftLine } from '../hooks/signal.ts'

test('the counter is the window minus what is used', async () => {
  expect(leftLine({ tokens: 213_400, window: 1_000_000 })).toBe('tokens remaining: 786600')
  expect(leftLine({ tokens: 210_000, window: 200_000 })).toBe('tokens remaining: 0')
  expect(leftLine({ window: 1_000_000 })).toBe(undefined)
  expect(leftLine(undefined)).toBe(undefined)
})

const run = ($: Engine) => $.tool.call({ tool: 'Bash', command: 'ls' } as never) as Promise<{ context?: string[] }>
const count = (r: { context?: string[] }) => (r.context ?? []).filter(c => c.startsWith('tokens remaining: ')).length

test('off unless asked for', async ($, on) => {
  mock.clock(on, { now: 1_000_000 })
  mock.env(on, {})
  on('session.usage' as never, (() => ({ value: { startedAt: 0, context: { tokens: 1000, window: 200_000 } } })) as never)
  on('tool.call', () => ({ result: {}, text: 'ok' }) as never)
  expect(count(await run($))).toBe(0)
})

test('on: every result of the main conversation carries it, a subagent\'s never does', { options: { tokensLeft: true } }, async ($, on) => {
  mock.clock(on, { now: 1_000_000 })
  mock.env(on, {})
  let tokens = 1000
  on('session.usage' as never, (() => ({ value: { startedAt: 0, context: { tokens, window: 200_000 } } })) as never)
  on('tool.call', () => ({ result: {}, text: 'ok' }) as never)
  expect(count(await run($))).toBe(1)
  tokens = 50_000
  expect((await run($)).context).toEqual(['tokens remaining: 150000'])
  const sub = (await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' } as never)) as { context?: string[] }
  expect(count(sub)).toBe(0)
})
