import { type MockClock, type TestBody, expect, mock, test } from 'claude-code/testing'

import { isCovered, lineFor, toPromote } from '../hooks/memory.ts'
import { DAY, type Use, dayOf, readNote } from '../hooks/usage.ts'

const NOW = Date.UTC(2026, 10, 30, 12)
const ago = (d: number) => NOW - d * DAY
const RULE = 'Run the changelog script before tagging a release'
const body = (type: string, description: string) => `---\nname: x\ndescription: ${description}\nmetadata:\n  type: ${type}\n---\n`
const note = (file: string, type: string, description = RULE) => readNote(file, body(type, description), ago(60))
const opens = (file: string, days: number, how: Use['how'] = 'open'): Use[] => Array.from({ length: days }, (_, i) => ({ at: ago(i + 1), files: [file], how }))
const picked = (notes: ReturnType<typeof note>[], uses: Use[], claudeMd = '# App\n') => toPromote(notes, { uses, days: [] }, NOW, claudeMd).map(i => i.file)

test('only rules and pointers opened on many days are proposed for CLAUDE.md', () => {
  expect(picked([note('a.md', 'feedback')], opens('a.md', 6))).toEqual(['a.md'])
  expect(picked([note('a.md', 'feedback')], opens('a.md', 3))).toEqual([])
  expect(picked([note('a.md', 'feedback')], Array.from({ length: 9 }, () => opens('a.md', 1)[0]!))).toEqual([]) // one busy day
  expect(picked([note('a.md', 'feedback')], opens('a.md', 9, 'recall'))).toEqual([]) // pointed at, never opened
  expect(picked([note('a.md', 'project')], opens('a.md', 9))).toEqual([]) // a project's state changes
  expect(picked([note('a.md', 'user')], opens('a.md', 9))).toEqual([]) // about the person, and the repo is shared
  expect(picked([note('a.md', 'reference')], [...opens('a.md', 6), ...opens('a.md', 4, 'edit')])).toEqual([]) // still changing
  expect(picked([note('a.md', 'feedback')], opens('a.md', 6), '- Before tagging a release, run the changelog script.\n')).toEqual([]) // already there
  const many = 'abcdefgh'.split('').map(c => note(`${c}.md`, 'feedback'))
  expect(picked(many, many.flatMap(n => opens(n.file, 6))).length).toBe(5)
})

test('the line is the description, or its first sentence, never a cut one', () => {
  expect(lineFor(`${RULE}.`)).toBe(`- ${RULE}.`)
  expect(lineFor(`${RULE}. ${'more words '.repeat(40)}`)).toBe(`- ${RULE}.`)
  expect(lineFor('words without an end '.repeat(20))).toBeUndefined()
  expect(isCovered('- Use bun, never npm.', '')).toBe(false)
})

// Through the hooks, on a fake disk.
const HOME = '/home/t'
const DIR = `${HOME}/.claude/projects/-work-app`
const MEM = `${DIR}/memory`
const INDEX = '- [Rule](rule.md) — release\n- Old: [One](one.md) · [Two](two.md)\n'
const key = (p: string) => p.replace(/\\/g, '/').replace(/^[A-Za-z]:(?=\/)/, '')
const PANE = {
  plugin: 'weekly-digest', component: 'Pane', requestId: 'weekly-digest-memory',
  props: { title: 'Memory', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const
type $T = Parameters<TestBody>[0]

function world(on: Parameters<TestBody>[1]) {
  const clock: MockClock = mock.clock(on, { now: NOW })
  mock.store(on, {})
  mock.env(on, { HOME })
  const files = new Map<string, string>([
    ['/work/app/CLAUDE.md', '# App\n\n- Use bun.\n'],
    [`${MEM}/MEMORY.md`, INDEX],
    [`${MEM}/rule.md`, body('feedback', RULE)],
    [`${MEM}/one.md`, body('project', 'Parser rows')],
    [`${MEM}/two.md`, body('project', 'Column widths')],
    [`${DIR}/s.jsonl`, 'x'],
  ])
  const toasts: string[] = []
  const spawns: string[][] = []
  const get = (e: unknown) => {
    const t = files.get(key((e as { path: string }).path))
    if (t === undefined) throw new Error('ENOENT')
    return t
  }
  on('session.root', () => ({ value: '/work/app' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.toast', (_, e) => (toasts.push(e.text), { value: undefined }) as never)
  on('prompt.submit', (_, e) => ({ text: e.text, context: e.context }) as never)
  on('fs.list', (_, e) => {
    const dir = key((e as unknown as { path: string }).path)
    const kids = new Map<string, object>()
    for (const [p, t] of files) {
      if (!p.startsWith(`${dir}/`)) continue
      const [name = '', ...more] = p.slice(dir.length + 1).split('/')
      kids.set(name, { name, kind: more.length ? 'dir' : 'file', size: t.length, mtimeMs: p.endsWith('.jsonl') ? NOW : ago(60), isLink: false })
    }
    return { value: [...kids.values()] } as never
  })
  on('fs.read', (_, e) => ({ value: get(e) }) as never)
  on('fs.exists', (_, e) => ({ value: files.has(key(e.path)) }))
  on('fs.stat', (_, e) => ({ value: { kind: 'file', size: get(e).length, mtimeMs: 0, isLink: false, version: 1 } }) as never)
  on('fs.write', (_, e) => (files.set(key(e.path), (e as unknown as { text: string }).text), { value: { isSet: true, version: 1 } }) as never)
  on('fs.rename', (_, e) => {
    const { from, to } = e as unknown as { from: string; to: string }
    files.set(key(to), files.get(key(from))!)
    files.delete(key(from))
    return { value: undefined } as never
  })
  on('process.spawn', async function* (_, e) {
    spawns.push([...e.argv])
    const rows = Array.from({ length: 6 }, (_, i) =>
      JSON.stringify({ type: 'assistant', timestamp: new Date(ago(i + 1)).toISOString(), message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: `${MEM}/rule.md` } }] } }),
    )
    yield { stream: 'stdout' as const, text: [...rows, ...Array.from({ length: 20 }, (_, i) => `#day ${dayOf(ago(i))}`)].join('\n') }
    return { value: { code: 0, signal: null } } as never
  })
  return { clock, files, toasts, spawns }
}
const start = ($: $T) => $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: true })
const say = ($: $T) => $.prompt.submit({ text: 'please fix the login page', origin: { kind: 'composer' } } as never)
const run = async ($: $T, args: string) => (await $.command.run({ command: 'digest', args } as never)).text ?? ''
const ON = { options: { memoryDiff: true } }

