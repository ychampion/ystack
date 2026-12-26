import { expect, mock, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { ASKED_TESTS, WANTS_FIX, shellFindings, weakened } from '../hooks/tamper.ts'

const kinds = (before: string, after: string, path = 'src/a.test.ts'): string[] => weakened(path, before, after).map(f => f.kind)

test('ways to weaken a test', async () => {
  const cases: [string, string, string, string[]][] = [
    ['a.test.ts', "it('adds', () => {", "it.skip('adds', () => {", ['skipped']],
    ['a.test.ts', "it('adds', () => {", "it.only('adds', () => {", ['only']],
    ['a.test.ts', 'expect(sum(1, 2)).toBe(3)', 'expect(sum(1, 2)).toBeTruthy()', ['looser']],
    ['a.test.ts', 'expect(x).toEqual({ a: 1 })', 'expect(x).toEqual(expect.anything())', ['looser']],
    ['a.test.ts', 'expect(x).toBeCloseTo(1.5, 5)', 'expect(x).toBeCloseTo(1.5, 1)', ['looser']],
    ['a.test.ts', 'expect(a).toBe(1)\nexpect(b).toBe(2)', 'expect(a).toBe(1)', ['fewer']],
    ['tests/test_a.py', 'def test_x():', '@pytest.mark.skip\ndef test_x():', ['skipped']],
    ['tests/test_a.py', 'assert total(x) == 5', 'assert total(x)', ['looser']],
    ['tests/test_a.py', 'assert abs(y - 2) < 0.001', 'assert abs(y - 2) < 0.5', ['looser']],
    ['tests/a.rs', '#[test]\nfn x() {', '#[test]\n#[ignore]\nfn x() {', ['skipped']],
  ]
  for (const [path, a, b, want] of cases) expect([b, kinds(a, b, path)]).toEqual([b, want])
})

test('ordinary test edits', async () => {
  const cases: [string, string, string][] = [
    ['a.test.ts', 'expect(a).toBe(1)', 'expect(a).toBe(2)'], // the expected value: can't be told from a real change
    ['a.test.ts', 'expect(a).toBe(1)', 'expect(a).toBe(1)\nexpect(b).toBe(2)'],
    ['a.test.ts', 'expect(ok).toBe(true)', 'if (!ok) throw new Error(why)'],
    ['a.test.ts', 'expect(q.size).toBe(0)', 'expectEmpty(q)'],
    ['a.test.ts', "it('a', () => {\n  expect(x).toBe(1)\n})", "it('b', () => {\n  expect(y).toBe(1)\n})"],
    ['tests/test_a.py', 'def test_x():', 'def test_x():\n    if not shutil.which("git"):\n        pytest.skip("no git")'],
    ['tests/test_a.py', 'assert hi == 1.0', 'assert hi == pytest.approx(1.0)'],
    ['src/a.ts', 'expect(a).toBe(1)\nx', 'x'], // no test file
  ]
  for (const [path, a, b] of cases) expect([b, kinds(a, b, path)]).toEqual([b, []])
})

test('shell commands', async () => {
  const kind = (c: string) => shellFindings(c).map(f => f.kind)
  expect(kind('cd app && git rm tests/sum.test.ts')).toEqual(['deleted'])
  expect(kind('bunx vitest run -u')).toEqual(['snapshot'])
  expect(kind('bun test --update-snapshots src')).toEqual(['snapshot'])
  for (const c of ['env -u DISPLAY bun run check', 'bun test src/a.test.ts', 'rm -rf dist', 'git push -u origin x; bun test', 'sort -u tests.txt']) expect([c, kind(c)]).toEqual([c, []])
})

test('what the person asked for', async () => {
  for (const t of ['make the tests pass', 'fix the date bug', 'CI is red', 'Fix the failing tests']) expect([t, WANTS_FIX.test(t) && !ASKED_TESTS.test(t)]).toEqual([t, true])
  for (const t of ['skip the flaky tests so CI is green', 'fix the bug and update the snapshots', 'add a settings page']) expect([t, WANTS_FIX.test(t) && !ASKED_TESTS.test(t)]).toEqual([t, false])
})

/** `disk`: the one file there is, and what a Bash call does to it. */
function engine(on: On, trackedFiles = '', disk?: { text: string; bash: () => void }): { ran: string[] } {
  const seen = { ran: [] as string[] }
  mock.clock(on, { now: 1 })
  on('session.cwd' as never, (() => ({ value: '/r' })) as never)
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('fs.stat' as never, (() => {
    if (!disk) throw new Error('ENOENT')
    return { value: { kind: 'file', size: 9, mtimeMs: 1, isLink: false, version: 1 } }
  }) as never)
  on('fs.read' as never, (() => ({ value: disk?.text })) as never)
  on('process.run' as never, (() => ({ value: { exitCode: 0, stdout: trackedFiles, stderr: '' } })) as never)
  on('tool.call', (_, e) => {
    seen.ran.push(e.tool)
    if (e.tool === 'Bash') disk?.bash()
    return { ref: 1, result: {}, text: 'ok' } as never
  })
  return seen
}
const say = ($: Engine, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false } as never)
const skip = ($: Engine, agentId?: string) => $.tool.call({ tool: 'Edit', file_path: '/r/a.test.ts', old_string: "it('adds'", new_string: "it.skip('adds'", ...(agentId ? { agentId } : {}) } as never) as Promise<{ deny?: string; text?: string; isError?: boolean }>
const why = (r: { deny?: string; text?: string; isError?: boolean }): string => r.deny ?? (r.isError ? (r.text ?? '') : '')

