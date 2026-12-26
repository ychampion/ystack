import { expect, mock, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { startsWith } from '../hooks/runbook.ts'
import { isChanging, isLookOnly, limitOf, outside } from '../hooks/scope.ts'

test('a limit, and a failing check that points past it', async () => {
  const limit = limitOf(['Fix the total. Only edit src/cart.ts, please.', 'go on'])
  expect(limit).toContain('src/cart.ts')
  expect(outside(limit!, 'src/tax.ts:14:3 - error TS2345')).toBe('src/tax.ts')
  expect(outside(limit!, 'src/cart.ts:14:3 - error TS2345\ntests/cart.test.ts:3 fail')).toBe(undefined)
  expect(limitOf(['Do not edit model.ts, it is frozen.'])).toBe(undefined) // names what is closed, not what is open
  expect(outside('only change what you need', 'src/tax.ts:1 error')).toBe(undefined)
})

test('a look is not a job', async () => {
  for (const t of ['review the auth module', 'why is this slow?', 'Summarise the PR']) expect([t, isLookOnly(t)]).toEqual([t, true])
  for (const t of ['what about now, try again', 'fix the login', 'can you make it work']) expect([t, isLookOnly(t)]).toEqual([t, false])
})

test('what can be started', async () => {
  expect(startsWith('{"scripts":{"dev":"vite"}}', new Set())).toBe('the dev script')
  expect(startsWith('{"scripts":{"test":"bun test"}}', new Set(['src']))).toBe(undefined)
  expect(startsWith(undefined, new Set(['manage.py']))).toBe('manage.py')
})

function engine(on: On, stored = new Map<string, unknown>()): { forks: number; offers: string[] } {
  const seen = { forks: 0, offers: [] as string[] }
  mock.clock(on, { now: 1 })
  on('session.root' as never, (() => ({ value: '/r' })) as never)
  on('store.get' as never, ((_: unknown, e: { key: string }) => ({ value: stored.get(e.key) })) as never)
  on('store.set' as never, ((_: unknown, e: { key: string; value: unknown }) => (stored.set(e.key, e.value), { value: undefined })) as never)
  on('fs.exists' as never, ((_: unknown, e: { path: string }) => ({ value: /\.git$/.test(e.path) })) as never)
  on('fs.list' as never, (() => ({ value: [] })) as never)
  on('fs.read' as never, (() => ({ value: '{"scripts":{"dev":"vite"}}' })) as never)
  on('ui.toast', () => ({ value: undefined }))
  on('prompt.suggest' as never, ((_: unknown, e: { text: string }) => (seen.offers.push(e.text), { isShown: true })) as never)
  on('model.fork' as never, (() => ((seen.forks += 1), { value: { isAnswered: true, text: 'NA', usage: {} } })) as never)
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  on('classic.Stop', () => ({}))
  on('tool.call', (_, e) => {
    const isBad = e.tool === 'Bash' && e.command === 'bun test'
    return { ref: 1, result: {}, text: isBad ? 'src/tax.ts:14 error: rate is not a function\n 1 fail' : 'ok', ...(isBad ? { isError: true } : {}) } as never
  })
  return seen
}
const say = ($: Engine, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false } as never)
const stop = ($: Engine, message: string) => $.classic.Stop({ stop_hook_active: false, last_assistant_message: message } as never)
const edit = ($: Engine) => $.tool.call({ tool: 'Edit', file_path: '/r/src/cart.ts', old_string: 'a', new_string: 'b' } as never)
const check = async ($: Engine) => ((await $.tool.call({ tool: 'Bash', command: 'bun test' } as never)) as { context?: string[] }).context ?? []

test('a review that changed nothing is not judged; work is', async ($, on) => {
  const seen = engine(on)
  await say($, 'review the auth module')
  await stop($, 'The session check is working.')
  expect(seen.forks).toBe(0)
  await say($, 'fix the login')
  await edit($)
  await stop($, 'The login is fixed.')
  expect(seen.forks).toBe(1)
})

test('a clash with the limit is said once', async ($, on) => {
  engine(on)
  await say($, 'Fix the total. Only edit src/cart.ts.')
  await edit($)
  expect((await check($)).join()).toContain('src/tax.ts, which is outside it')
  expect(await check($)).toEqual([])
})

test('no limit, no note', async ($, on) => {
  engine(on)
  await say($, 'Fix the total.')
  await edit($)
  expect(await check($)).toEqual([])
})

test('the runbook is offered once per repo', { options: { offerRunbook: true } }, async ($, on) => {
  const seen = engine(on)
  for (let i = 0; i < 2; i++) {
    await say($, 'fix the login')
    await edit($)
    await stop($, 'Changed the redirect.')
  }
  expect(seen.offers.length).toBe(1)
  expect(seen.offers[0]).toContain('.claude/skills/verify-r/SKILL.md')
})

test('and not unless it is on', async ($, on) => {
  const seen = engine(on)
  await say($, 'fix the login')
  await edit($)
  await stop($, 'Changed the redirect.')
  expect(seen.offers).toEqual([])
})

test('running tests in a review changes nothing; an edit through the shell does', {}, async () => {
  for (const c of ['node --test test/a.test.js 2>&1 | head -40', 'node -e "[1].map(n => n + 1)"', 'npm test 2>/dev/null', 'git log --oneline']) expect([c, isChanging(c)]).toEqual([c, false])
  for (const c of ["sed -i 's/a/b/' src/a.js", "cat > src/a.js <<'E'", 'rm src/a.js', 'git commit -m x', 'bun add zod']) expect([c, isChanging(c)]).toEqual([c, true])
})
