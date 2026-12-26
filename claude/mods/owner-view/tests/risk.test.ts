import { expect, test } from 'claude-code/testing'

import { type Changed, type Run, kindOf, parseChanges, proofOf, riskText } from '../hooks/risk.ts'

const f = (path: string, over: Partial<Changed> = {}): Changed => ({ path, isDeleted: false, changedAt: 100, ...over })
const run = (command: string, over: Partial<Run> = {}): Run => ({ at: 200, command, output: '', isOk: true, ...over })

test('kinds: hard to undo ones, and names that only look like them', () => {
  const k = (p: string) => kindOf(f(p)).kind
  expect(['db/migrate/1_x.rb', 'src/billing/charge.ts', 'src/auth.ts', 'app/api/users/route.ts', '.github/workflows/ci.yml'].map(k)).toEqual(['database migration', 'money', 'sign-in and permissions', 'public API', 'deploy and settings'])
  for (const p of ['src/author.ts', 'src/Button.tsx', 'tests/auth.test.ts', 'docs/billing.md', 'src/controller.ts']) expect([p, k(p)]).toEqual([p, 'other'])
  expect(kindOf(f('src/old.ts', { isDeleted: true })).weight).toBe(5)
})

test('proof: only a run after the last change that names the file', () => {
  const at = (r: Run[]) => proofOf(f('src/billing/charge.ts'), r).level
  expect(at([run('bun test tests/charge.test.ts')])).toBe('used')
  expect(proofOf(f('src/billing/fee.js'), [run('node --test tests/fee.test.js')]).level).toBe('used')
  expect(at([run('pytest', { output: 'src/billing/charge.ts ok' })])).toBe('used')
  expect(at([run('bun test charge', { isOk: false })])).toBe('failed')
  expect(at([run('bun test')])).toBe('suite')
  for (const c of ['cat src/billing/charge.ts', 'grep -n x src/billing/charge.ts', 'bunx tsc --noEmit', 'bun run build', 'git add src/billing/charge.ts', 'eslint src/billing/charge.ts']) expect([c, at([run(c)])]).toEqual([c, 'none'])
  expect(proofOf(f('src/billing/charge.ts'), [run('bun test charge', { at: 50 })])).toEqual({ level: 'none', isStale: true })
  // A common name needs its folder.
  expect(proofOf(f('src/pay/index.ts'), [run('node other/index.js')]).level).toBe('none')
  expect(proofOf(f('src/pay/index.ts'), [run('node src/pay/index.ts')]).level).toBe('used')
})

test('unproven risky files come first', () => {
  const text = riskText([f('src/Button.tsx'), f('src/auth.ts'), f('db/migrate/1_x.sql'), f('README.md')], [run('bun test auth')])
  const at = (s: string) => text.indexOf(s)
  expect(text).toContain('4 changed files; 2 hard to undo, 1 of them not shown to work.')
  expect(at('db/migrate/1_x.sql') < at('src/auth.ts') && at('src/auth.ts') < at('src/Button.tsx')).toBe(true)
  expect(text).not.toContain('README.md')
})

test('changes from git, deletions and new files', () => {
  expect(parseChanges('M\0a.ts\0D\0b c.ts\0', 'new.ts\0')).toEqual([
    { path: 'a.ts', isDeleted: false },
    { path: 'b c.ts', isDeleted: true },
    { path: 'new.ts', isDeleted: false },
  ])
})
