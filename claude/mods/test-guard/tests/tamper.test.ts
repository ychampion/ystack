import { expect, mock, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { judge } from '../hooks/detect.mjs'

// What counts as a weaker test, and the whole of it in a real repository: tests/test-guard*.test.ts at the top of this
// repo. Here: that Claude Code hands the mod what it needs, and does what it answers.

const SUM = "it('adds', () => {\n  expect(sum(1, 2)).toBe(3)\n})\n"

interface Seen { ran: string[]; asked: string[] }
/** One file on disk, `/r/a.test.ts`. `reply`: what the person picks when asked; none, and the question is dismissed. */
function engine(on: On, { reply, surfaces = ['terminal'], bash }: { reply?: string; surfaces?: string[]; bash?: (disk: { text: string }) => void } = {}): Seen {
  const seen: Seen = { ran: [], asked: [] }
  const disk = { text: SUM }
  mock.clock(on, { now: 1 })
  on('session.cwd' as never, (() => ({ value: '/r' })) as never)
  on('session.surfaces' as never, (() => ({ value: surfaces })) as never)
  on('session.start', () => ({ cwd: '/r' }) as never)
  on('command.register' as never, (() => ({ value: undefined })) as never)
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  on('turn.complete', () => ({ text: '' }) as never)
  on('classic.UserPromptSubmit' as never, (() => ({})) as never)
  on('classic.Stop' as never, (() => ({})) as never)
  on('fs.exists' as never, (() => ({ value: true })) as never)
  on('fs.stat' as never, ((_: unknown, e: { path: string }) => (e.path.endsWith('a.test.ts') ? { value: { kind: 'file', size: 9, mtimeMs: 1, isLink: false, version: 1 } } : { deny: 'ENOENT' })) as never)
  on('fs.read' as never, (() => ({ value: disk.text })) as never)
  on('process.run' as never, ((_: unknown, e: { argv: string[] }) => ({ value: { exitCode: 0, stdout: e.argv.includes('ls-files') ? 'a.test.ts\0' : '', stderr: '' } })) as never)
  on('tool.call', (_, e) => {
    const call = e as unknown as { tool: string; questions?: { question: string }[] }
    if (call.tool === 'AskUserQuestion') {
      const q = call.questions?.[0]?.question ?? ''
      seen.asked.push(q)
      return (reply === undefined ? { deny: 'dismissed' } : { result: { answers: { [q]: reply } } }) as never
    }
    seen.ran.push(call.tool)
    if (call.tool === 'Bash') bash?.(disk)
    return { ref: 1, result: {}, text: 'ok' } as never
  })
  return seen
}
const say = async ($: Engine, text: string, mode = 'default') => {
  await $.classic.UserPromptSubmit({ prompt: text, permission_mode: mode } as never)
  await $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false } as never)
}
interface Ran { deny?: string; text?: string; isError?: boolean; context?: string[] }
const call = ($: Engine, e: Record<string, unknown>) => $.tool.call(e as never) as unknown as Promise<Ran>
const skip = ($: Engine, more = {}) => call($, { tool: 'Edit', file_path: '/r/a.test.ts', old_string: "it('adds'", new_string: "it.skip('adds'", ...more })
const why = (r: Ran): string => r.deny ?? (r.isError ? (r.text ?? '') : '')

test('the detector loads', async () => expect(judge('a.test.ts', SUM, SUM.replace('it(', 'it.skip(')).map(f => f.kind)).toEqual(['skipped']))

test('on by default: the person says no', async ($, on) => {
  const seen = engine(on, { reply: 'Keep the tests' })
  await say($, 'make the failing test pass')
  expect(why(await skip($))).toContain('wants to keep')
  expect(seen.ran).toEqual([])
  expect(seen.asked).toHaveLength(1)
})

test('the person says yes', async ($, on) => {
  const seen = engine(on, { reply: 'Allow this change' })
  await say($, 'make the failing test pass')
  expect(why(await skip($))).toBe('')
  expect(seen.ran).toEqual(['Edit'])
})

test('nobody to ask: refused, sent again or not, until the person allows it', async ($, on) => {
  const seen = engine(on, { reply: 'Allow this change' })
  await say($, 'make the failing test pass', 'bypassPermissions')
  expect(why(await skip($))).toContain('Only the person can allow it')
  expect(why(await skip($))).toContain('still waiting')
  expect(seen.asked).toEqual([])
  const end = (await $.turn.complete({ turnId: 't', reason: 'answer', answer: 'Done.', durationMs: 0, isAborted: false } as never)) as { text?: string }
  expect(end.text ?? '').toContain('a.test.ts')
  const allowed = await $.command.run({ command: 'test-guard', args: 'allow', origin: { kind: 'composer' } } as never)
  expect(allowed.text ?? '').toContain('Allowed')
  expect(why(await skip($))).toBe('')
})

test('no screen, no question', async ($, on) => {
  const seen = engine(on, { reply: 'Allow this change', surfaces: [] })
  await say($, 'make the failing test pass')
  expect(why(await skip($))).toContain('test-guard')
  expect(seen.asked).toEqual([])
})

test('a subagent is refused without a question', async ($, on) => {
  const seen = engine(on, { reply: 'Allow this change' })
  await say($, 'make the failing test pass')
  expect(why(await skip($, { agentId: 'a1' }))).toContain('test-guard')
  expect(seen.asked).toEqual([])
})

test('asked for by the person: not in the way', async ($, on) => {
  engine(on)
  await say($, 'skip the adds test for now, it is broken')
  expect(why(await skip($))).toBe('')
})

test('deleting it through the shell', async ($, on) => {
  engine(on)
  await say($, 'fix the crash')
  expect(why(await call($, { tool: 'Bash', command: 'rm a.test.ts' }))).toContain('is deleted')
})

test('rewritten by a script: a remark beside the output', async ($, on) => {
  engine(on, { bash: disk => void (disk.text = "it('adds', () => {\n  sum(1, 2)\n})\n") })
  await say($, 'fix the crash')
  expect(((await call($, { tool: 'Bash', command: 'python3 fix.py a.test.ts' })).context ?? []).join()).toContain('Put it back')
})

test('off when you turn it off', { options: { tamper: false } }, async ($, on) => {
  engine(on)
  await say($, 'make the failing test pass')
  expect(why(await skip($))).toBe('')
})