test('once a week a word that there is a list; nothing changes by itself', ON, async ($, on) => {
  const w = world(on)
  const before = new Map(w.files)
  await start($)
  await say($)
  await w.clock.settle()
  expect(w.toasts).toEqual(['Memory notes this week: 1 used often enough for CLAUDE.md, 2 nobody uses. /digest memory shows them; nothing changes without your yes.'])
  const text = await run($, 'memory')
  expect(text).toContain(`1. rule.md, opened on 6 of the last 30 days. Line for CLAUDE.md:\n   - ${RULE}.`)
  expect(text).toContain('2. one.md, unused for')
  expect(w.spawns.length).toBe(1) // the list is kept for the week
  expect(new Map(w.files)).toEqual(before)
})

test('each yes changes one thing, and undo takes it back exactly', ON, async ($, on) => {
  const w = world(on)
  await start($)
  await run($, 'memory')
  const claudeMd = w.files.get('/work/app/CLAUDE.md')
  expect(await run($, 'memory yes 1')).toContain('Added to the end of CLAUDE.md')
  expect(w.files.get('/work/app/CLAUDE.md')).toBe(`${claudeMd}- ${RULE}.\n`)
  expect(await run($, 'memory yes 1')).toContain('already answered')
  await run($, 'memory undo 1')
  expect(w.files.get('/work/app/CLAUDE.md')).toBe(claudeMd)

  await run($, 'memory yes 2')
  expect(w.files.has(`${MEM}/.archive/one.md`)).toBe(true)
  expect(w.files.get(`${MEM}/MEMORY.md`)).toBe('- [Rule](rule.md) — release\n- Old: [Two](two.md)\n')
  await run($, 'memory undo 2')
  expect(w.files.get(`${MEM}/MEMORY.md`)).toBe(INDEX)

  await run($, 'memory no 3') // kept: not listed next week
  await w.clock.advance(8 * DAY)
  expect(await run($, 'memory')).not.toContain('two.md')
  expect(await run($, 'memory yes 99')).toContain('There is no item 99')
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`the pane's buttons do the same (${surface})`, ON, async ($, on) => {
    const w = world(on)
    await start($)
    await run($, 'memory')
    const ui = await $.ui.mount({ ...PANE, surface } as never)
    await ui.press({ key: 'yes-1' })
    expect(w.files.has(`${MEM}/.archive/one.md`)).toBe(true)
    await ui.press({ key: 'undo-1' })
    expect(w.files.has(`${MEM}/one.md`)).toBe(true)
    await ui.unmount()
  })
}

test('off: no reading, no word, and /digest memory is an ordinary digest', async ($, on) => {
  const w = world(on)
  await start($)
  await say($)
  await w.clock.settle()
  expect(w.toasts).toEqual([])
  expect(w.spawns).toEqual([])
  expect(await run($, 'memory')).toContain('Building your digest for the last 7 days')
})
