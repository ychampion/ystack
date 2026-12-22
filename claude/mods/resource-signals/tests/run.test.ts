import { expect, mock, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { hoursUnlanded, isLanding, worked } from '../hooks/run.ts'
import { signalLine } from '../hooks/signal.ts'
const MIN = 60_000

test('what counts as landing', async () => {
  for (const c of [
    'git commit -m "x"',
    'cd repo && git -c user.name="A B" -c user.email=a@b.c commit -q -F msg.txt',
    'git -C ../repo push origin main',
    'git --no-pager push',
    'gh pr create --fill',
    'gh pr merge 12 --squash',
    'bunx wrangler pages deploy dist',
    'vercel --prod',
    'npm publish',
  ])
    expect([c, isLanding(c)]).toEqual([c, true])
  for (const c of ['git log --grep commit', 'git status', 'git show HEAD', 'echo "git is fun, commit later"', 'git push --dry-run', 'gh pr view 12', 'docker compose up'])
    expect([c, isLanding(c)]).toEqual([c, false])
})

test('idle time is not work', async () => {
  expect(worked(0, undefined, 5 * MIN)).toBe(0)
  expect(worked(MIN, 0, 3 * MIN)).toBe(4 * MIN)
  expect(worked(MIN, 0, 600 * MIN)).toBe(11 * MIN)
  expect(hoursUnlanded({ activeMs: 60 * MIN, edits: 4 })).toBe(0)
  expect(hoursUnlanded({ activeMs: 59 * MIN, edits: 40 })).toBe(0)
  expect(hoursUnlanded({ activeMs: 130 * MIN, edits: 5 })).toBe(2)
})

test('the line says how long nothing landed', async () => {
  const at = new Date(2026, 11, 9, 14, 5, 0).getTime()
  const s = { now: at, startedAt: at - 200 * MIN }
  expect(signalLine({ ...s, unlanded: { activeMs: 130 * MIN, edits: 14 } })).toContain('2 h 10 min of work and 14 file edits since the last commit, push, PR or deploy')
  expect(signalLine(s).includes('since the last commit')).toBe(false)
})

function engine(on: On, text: (command: string) => string): { contexts: string[][] } {
  const seen: { contexts: string[][] } = { contexts: [] }
  mock.env(on, {})
  on('session.usage' as never, (() => ({ value: { startedAt: 0, context: { window: 1_000_000 } } })) as never)
  on('prompt.submit', (_, e) => {
    seen.contexts.push([...(e.context ?? [])])
    return { text: e.text } as never
  })
  on('tool.call', (_, e) => ({ result: {}, text: text((e as unknown as { command?: string }).command ?? '') }) as never)
  return seen
}

const run = ($: Engine, command: string) => $.tool.call({ tool: 'Bash', command } as never) as Promise<{ context?: string[] }>
test('work since the last landing: said once per hour of work, cleared by a commit that worked', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  engine(on, c => (c.includes('--bad') ? 'Exit code 1\nnothing to commit' : 'ok'))
  /** Edits nine minutes apart; how many of their results carried the note. */
  const edits = async (n: number) => {
    let said = 0
    for (let i = 0; i < n; i++) {
      await clock.advance(9 * MIN)
      const r = (await $.tool.call({ tool: 'Write', file_path: `/r/${i}.ts`, content: 'x' } as never)) as { context?: string[] }
      if ((r.context ?? []).join(' ').includes('since the last commit')) said++
    }
    return said
  }
  expect(await edits(6)).toBe(0) // 45 minutes
  expect(await edits(5)).toBe(1) // 90 minutes: once, not on every line after the hour
  await run($, 'git commit --bad -m x')
  expect(await edits(6)).toBe(1) // the failed commit didn't count: the second hour is said
  await run($, 'git commit -m x')
  expect(await edits(6)).toBe(0)
})
