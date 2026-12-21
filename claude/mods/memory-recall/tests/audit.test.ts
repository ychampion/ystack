import { expect, mock, test } from 'claude-code/testing'

import { auditMemory, formatAudit, namedPaths } from '../hooks/audit.ts'

const n = (file: string, name: string, description: string, body = '') => ({ file, text: `---\nname: ${name}\ndescription: ${description}\nmetadata:\n  type: project\n---\n${body}\n` })

const NOTES = [
  n('build_script.md', 'build-script', 'The build runs from one script at the repository root', 'Run /opt/app/build.sh, see [[release-checklist]] and [[missing-note]].'),
  n('release_checklist.md', 'release-checklist', 'Before tagging a release run the changelog script and bump every plugin version', 'Paths: /home/me/app/CHANGELOG.md and C:/Users/<name>/app.'),
  n('release_steps.md', 'release-steps', 'Before tagging a release, run the changelog script and bump every plugin version number'),
  n('Build-Script.md', 'Build Script', 'Something else entirely about lunch menus and weekly schedules'),
]
const INDEX = [
  '- [Build script](build_script.md) — one script',
  '- [Release checklist](release_checklist.md) — before tagging',
  '- [Old note](old_note.md) — deleted long ago',
].join('\n')

test('namedPaths finds absolute paths and skips placeholders and URLs', () => {
  expect(namedPaths('Run /opt/app/build.sh. Then ~/tools/x and /home/me/f.txt, see https://example.com/home/x.')).toEqual([
    '/opt/app/build.sh',
    '~/tools/x',
    '/home/me/f.txt',
  ])
  expect(namedPaths('C:/Users/<name>/app and ~/.config/{tool}/x')).toEqual([])
})

test('the audit reports each kind of problem', () => {
  const a = auditMemory(NOTES, INDEX, new Set(['/opt/app/build.sh']))
  expect(a.brokenLinks).toEqual([{ file: 'build_script.md', link: 'missing-note' }])
  expect(a.indexMissing).toEqual([{ line: 3, target: 'old_note.md' }])
  expect(a.notIndexed).toEqual(['release_steps.md', 'Build-Script.md'])
  expect(a.duplicates.map(d => `${d.a}|${d.b}|${d.why.split(' ')[0]}`)).toEqual([
    'build_script.md|Build-Script.md|same',
    'release_checklist.md|release_steps.md|descriptions',
  ])
  expect(a.stalePaths).toEqual([{ file: 'build_script.md', path: '/opt/app/build.sh' }])
})

test('a clean folder says so; no index is reported, not every note', () => {
  const solo = { ...NOTES[0]!, text: NOTES[0]!.text.replace(/\[\[[^\]]+\]\]/g, '[[build-script]]') }
  const clean = auditMemory([solo], '- [B](build_script.md)', new Set())
  expect(formatAudit('/m', clean, 1, true)).toContain('No problems found.')
  const none = auditMemory(NOTES, undefined, new Set())
  expect(none.notIndexed).toEqual([])
  expect(formatAudit('/m', none, NOTES.length, false)).toContain('No MEMORY.md index in this folder.')
})

// Through the command, on a fake disk: nothing is written.
const HOME = '/home/t'
const MEM = `${HOME}/.claude/projects/-work-app/memory`
const key = (p: string) => p.replace(/\\/g, '/').replace(/^[A-Za-z]:(?=\/)/, '') // Windows hands paths back with a drive letter

test('/memory-audit reports on this project’s folder and writes nothing', async ($, on) => {
  const files = new Map<string, string>([[`${MEM}/MEMORY.md`, INDEX], ...NOTES.map(x => [`${MEM}/${x.file}`, x.text] as [string, string])])
  const writes: string[] = []
  mock.env(on, { USERPROFILE: HOME })
  on('session.root', () => ({ value: '/work/app' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  mock.clock(on, { now: 0 })
  mock.store(on, {})
  on('command.register', () => ({ value: { command: 'memory-audit' } }) as never)
  on('fs.list', (_, e) => {
    const dir = key((e as unknown as { path: string }).path)
    const names = [...files.keys()].filter(f => f.startsWith(`${dir}/`)).map(f => f.slice(dir.length + 1))
    if (names.length === 0) throw new Error('ENOENT')
    return { value: names.map(name => ({ name, kind: 'file' as const })) as never }
  })
  on('fs.read', (_, e) => {
    const text = files.get(key((e as unknown as { path: string }).path))
    if (text === undefined) throw new Error('ENOENT')
    return { value: text as never }
  })
  on('fs.exists', (_, e) => ({ value: key((e as unknown as { path: string }).path) !== '/opt/app/build.sh' }))
  on('fs.write', (_, e) => {
    writes.push(String((e as unknown as { path: string }).path))
    return { value: undefined }
  })
  await $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: true })
  type Cmd = Parameters<typeof $.command.run>[0]
  const out = (await $.command.run({ command: 'memory-audit', args: '' } as Cmd)).text ?? ''
  expect(out).toContain(`Memory audit of ${MEM}: 4 notes.`)
  expect(out).toContain('build_script.md: [[missing-note]]')
  expect(out).toContain('MEMORY.md line 3: old_note.md')
  expect(out).toContain('build_script.md: /opt/app/build.sh')
  expect(out).not.toContain('CHANGELOG.md:') // exists on this disk
  expect(writes).toEqual([])
  expect((await $.command.run({ command: 'memory-audit', args: 'fix' } as Cmd)).text).toContain('/memory-audit all')
})
