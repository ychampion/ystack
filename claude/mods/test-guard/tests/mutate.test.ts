import { expect, test } from 'claude-code/testing'

import { apply, changedLines, mutants, spread } from '../hooks/mutate.ts'
import { runner } from '../hooks/trial.ts'

const of = (text: string): string[] => mutants(text, new Set(text.split('\n').map((_, i) => i + 1))).map(m => m.after.trim())

test('what is changed', async () => {
  expect(of('  if (n >= 10) return n * 2')).toEqual(['if (false) return n * 2', 'if (n > 10) return n * 2'])
  expect(of('ok = a and b')).toEqual(['ok = a or b'])
  expect(of('  return total')).toEqual(['return null'])
  expect(of('def f(x):\n    return total')).toEqual(['return None'])
})

test('what is left alone', async () => {
  for (const t of ["import a from './a1'", '// n > 10', "const s = 'a && b > 3'", 'type A = B<C>', "throw new Error('x > 1')", 'const f = (a) => g(a)']) expect([t, of(t)]).toEqual([t, []])
})

test('only changed lines, and the file comes back as it was', async () => {
  const before = 'a\nif (x > 1) y()\nb'
  const after = 'a\nif (x > 1) y()\nif (z < 2) w()\nb'
  const lines = changedLines(before, after)
  expect([...lines]).toEqual([3])
  const [m] = mutants(after, lines)
  expect(apply(after, m!)).toBe('a\nif (x > 1) y()\nif (false) w()\nb')
  expect(spread([1, 2, 3, 4, 5, 6], 3)).toEqual([1, 3, 5])
})

test('only the new test files are run', async () => {
  expect(runner('{"devDependencies":{"vitest":"4"}}', ['a.test.ts'], 'python')).toEqual(['bun', 'x', 'vitest', 'run', '--bail=1', '--reporter=dot', 'a.test.ts'])
  expect(runner('{}', ['a.test.ts'], 'python')).toEqual(['bun', 'test', '--bail', './a.test.ts'])
  expect(runner(undefined, ['tests/test_a.py'], 'python')?.slice(0, 3)).toEqual(['python', '-m', 'pytest'])
  expect(runner(undefined, ['a.test.ts'], 'python')).toBe(undefined)
  expect(runner('{"devDependencies":{"@playwright/test":"1"}}', ['e2e/a.spec.ts'], 'python')).toBe(undefined)
})

test('a branch no test enters is tried, an edge that changes nothing is not', {}, async () => {
  const after = (line: string) => mutants(line, new Set([1])).map(m => m.after)
  expect(after('  if (n < lo) return lo;')).toEqual(['  if (false) return lo;'])
  expect(after('  if (f(n) < lo) return 0')).toEqual(['  if (false) return 0', '  if (f(n) <= lo) return 0'])
  expect(after('const m = a < b ? a : b')).toEqual([])
  expect(after('if (kg > 5) cost += (kg - 5) * fee').some(l => l.includes('>='))).toBe(false)
  expect(after('    if total > 50:')).toEqual(['    if False:', '    if total >= 50:'])
})

test('nothing is changed in a file that deletes, runs, sends or writes SQL', {}, async () => {
  const guard = "if (dir === root) throw new Error('no')"
  const tries = (rest: string) => mutants(`${guard}\n${rest}`, new Set([1])).length > 0
  for (const rest of ['fs.rmSync(dir)', 'await unlink(p)', 'shutil.rmtree(d)', 'os.remove(p)', "import { exec } from 'child_process'", 'spawn(cmd)', 'subprocess.run(c)', 'await fetch(url)', 'requests.post(u)', 'db.run("DELETE FROM users")', "q('drop table x')", 'await $`rm -rf ${dir}`'])
    expect([rest, tries(rest)]).toEqual([rest, false])
  for (const rest of ['return a + b', 'const m = /x/.exec(s)', 'return total']) expect([rest, tries(rest)]).toEqual([rest, true])
})
