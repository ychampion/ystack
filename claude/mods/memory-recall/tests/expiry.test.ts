import { type MockClock, type TestBody, expect, mock, test } from 'claude-code/testing'

import { type Place, isNoteName, placeOf, putBack, takeOut } from '../hooks/archive.ts'
import { DAY, dayOf, idleNotes, lastUses, notesNamed, readNote, useIn } from '../hooks/usage.ts'

const INDEX = ['# Memory', '', '- [Alpha](alpha.md) — first · really', '- Topic: [Beta](beta.md) · [Gamma](gamma.md) · [Delta](delta.md) — shared', '', '## More', '- [Epsilon](epsilon.md)', ''].join('\n')
const FILES5 = ['alpha.md', 'beta.md', 'gamma.md', 'delta.md', 'epsilon.md']

/** Archives in one order, restores in another, the way archiveNotes and restoreNote do. */
function roundTrip(index: string, out: readonly string[], back: readonly number[]): string {
  let text = index
  const places: Place[] = []
  for (const file of out) {
    const place = placeOf(places.reduceRight((t, p) => putBack(t, p), text), file)
    if (typeof place === 'string') throw new Error(`${file}: ${place}`)
    places.push(place)
    text = takeOut(text, file)
  }
  for (const i of back) text = putBack(text, places[i]!)
  return text
}

test('an index line comes back exactly, whatever went and in whichever order it returns', () => {
  for (const index of [INDEX, INDEX.replace(/\n/g, '\r\n'), INDEX.trimEnd()]) {
    for (const f of FILES5) expect(roundTrip(index, [f], [0])).toBe(index)
    expect(roundTrip(index, FILES5, [4, 3, 2, 1, 0])).toBe(index)
    expect(roundTrip(index, FILES5, [2, 0, 4, 1, 3])).toBe(index)
    expect(roundTrip(index, ['gamma.md', 'beta.md', 'delta.md'], [1, 2, 0])).toBe(index)
  }
  expect(takeOut(INDEX, 'gamma.md')).toContain('- Topic: [Beta](beta.md) · [Delta](delta.md) — shared')
})

test('a line that was edited meanwhile still gets its note back beside the old neighbour', () => {
  const place = placeOf(INDEX, 'gamma.md') as Place
  const edited = takeOut(INDEX, 'gamma.md').replace('Topic:', 'Subject:').replace('— shared', '— new words')
  expect(putBack(edited, place)).toContain('- Subject: [Beta](beta.md) · [Gamma](gamma.md) · [Delta](delta.md) — new words')
  expect(putBack(INDEX, place)).toBe(INDEX) // already there: not added twice
})

test('a note listed twice, or in a line that cannot be split, is left alone', () => {
  expect(placeOf(`${INDEX}- [Again](alpha.md)\n`, 'alpha.md')).toBe('tangled')
  expect(placeOf('- [A](a.md) and [B](b.md)', 'a.md')).toBe('tangled')
  expect(placeOf(INDEX, 'nobody.md')).toBe('absent')
})

const NOW = Date.UTC(2026, 10, 30, 12)
const ago = (d: number) => NOW - d * DAY
const note = (file: string, o: { type?: string; description?: string; body?: string; at?: number; pinned?: boolean } = {}) =>
  readNote(file, `---\nname: ${file.slice(0, -3)}\ndescription: ${o.description ?? 'how the parser splits rows'}\n${o.pinned ? 'pinned: true\n' : ''}metadata:\n  type: ${o.type ?? 'project'}\n---\n${o.body ?? ''}`, o.at ?? ago(40))
const every = Array.from({ length: 40 }, (_, i) => dayOf(ago(i))) // Claude ran every day
const due = (notes: ReturnType<typeof note>[], days = every, used = new Map<string, number>()) => idleNotes(notes, lastUses(notes, used), days, NOW, 14).map(n => n.file)

test('only days on which Claude ran count', () => {
  expect(due([note('a.md')])).toEqual(['a.md'])
  expect(due([note('a.md')], every.filter((_, i) => i > 27))).toEqual([]) // a four-week holiday
  expect(due([note('a.md', { at: ago(10) })])).toEqual([])
})

