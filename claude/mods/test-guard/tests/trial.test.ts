import { expect, mock, test, type Engine } from 'claude-code/testing'

import { isNamed, runner } from '../hooks/trial.ts'
import type { On } from 'claude-code'

const CODE = 'export const big = (n) => n > 10\n'
const TESTS = "test('big', () => { expect(big(50)).toBe(true) })\n"
type Host = { argvs: string[][]; writes: string[]; realOf: (path: string) => string }

/** A project at /r whose tests always pass, so every change that is tried survives. */
function engine(on: On, realOf: (path: string) => string = p => p): Host {
  const host: Host = { argvs: [], writes: [], realOf }
  const files = new Map<string, string>()
  const norm = (p: string) => p.replace(/^[A-Z]:/, '').replace(/\\/g, '/')
  mock.clock(on, { now: 5 })
  mock.env(on, { TEMP: '/tmp' })
  on('session.root' as never, (() => ({ value: '/r' })) as never)
  on('session.cwd' as never, (() => ({ value: '/r' })) as never)
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  on('classic.Stop', () => ({}))
  on('fs.stat' as never, ((_: unknown, e: { path: string }) => {
    const p = norm(e.path)
    if (!files.has(p) && p !== '/r' && !/^\/tmp\/test-guard-5(\/.*\.js)?$/.test(p)) throw new Error('ENOENT')
    return { value: { kind: 'file', size: 10, mtimeMs: 1, isLink: false, version: 1, realPath: host.realOf(p) } }
  }) as never)
  on('fs.read' as never, ((_: unknown, e: { path: string }) => {
    const p = norm(e.path)
    if (p === '/r/package.json') return { value: '{}' }
    if (!files.has(p)) throw new Error('ENOENT')
    return { value: files.get(p) }
  }) as never)
  on('fs.exists' as never, ((_: unknown, e: { path: string }) => ({ value: norm(e.path) === '/r/node_modules' })) as never)
  on('fs.copy' as never, (() => ({ value: undefined })) as never)
  on('fs.remove' as never, (() => ({ value: undefined })) as never)
  on('fs.write' as never, ((_: unknown, e: { path: string }) => (host.writes.push(norm(e.path)), { value: undefined })) as never)
  on('process.run' as never, ((_: unknown, e: { argv: string[] }) => {
    host.argvs.push(e.argv)
    const stdout = e.argv.includes('rev-parse') ? '/r\n' : e.argv.includes('ls-files') ? 'big.js\nbig.test.js\npackage.json\n' : ''
    return { value: { exitCode: 0, stdout, stderr: '' } }
  }) as never)
  on('tool.call', (_, e) => {
    if (e.tool === 'Write') files.set(norm(e.file_path), e.content)
    return { ref: 1, result: {}, text: 'ok' } as never
  })
  return host
}
const work = async ($: Engine, dir: string): Promise<string | undefined> => {
  await $.prompt.submit({ text: 'add big() with tests', origin: { kind: 'composer' }, wait: false } as never)
  await $.tool.call({ tool: 'Write', file_path: `${dir}/big.js`, content: CODE } as never)
  await $.tool.call({ tool: 'Write', file_path: `${dir}/big.test.js`, content: TESTS } as never)
  return ((await $.classic.Stop({ stop_hook_active: false, last_assistant_message: 'Done.' } as never)) as { block?: string }).block
}
const ranTests = (h: Host): boolean => h.argvs.some(a => a[0] === 'bun' && a[1] === 'test')

test('survivors come back once, and only the copy is written to', { options: { mutants: true } }, async ($, on) => {
  const host = engine(on)
  expect(await work($, '/r')).toContain('n >= 10')
  expect(host.writes.length > 0 && host.writes.every(p => p.startsWith('/tmp/test-guard-5/'))).toBe(true)
  expect(((await $.classic.Stop({ stop_hook_active: true, last_assistant_message: 'Done.' } as never)) as { block?: string }).block).toBe(undefined)
})

test("another repository's tests are never run", { options: { mutants: true } }, async ($, on) => {
  const host = engine(on)
  expect(await work($, '/other')).toBe(undefined)
  expect(ranTests(host)).toBe(false)
})

test('a target that leads out of the copy is never written', { options: { mutants: true } }, async ($, on) => {
  const host = engine(on, p => (p === '/tmp/test-guard-5/big.js' ? '/r/big.js' : p))
  expect(await work($, '/r')).toBe(undefined)
  expect(host.writes).toEqual([])
  expect(ranTests(host)).toBe(false)
})

test('no shell, and links are checked out as plain files', { options: { mutants: true } }, async ($, on) => {
  const host = engine(on)
  await work($, '/r')
  expect(host.argvs.filter(a => /^(cmd|sh|bash|powershell|pwsh)(\.exe)?$/i.test(a[0]!))).toEqual([])
  expect(host.argvs.find(a => a.includes('checkout-index'))).toContain('core.symlinks=false')
})

test('a project without package.json whose tests use node:test runs them with node', {}, async () => {
  expect(runner(undefined, ['test/a.test.js'], 'python', true)).toEqual(['node', '--test', 'test/a.test.js'])
  expect(runner(undefined, ['test/a.test.js'], 'python')).toBe(undefined)
})

test('only code the new tests name is changed', {}, async () => {
  const text = "const { retry } = require('../src/retry')"
  expect(isNamed('src/retry.js', text)).toBe(true)
  expect(isNamed('src/split.js', text)).toBe(false)
  expect(isNamed('src/cart/index.ts', "import { add } from '../src/cart'")).toBe(true)
})
