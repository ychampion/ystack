import { expect, mock, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const NOW = Date.parse('2026-12-26T12:00:00Z')
type Disk = Map<string, string>
const looked: string[] = [] // paths read or looked at
const gits: string[][] = []
const gitsAtCall: number[] = [] // git calls made by the time the command itself ran

function engine(on: On, disk: Disk = new Map(), outputs: Record<string, string> = {}): void {
  mock.clock(on, { now: NOW })
  looked.length = gits.length = gitsAtCall.length = 0
  const index = [...disk.keys()] // git's index and HEAD keep a file that rm took
  on('session.start', () => ({}) as never)
  on('session.cwd' as never, (() => ({ value: '/r' })) as never)
  on('session.root' as never, (() => ({ value: '/r' })) as never)
  on('session.messages' as never, (() => ({ value: [] })) as never)
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('classic.Stop', () => ({}))
  on('classic.SubagentStop', () => ({}))
  on('fs.stat' as never, ((_: unknown, e: { path: string }) => {
    looked.push(e.path)
    if (!disk.has(e.path)) throw new Error('ENOENT')
    return { value: { kind: 'file', size: disk.get(e.path)!.length, mtimeMs: NOW - 1000, isLink: false, version: 1 } }
  }) as never)
  on('fs.read' as never, ((_: unknown, e: { path: string }) => ({ value: disk.get(e.path) })) as never)
  on('fs.exists' as never, ((_: unknown, e: { path: string }) => ({ value: disk.has(e.path) })) as never)
  on('process.run' as never, ((_: unknown, e: { argv: string[] }) => (gits.push(e.argv), {
    value: { exitCode: 0, stdout: e.argv.includes('ls-files') ? index.filter(k => e.argv.includes(k)).map(k => k.slice(3)).join('\n') : e.argv.includes('ls-tree') ? index.map(k => k.slice(3)).join('\n') : '/r\n', stderr: '' },
  })) as never)
  on('tool.call', (_, e) => {
    gitsAtCall.push(gits.length)
    if (e.tool === 'Bash' && e.command.includes('refused')) return { deny: 'no' } as never
    if (e.tool === 'Bash') for (const m of e.command.matchAll(/rm (\S+)/g)) disk.delete(`/r/${m[1]}`)
    const text = e.tool === 'Bash' ? (outputs[e.command] ?? '') : 'ok'
    return { ref: 1, result: {}, text } as never
  })
}
const say = ($: Engine, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false } as never)
const run = ($: Engine, command: string, agentId?: string) => $.tool.call({ tool: 'Bash', command, ...(agentId ? { agentId } : {}) } as never)
const stop = async ($: Engine, message: string): Promise<string | undefined> => ((await $.classic.Stop({ stop_hook_active: false, last_assistant_message: message } as never)) as { block?: string }).block

test('off by default: nothing is said', async ($, on) => {
  engine(on, new Map([['/r/src/old.ts', 'x']]))
  await say($, 'make it fast')
  await run($, 'rm src/old.ts')
  expect(await stop($, 'It now takes 40 ms.')).toBe(undefined)
})

test('a made-up number is sent back once', { options: { numbers: true } }, async ($, on) => {
  engine(on, new Map(), { 'bun bench.ts': 'mean 12.4 ms' })
  await say($, 'make it fast')
  await run($, 'bun bench.ts')
  const said = await stop($, 'It now takes 12.4 ms, down from 87 ms.')
  expect(said).toContain('"87 ms"')
  expect(said).not.toContain('"12.4 ms"')
  expect(await stop($, 'It now takes 12.4 ms, down from 87 ms.')).toBe(undefined)
  await say($, 'thanks')
  await run($, 'bun bench.ts')
  expect(await stop($, 'Still down from 87 ms.')).toBe(undefined)
})

test('a number from a subagent output or from the person is sourced', { options: { numbers: true } }, async ($, on) => {
  engine(on, new Map(), { 'bun bench.ts': 'mean 87.2 ms' })
  await say($, 'it takes 300 ms today, fix that')
  await run($, 'bun bench.ts', 'a1')
  expect(await stop($, 'Down from 300 ms to 87 ms.')).toBe(undefined)
})

test('a subagent is asked too, once', { options: { numbers: true } }, async ($, on) => {
  engine(on)
  await run($, 'ls', 'a1')
  const end = () => $.classic.SubagentStop({ stop_hook_active: false, agent_id: 'a1', agent_type: 'x', last_assistant_message: 'It is 4x faster.' } as never) as Promise<{ block?: string }>
  expect((await end()).block).toContain('"4x"')
  expect((await end()).block).toBe(undefined)
})

test('a silent deletion is sent back once, a told one is not', { options: { disclose: true } }, async ($, on) => {
  engine(on, new Map([['/r/src/old.ts', 'x'], ['/r/src/b.ts', 'x']]))
  await say($, 'fix the date bug')
  await run($, 'rm src/old.ts')
  const said = await stop($, 'Fixed the date bug.')
  expect(said).toContain('src/old.ts')
  expect(said).toContain('Deletions and deviations')
  expect(await stop($, 'Fixed the date bug.')).toBe(undefined)
  await say($, 'and the time bug')
  await run($, 'rm src/b.ts')
  expect(await stop($, 'Fixed. Deleted src/b.ts, unused.')).toBe(undefined)
})

test('git runs nothing the repo configures', { options: { disclose: true } }, async ($, on) => {
  engine(on, new Map([['/r/src/old.ts', 'x']]))
  await run($, 'rm src/old.ts')
  expect(gits.length).toBe(2)
  for (const argv of gits) expect(argv.slice(0, 6)).toEqual(['git', '--no-optional-locks', '-c', 'core.fsmonitor=', '-c', 'core.hooksPath=/dev/null'])
})

test('a network path is never looked at before the call is allowed', { options: { disclose: true } }, async ($, on) => {
  engine(on)
  await say($, 'fix it')
  for (const file_path of ['//host/share/a.ts', '\\\\host\\share\\a.ts']) await $.tool.call({ tool: 'Write', file_path, content: 'x' } as never)
  await run($, 'rm //host/share/b.ts && cat //host/share/c.ts')
  await run($, 'cd //host/share && rm d.ts')
  expect(looked).toEqual([])
  expect(gits).toEqual([])
  await $.tool.call({ tool: 'Write', file_path: '/r/a.ts', content: 'x' } as never)
  expect(looked.map(p => p.replace(/^[A-Z]:/, '').replace(/\\/g, '/'))).toEqual(['/r/a.ts'])
})

test('git is asked only after the command was allowed and ran', { options: { disclose: true } }, async ($, on) => {
  engine(on, new Map([['/r/src/old.ts', 'x'], ['/r/src/b.ts', 'x']]))
  await say($, 'fix the date bug')
  await run($, 'rm src/old.ts # refused')
  expect(gits).toEqual([])
  await run($, 'git rm src/b.ts')
  expect(gitsAtCall).toEqual([0, 0])
  expect(gits.some(a => a.includes('ls-tree'))).toBe(true)
  expect(await stop($, 'Fixed the date bug.')).toContain('src/b.ts')
})