test('a use, a pin, or a used note that links to it keeps a note', () => {
  expect(due([note('a.md'), note('b.md')], every, new Map([['a.md', ago(3)]]))).toEqual(['b.md'])
  expect(due([note('a.md', { body: 'see [[b]]' }), note('b.md')], every, new Map([['a.md', ago(3)]]))).toEqual([])
  expect(due([note('a.md', { body: 'see [[b]]' }), note('b.md')])).toEqual(['a.md', 'b.md']) // linked from a note nobody used
  expect(due([note('a.md', { pinned: true })])).toEqual([])
})

test('what the person said, and account, deploy or safety facts, stay three times as long', () => {
  const dear = [note('f.md', { type: 'feedback' }), note('u.md', { type: 'user' }), note('d.md', { description: 'the deploy account for the site' })]
  expect(due(dear, every.slice(0, 41))).toEqual([])
  expect(due([{ ...note('a.md'), said: '- [A](a.md) — its repo must NEVER go public' }])).toEqual([])
  const older = Array.from({ length: 60 }, (_, i) => dayOf(ago(i)))
  expect(due(dear.map(n => ({ ...n, mtimeMs: ago(55) })), older)).toEqual(['d.md', 'f.md', 'u.md'])
})

const P = '-work-app'
const use = (at: number, name: string, input: object) => JSON.stringify({ type: 'assistant', timestamp: new Date(at).toISOString(), message: { content: [{ type: 'tool_use', name, input }] } })

test('uses are read from calls that name a few notes of this project, not from housekeeping or listings', () => {
  const mem = `/home/t/.claude/projects/${P}/memory`
  expect(useIn(use(NOW, 'Read', { file_path: `${mem}/a.md` }), P)).toEqual([{ at: NOW, files: ['a.md'], how: 'open' }])
  expect(useIn(use(NOW, 'Edit', { file_path: 'C:\\\\x\\\\-work-app\\\\memory\\\\a.md' }), P)[0]?.how).toBe('edit')
  expect(useIn(use(NOW, 'Read', { file_path: '/home/t/.claude/projects/-work-other/memory/a.md' }), P)).toEqual([])
  expect(useIn(use(NOW, 'Read', { file_path: `${mem}/MEMORY.md` }), P)).toEqual([])
  expect(useIn(JSON.stringify({ type: 'user', timestamp: new Date(NOW).toISOString(), message: { content: `${mem}/a.md` } }), P)).toEqual([])
  expect(notesNamed('abcdef'.split('').map(c => `${mem}/${c}.md`).join(' '), P)).toEqual([])
})

// Through the hooks, on a fake disk.
const HOME = '/home/t'
const MEM = `${HOME}/.claude/projects/${P}/memory`
const key = (p: string) => p.replace(/\\/g, '/').replace(/^[A-Za-z]:(?=\/)/, '')
type OnT = Parameters<TestBody>[1]
type $T = Parameters<TestBody>[0]
type Disk = { files: Map<string, { text: string; at: number; v: number }>; toasts: string[]; contexts: (readonly string[] | undefined)[]; clock: MockClock; removed: string[]; commands: string[]; spawns: { argv: readonly string[]; cwd?: string }[] }