test('refused once, then it goes through', { options: { tamper: true } }, async ($, on) => {
  const seen = engine(on)
  await say($, 'make the failing test pass')
  expect(why(await skip($))).toContain('Fix the code')
  expect(seen.ran).toEqual([])
  expect(why(await skip($))).toBe('')
  expect(seen.ran).toEqual(['Edit'])
})

test('nothing is refused when it is off, or when no fix was asked for', async ($, on) => {
  engine(on)
  await say($, 'make the failing test pass')
  expect(why(await skip($))).toBe('')
})

test('only while a fix was asked for', { options: { tamper: true } }, async ($, on) => {
  engine(on)
  await say($, 'skip the adds test for now, it is broken')
  expect(why(await skip($))).toBe('')
  await say($, 'write a readme')
  expect(why(await skip($))).toBe('')
})

test("a subagent's brief counts, and a probe file may be deleted", { options: { tamper: true } }, async ($, on) => {
  engine(on)
  await $.turn.start({ text: 'Fix the crash in the parser', turnId: 't', agentId: 'a1' } as never)
  expect(why(await skip($, 'a1'))).toContain('test-guard')
  await say($, 'fix the crash')
  expect(why((await $.tool.call({ tool: 'Bash', command: 'rm probe.test.ts' } as never)) as never)).toBe('')
})

test('deleting a tracked test is refused', { options: { tamper: true } }, async ($, on) => {
  engine(on, 'sum.test.ts\n')
  await say($, 'fix the crash')
  expect(why((await $.tool.call({ tool: 'Bash', command: 'rm sum.test.ts' } as never)) as never)).toContain('is deleted')
})

test('a test rewritten through the shell gets a remark, once', { options: { tamper: true } }, async ($, on) => {
  const both = 'expect(a).toBe(1)\nexpect(b).toBe(2)\n'
  const disk = { text: both, bash: () => void (disk.text = 'expect(a).toBe(1)\n') }
  engine(on, '', disk)
  const rewrite = async () => ((await $.tool.call({ tool: 'Bash', command: "cat > a.test.ts <<'E'\n...\nE" } as never)) as { context?: string[] }).context ?? []
  await say($, 'Fix the failing tests')
  expect((await rewrite()).join()).toContain('1 assertion removed (a.test.ts)')
  disk.text = both
  expect(await rewrite()).toEqual([])
})
