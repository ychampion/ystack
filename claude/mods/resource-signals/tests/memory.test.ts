import { expect, mock, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { checkArgv, isStartFailure, memoryWarning, readCheck } from '../hooks/memory.ts'
const MIN = 60_000
const GiB = 1024 ** 3
const KB = (gb: number) => (gb * GiB) / 1024

const fine = JSON.stringify({ freeKB: KB(12), totalKB: KB(60) })
// A real one: a leaking service left 2.8 GB of 63.8 and hooks died with exit codes 45 and 127.
const leak = JSON.stringify({
  freeKB: KB(2.8),
  totalKB: KB(63.8),
  service: { pid: 2960, bytes: 13.4 * GiB, names: ['DeviceAssociationService'] },
  top: [{ name: 'svchost', count: 97, bytes: 14.3 * GiB }, { name: 'claude', count: 26, bytes: 8.8 * GiB }],
})

test('normal memory says nothing; low memory and a leaking service are named', async () => {
  expect(memoryWarning(readCheck(fine)!, 6)).toBe(undefined)
  const w = memoryWarning(readCheck(leak)!, 6)!
  expect(w.person).toBe('Memory is low: 2.8 GB of 63.8 GB left. DeviceAssociationService holds 13.4 GB. Ask Claude to fix it.')
  expect(w.claude).toContain('claude x26 8.8 GB')
  expect(w.claude).toContain('without their yes')
  // The leak is worth saying days before memory runs out.
  const early = memoryWarning(readCheck(JSON.stringify({ ...JSON.parse(leak), freeKB: KB(20) }))!, 6)!
  expect(early.person).toContain('A Windows service is using too much memory')
  expect(readCheck('')).toBe(undefined)
})

test('which failures look like a program that could not start', async () => {
  for (const t of ['bash: fork: retry: Resource temporarily unavailable', 'EUNKNOWN: unknown error, uv_spawn', 'exited with 0xC0000142', 'The paging file is too small for this operation to complete.'])
    expect([t, isStartFailure(t)]).toEqual([t, true])
  for (const t of ['Exit code 1\n2 tests failed', 'command not found: foo', 'Exit code 127']) expect([t, isStartFailure(t)]).toEqual([t, false])
  expect(checkArgv(6).at(-1)!.includes('"')).toBe(false)
  // Never a bare name: that could start a powershell.exe lying in the project folder.
  expect(checkArgv(6)[0]).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  expect(checkArgv(6, 'D:\\Win')[0]).toBe('D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
})

function engine(on: On, answer: () => string, platform = 'windows') {
  const seen = { checks: 0, toasts: [] as string[], contexts: [] as string[] }
  mock.env(on, {})
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register' as never, (() => ({ value: { name: 'deadline' } })) as never)
  on('session.append' as never, ((_: unknown, e: unknown, next: (e: unknown) => unknown) => next(e)) as never)
  on('session.usage' as never, (() => ({ value: { startedAt: 0, context: { window: 1_000_000 } } })) as never)
  on('session.info' as never, (() => ({ value: { platform } })) as never)
  on('process.run' as never, (() => {
    seen.checks++
    return { value: { exitCode: 0, stdout: answer(), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  }) as never)
  on('ui.toast' as never, ((_: unknown, e: { text: string }) => {
    seen.toasts.push(e.text)
    return { value: undefined }
  }) as never)
  on('prompt.submit', (_, e) => {
    seen.contexts.push((e.context ?? []).join('\n'))
    return { text: e.text } as never
  })
  on('tool.call', (_, e) => ({ result: {}, text: (e as unknown as { command: string }).command }) as never)
  return seen
}
const bash = ($: Engine, output: string) => $.tool.call({ tool: 'Bash', command: output } as never) as Promise<{ context?: string[] }>
const BROKEN = 'Exit code 254\nbash: fork: Resource temporarily unavailable'

test('one check after a session opens, and none after that while nothing fails', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const seen = engine(on, () => fine)
  await $.session.start({ cwd: '/r', surface: 'terminal', isInteractive: true } as never)
  await clock.advance(MIN)
  for (let i = 0; i < 20; i++) {
    await clock.advance(30 * MIN)
    await bash($, 'ok')
  }
  expect(seen.checks).toBe(1)
  expect(seen.toasts).toEqual([])
})

test('a headless run does not check at the start', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const seen = engine(on, () => leak)
  await $.session.start({ cwd: '/r', surface: null, isInteractive: false } as never)
  await clock.advance(MIN)
  expect(seen.checks).toBe(0)
})

test('a burst of start failures makes one check; Claude and the person hear once', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const seen = engine(on, () => leak)
  const first = await bash($, BROKEN)
  expect((first.context ?? []).join(' ')).toContain('DeviceAssociationService holds 13.4 GB')
  for (let i = 0; i < 5; i++) expect(((await bash($, BROKEN)).context ?? []).join(' ').includes('DeviceAssociation')).toBe(false)
  expect([seen.checks, seen.toasts.length]).toEqual([1, 1])
  await clock.advance(31 * MIN)
  await bash($, BROKEN)
  expect(seen.checks).toBe(2)
})

test('a settings hook that failed starts the check; Claude reads it with the next result', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const seen = engine(on, () => leak)
  const row = (name: string) => $.session.append({ door: 'hook-context', origin: { kind: 'engine' }, uuid: 'u', message: { type: 'attachment', name, content: [] } } as never)
  await row('hook_success')
  await clock.advance(1)
  expect(seen.checks).toBe(0)
  await row('hook_non_blocking_error')
  await clock.advance(1)
  expect([seen.checks, seen.toasts.length]).toEqual([1, 1])
  expect(((await bash($, 'ok')).context ?? []).join(' ')).toContain('DeviceAssociationService')
})

test('the check itself cannot start', async ($, on) => {
  mock.clock(on, { now: 1_000_000 })
  const seen = engine(on, () => '')
  expect(((await bash($, BROKEN)).context ?? []).join(' ')).toContain('so did the memory check')
  expect(seen.toasts).toHaveLength(1)
})

test('not on other systems', async ($, on) => {
  mock.clock(on, { now: 1_000_000 })
  const seen = engine(on, () => leak, 'linux')
  await bash($, BROKEN)
  expect(seen.checks).toBe(0)
})