const text = (name: string, description: string) => `---\nname: ${name}\ndescription: ${description}\nmetadata:\n  type: project\n---\n`
function world(on: OnT, o: { scan?: 'ok' | 'fails'; days?: number; archive?: boolean } = {}): Disk {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on, {})
  mock.env(on, { USERPROFILE: HOME })
  const files: Disk['files'] = new Map()
  const put = (p: string, t: string, at = ago(40)) => files.set(p, { text: t, at, v: (files.get(p)?.v ?? 0) + 1 })
  put(`${MEM}/MEMORY.md`, INDEX)
  put(`${MEM}/alpha.md`, text('alpha', 'The flux capacitor wants twelve gigawatts before calibration'))
  put(`${MEM}/beta.md`, text('beta', 'Parser rows'))
  put(`${MEM}/gamma.md`, text('gamma', 'Column widths'))
  for (let i = 0; i < 30; i++) put(`${HOME}/.claude/projects/-work-other/memory/f${i}.md`, text(`f${i}`, `gardening lettuce topic ${i}`))
  put(`${HOME}/.claude/projects/${P}/s.jsonl`, 'x', NOW)
  if (o.archive) put(`${MEM}/.archive/archive.json`, JSON.stringify({ notes: [{ file: 'old.md', stored: 'old.md', at: 0 }] }))
  const d: Disk = { files, toasts: [], contexts: [], clock, removed: [], commands: [], spawns: [] }
  on('session.root', () => ({ value: '/work/app' }))
  on('tool.call', () => ({ result: null, isError: true, text: 'File does not exist.' }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => (d.commands.push((e as unknown as { name: string }).name), { value: { command: 'x' } }) as never)
  on('ui.toast', (_, e) => (d.toasts.push(e.text), { value: undefined }) as never)
  on('fs.list', (_, e) => {
    const dir = key((e as unknown as { path: string }).path)
    const kids = new Map<string, object>()
    for (const [p, f] of files) {
      if (!p.startsWith(`${dir}/`)) continue
      const [name = '', ...more] = p.slice(dir.length + 1).split('/')
      kids.set(name, { name, kind: more.length ? 'dir' : 'file', size: more.length ? 0 : f.text.length, mtimeMs: more.length ? 0 : f.at, isLink: false })
    }
    if (kids.size === 0) throw new Error('ENOENT')
    return { value: [...kids.values()] } as never
  })
  const at = (e: unknown) => key((e as { path: string }).path)
  const get = (p: string) => {
    const f = files.get(p)
    if (!f) throw new Error('ENOENT')
    return f
  }
  on('fs.read', (_, e) => ({ value: get(at(e)).text }) as never)
  on('fs.exists', (_, e) => ({ value: files.has(at(e)) }))
  on('fs.stat', (_, e) => ({ value: { kind: 'file', size: 1, mtimeMs: get(at(e)).at, isLink: false, version: get(at(e)).v } }) as never)
  on('fs.write', (_, e) => {
    put(at(e), (e as unknown as { text: string }).text, d.clock.now())
    return { value: { isSet: true, version: 1 } } as never
  })
  on('fs.rename', (_, e) => {
    const { from, to } = e as unknown as { from: string; to: string }
    files.set(key(to), get(key(from)))
    files.delete(key(from))
    return { value: undefined } as never
  })
  on('fs.remove', (_, e) => (d.removed.push(at(e)), { value: undefined }) as never)
  on('process.spawn', async function* (_, e) {
    d.spawns.push(e)
    yield { stream: 'stdout' as const, text: [use(ago(2), 'Read', { file_path: `${MEM}/beta.md` }), ...every.slice(0, o.days ?? 40).map(x => `#day ${x}`)].join('\n') }
    return { value: { code: o.scan === 'fails' ? 1 : 0, signal: null } } as never
  })
  on('prompt.submit', (_, e) => (d.contexts.push(e.context), { text: e.text, context: e.context }) as never)
  return d
}
const start = ($: $T) => $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: true })
async function say($: $T, d: Disk, t = 'please fix the login page') {
  await $.prompt.submit({ text: t, origin: { kind: 'composer' } } as never)
  await d.clock.settle()
}
const run = async ($: $T, args: string) => (await $.command.run({ command: 'memory-archive', args } as never)).text ?? ''
const ON = { options: { expireDays: 14 } }

test('the first run only lists; the next day moves; restore puts note and index back exactly', ON, async ($, on) => {
  const d = world(on)
  const alpha = d.files.get(`${MEM}/alpha.md`)!.text
  await start($)
  await say($, d)
  expect(d.toasts.length).toBe(1)
  expect(d.toasts[0]).toContain('2 notes unused for 14+ working days would move')
  expect(d.toasts[0]).toContain('alpha, gamma') // beta was opened two days ago
  expect(d.files.has(`${MEM}/alpha.md`)).toBe(true)
  expect(d.files.get(`${MEM}/MEMORY.md`)!.text).toBe(INDEX)

  await d.clock.advance(DAY)
  await say($, d)
  expect(d.toasts[1]).toContain('2 notes unused for 14+ working days moved')
  expect(d.files.has(`${MEM}/alpha.md`)).toBe(false)
  expect(d.files.get(`${MEM}/.archive/alpha.md`)!.text).toBe(alpha)
  expect(d.files.get(`${MEM}/MEMORY.md`)!.text).not.toContain('gamma.md')
  await say($, d)
  expect(d.toasts.length).toBe(2) // once a day
  expect(d.spawns.length).toBe(1) // the transcripts are read once, not daily

  expect(await run($, '')).toContain('Archived (2)')
  expect(await run($, 'restore nobody')).toContain('No archived note called')
  expect(await run($, 'restore alpha')).toContain('Restored alpha.md')
  expect(d.files.get(`${MEM}/alpha.md`)!.text).toBe(alpha)
  await run($, 'restore all')
  expect(d.files.get(`${MEM}/MEMORY.md`)!.text).toBe(INDEX)
  expect(await run($, 'now')).toBe('Nothing to move.') // a restored note starts a new clock
  expect(d.removed).toEqual([]) // nothing is ever deleted
})

