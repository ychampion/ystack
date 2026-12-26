import { expect, test, type TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

// Wiring only: a stand-in plays git and the disk. What happens to real files is in the repository's tests/undo.test.ts.

const TREE = '1'.repeat(40)
type Fake = { calls: string[][]; seen: string[]; toasts: string[] }

function host(on: On, o: { isGit?: boolean; reply?: (args: string[]) => string | undefined; now?: () => number; tree?: () => string; onRun?: (args: string[]) => void } = {}): Fake {
  const fake: Fake = { calls: [], seen: [], toasts: [] }
  const refs: string[] = []
  on('session.cwd', () => ({ value: '/work/app' }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('env.get', () => ({ value: '/home/t' as never }))
  on('clock.now', () => ({ value: o.now?.() ?? 1000 }))
  on('ui.toast', (_, e) => {
    fake.toasts.push(JSON.stringify(e))
    return { value: undefined } as never
  })
  on('fs.stat', (_, e) => ({ value: { kind: /\.\w+$|index$/.test((e as unknown as { path: string }).path) ? 'file' : 'dir', size: 1, mtimeMs: 1, isLink: false } as never }))
  on('fs.list', () => ({ value: [] as never }))
  on('fs.read', () => ({ value: 'ref: refs/heads/main\n' as never }))
  on('fs.write', () => ({ value: undefined }))
  on('fs.remove', () => ({ value: undefined }) as never)
  on('fs.copy', () => ({ value: undefined }) as never)
  on('process.run', (_, e) => {
    const all = [...e.argv].slice(1)
    const args = all.filter((a, i) => a !== '-c' && all[i - 1] !== '-c')
    const sub = args[0] === '--git-dir' ? args.slice(2) : args
    fake.calls.push(sub)
    o.onRun?.(sub)
    let out = ''
    let code = 0
    if (sub[0] === 'rev-parse') {
      if (o.isGit === false) code = 128
      else out = '/work/app\n/work/app/.git\n/work/app/.git\n/work/app/.git/objects\nsha1\n'
    } else if (sub[0] === 'write-tree') out = `${o.tree?.() ?? TREE}\n`
    else if (sub[0] === 'commit-tree') out = `${'2'.repeat(40)}\n`
    else if (sub[0] === 'update-ref') refs.push(sub[1] as string)
    else if (sub[0] === 'for-each-ref') out = refs.join('\n')
    out = o.reply?.(sub) ?? out
    return { value: { exitCode: code, stdout: out, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('tool.call', (_, e) => {
    fake.seen.push(e.tool)
    return { result: 'ok' }
  })
  return fake
}

const ON = { options: { snapshots: true } }
const taken = (f: Fake) => f.calls.filter(c => c[0] === 'update-ref').map(c => c[1])
const run = ($: Parameters<TestBody>[0], args: string, kind = 'composer') => $.command.run({ command: 'undo-files', args, origin: { kind } } as never)

test('off by default: no git call at all', async ($, on) => {
  const f = host(on)
  await $.tool.call({ tool: 'Bash', command: 'rm -rf src' })
  await $.tool.call({ tool: 'Write', file_path: '/work/app/a.ts', content: 'x' })
  expect(f.calls).toEqual([])
  expect(f.seen).toEqual(['Bash', 'Write'])
})

test('one snapshot before the first change, none for reading, and another before a destructive command', ON, async ($, on) => {
  let n = 0
  const f = host(on, { tree: () => String(++n).padStart(40, '0') })
  await $.tool.call({ tool: 'Bash', command: 'git status' })
  expect(taken(f)).toEqual([])
  await Promise.all([
    $.tool.call({ tool: 'Edit', file_path: '/work/app/a.ts', old_string: 'a', new_string: 'b' }),
    $.tool.call({ tool: 'Bash', command: 'bun run build' }),
  ])
  await $.tool.call({ tool: 'Write', file_path: '/work/app/b.ts', content: 'x' })
  expect(taken(f)).toEqual(['refs/ystack/undo/sess-1/1'])
  await $.tool.call({ tool: 'Bash', command: 'rm -rf src' })
  expect(taken(f)).toEqual(['refs/ystack/undo/sess-1/1', 'refs/ystack/undo/sess-1/2'])
  expect(f.seen).toHaveLength(5)
})

test('Claude is told once that the files can be brought back, and not when nothing was saved', ON, async ($, on) => {
  host(on)
  const first = await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  expect((first.context ?? []).join()).toContain('/undo-files')
  const second = await $.tool.call({ tool: 'Bash', command: 'rm b.txt' })
  expect(second.context ?? []).toEqual([])
})

test('the same files again make no second snapshot', ON, async ($, on) => {
  const f = host(on)
  await $.tool.call({ tool: 'Bash', command: 'rm a.txt' })
  await $.tool.call({ tool: 'Bash', command: 'rm b.txt' })
  expect(taken(f)).toHaveLength(1)
})

test('outside git the call goes ahead and nothing is said', ON, async ($, on) => {
  const f = host(on, { isGit: false })
  await $.tool.call({ tool: 'Bash', command: 'rm -rf x' })
  expect(f.seen).toEqual(['Bash'])
  expect(f.toasts).toEqual([])
  expect((await run($, '')).text).toContain('not in a git repository')
})

test('too slow: the call goes ahead, the person is told once, and it rests after three', ON, async ($, on) => {
  let now = 1000
  const f = host(on, { now: () => now, onRun: a => void (a[0] === 'ls-files' && (now += 5000)) })
  for (const c of ['rm a', 'rm b', 'rm c', 'rm d']) await $.tool.call({ tool: 'Bash', command: c })
  expect(f.seen).toHaveLength(4)
  expect(taken(f)).toEqual([])
  expect(f.toasts).toHaveLength(1)
  expect(f.toasts[0]).toContain('no snapshot')
    const work = () => f.calls.filter(c => c[0] !== 'rev-parse').length
  const before = work()
  await $.tool.call({ tool: 'Bash', command: 'rm e' })
  expect(work()).toBe(before)
})

test('/undo-files with nothing saved says so, and that the setting is off', async ($, on) => {
  host(on)
  expect((await run($, '')).text).toContain('Snapshots are off')
})

// A snapshot in which this many .env files were deleted since, and what /undo-files 1 asks git for.
function manyEnvs(count: number) {
  const meta = { v: 1, at: 1000, top: '/work/app', why: 'before rm', raw: [], modes: {}, skipped: [], ignored: [] }
  const diffs: string[][] = []
  const reply = (a: string[]) => {
    if (a[0] === 'for-each-ref' && a.join(' ').includes('contents:body')) return `${'2'.repeat(40)} ${TREE} refs/ystack/undo/sess-1/1 ${JSON.stringify(meta)}\0`
    if (a[0] === 'diff-tree') return Array.from({ length: count }, (_, i) => `:100644 000000 ${'3'.repeat(40)} ${'0'.repeat(40)} D\0svc${i}/.env\0`).join('')
    if (a[0] === 'diff') {
      diffs.push(a)
      return '-KEY=the patch'
    }
    return undefined
  }
  return { diffs, reply }
}

test('files that may hold keys are taken out of the diff; with too many to name, there is no diff', async ($, on) => {
  const many = manyEnvs(201)
  host(on, { reply: many.reply })
  const text = (await run($, '1')).text ?? ''
  expect(many.diffs).toEqual([])
  expect(text).not.toContain('the patch')
  expect(text).toContain('201 files may hold keys')
})

test('up to that many are each excluded by name', async ($, on) => {
  const few = manyEnvs(200)
  host(on, { reply: few.reply })
  await run($, '1')
  expect(few.diffs[0]?.filter(a => a.startsWith(':(exclude')).length).toBe(200)
})