test('an archived note is still found by a prompt, with how to bring it back', ON, async ($, on) => {
  const d = world(on)
  await start($)
  await say($, d)
  await run($, 'now')
  await say($, d, 'the flux capacitor needs calibration at twelve gigawatts')
  const said = d.contexts.at(-1)?.join('\n') ?? ''
  expect(said).toContain(`${MEM}/.archive/alpha.md`)
  expect(said).toContain('/memory-archive restore alpha')
})

test('keep holds a note, and a note that came back under the same name is not overwritten', ON, async ($, on) => {
  const d = world(on)
  await start($)
  await say($, d)
  expect(await run($, 'keep gamma')).toContain('gamma.md stays')
  await run($, 'now')
  expect(d.files.has(`${MEM}/gamma.md`)).toBe(true)
  d.files.set(`${MEM}/alpha.md`, { text: 'a new note', at: NOW, v: 1 })
  expect(await run($, 'restore alpha')).toContain('exists again')
  expect(d.files.get(`${MEM}/alpha.md`)!.text).toBe('a new note')
  expect(d.files.has(`${MEM}/.archive/alpha.md`)).toBe(true)
})

test('a project Claude rarely ran in, or transcripts that cannot be read, lose nothing', ON, async ($, on) => {
  const d = world(on, { scan: 'fails' })
  await start($)
  await say($, d)
  expect(d.toasts[0]).toContain('could not be read')
  expect(await run($, 'now')).toBe('Nothing to move.')
  expect(d.files.has(`${MEM}/alpha.md`)).toBe(true)
})

test('off: no command, no scan, no move', async ($, on) => {
  const d = world(on)
  await start($)
  await say($, d)
  await d.clock.advance(DAY)
  await say($, d)
  expect(d.commands).toEqual(['memory-audit'])
  expect(d.toasts).toEqual([])
  expect(d.spawns).toEqual([])
  expect(d.files.has(`${MEM}/alpha.md`)).toBe(true)
})

test('off with an archive left: the command is there', async ($, on) => {
  const d = world(on, { archive: true })
  await start($)
  expect(d.commands).toContain('memory-archive')
  expect(await run($, 'now')).toContain('Use /memory-archive')
})

test('a name in archive.json that leads out of the folder is never moved', ON, async ($, on) => {
  for (const bad of ['../x.md', '..\\\\x.md', 'C:x.md', '/etc/x.md', 'a\u0000.md', 'MEMORY.md', 'x.txt', 7]) expect(isNoteName(bad)).toBe(false)
  expect(isNoteName('project_x-1.md')).toBe(true)
  const d = world(on)
  d.files.set(`${MEM}/.archive/archive.json`, { text: JSON.stringify({ notes: [{ file: '../../evil.md', stored: 'a.md', at: 0 }, { file: 'b.md', stored: '../alpha.md', at: 0 }] }), at: NOW, v: 1 })
  await start($)
  const before = [...d.files.keys()].sort()
  expect(await run($, 'restore evil')).toContain('No archived note called')
  await run($, 'restore all')
  expect([...d.files.keys()].sort()).toEqual(before)
})

test('the word on where an archived note went is only for this session’s own memory folder', ON, async ($, on) => {
  const d = world(on, { archive: true })
  const other = `${HOME}/.claude/projects/-work-other/memory`
  d.files.set(`${other}/.archive/archive.json`, d.files.get(`${MEM}/.archive/archive.json`)!)
  await start($)
  const read = async (path: string) => (await ($.tool.call as unknown as (input: object) => Promise<{ context?: string[] }>)({ tool: 'Read', file_path: path })).context?.join('\n') ?? ''
  expect(await read(`${MEM}/old.md`)).toContain(`${MEM}/.archive/old.md`)
  expect(await read(`${other}/old.md`)).toBe('')
  expect(await read('/work/app/vendor/memory/old.md')).toBe('')
})

test('the transcripts are read by a program named by its full path, not from the project folder', ON, async ($, on) => {
  const d = world(on)
  await start($)
  await say($, d)
  expect(d.spawns[0]!.argv[0]).toMatch(/^(?:\/bin\/sh|[A-Z]:\\Windows\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe)$/i)
  expect(d.spawns[0]!.cwd).toMatch(/memory-recall$/)
})
