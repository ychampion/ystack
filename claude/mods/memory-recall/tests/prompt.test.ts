import { type TestBody, expect, mock, test } from 'claude-code/testing'

import { headIndex, matchPrompt, parseNote, promptPointer } from '../hooks/index.ts'

const note = (project: string, name: string, description: string, body = '') => ({
  ...parseNote(`/m/${project}/${name}.md`, `---\nname: ${name}\ndescription: ${description}\n---\n${body}`, false)!,
  project,
})
const HEREDOC = 'Bash heredoc with an apostrophe in the body truncates the script; use a quoted delimiter'
const filler = Array.from({ length: 120 }, (_, i) => note('C--work-other', `filler-${i}`, `unrelated topic number ${i} about gardening lettuce and watering`))
const notes = [
  note('C--work-app', 'heredoc-quotes', HEREDOC, 'Long body about deploy pipelines, login pages, styling and databases.'),
  note('C--work-other', 'heredoc-elsewhere', HEREDOC),
  note('C--work-app', 'release-checklist', 'Before tagging a release run the changelog script and bump every plugin version'),
  note('C--work-app', 'spawn-exhaustion', 'Windows 0xC0000142 when too many agents spawn processes at once'),
  ...filler,
]
const idx = headIndex(notes)
const own = new Set(['C--work-app'])
const names = (prompt: string, o?: ReadonlySet<string>) => matchPrompt(idx, prompt, 3, o).map(m => m.entry.name)

test('a request about what a note covers recalls it', () => {
  expect(names('write a bash heredoc whose body has an apostrophe in it', own)).toContain('heredoc-quotes')
  expect(names('tag the release: bump every plugin version and run the changelog script', own)).toEqual(['release-checklist'])
})

test('weak overlap adds nothing', () => {
  expect(names('please fix the login page styling', own)).toEqual([])
  expect(names('write a deploy script in bash', own)).toEqual([]) // two shared words is not enough
  expect(names('water the lettuce in the garden', own)).toEqual([]) // words common across notes do not count
})

test('words in a note body do not match a prompt: only name and description are indexed', () => {
  expect(names('the login pages and databases in the deploy pipelines need styling', own)).toEqual([])
})

test("another project's note needs more evidence than this project's", () => {
  const found = names('bash heredoc apostrophe please', own)
  expect(found).toContain('heredoc-quotes')
  expect(found).not.toContain('heredoc-elsewhere')
  expect(names('bash heredoc apostrophe please')).toContain('heredoc-elsewhere') // without an own set, the plain rule
})

test('a specific error code recalls its note on its own', () => {
  expect(names('agents crash with 0xC0000142 again', own)).toContain('spawn-exhaustion')
})

test('the pointer stays short: at most 3 notes and about 140 tokens', () => {
  const long = 'x'.repeat(300)
  const hits = [1, 2, 3, 4].map(i => ({ entry: note('p', `note-${i}`, `${long} ${i}`), score: 1, shared: [] }))
  const text = promptPointer(hits)!
  expect(text.split('\n').length).toBeLessThanOrEqual(4)
  expect(text.length).toBeLessThanOrEqual(600)
  expect(promptPointer([])).toBeUndefined()
})

// Through the hooks: a fake home folder with one project's memory.
const HOME = '/home/t'
const MEM = `${HOME}/.claude/projects/-work-app/memory`
const FILES: Record<string, string> = {
  [`${MEM}/MEMORY.md`]: '- [Heredoc quotes](heredoc_quotes.md) — apostrophes\n',
  [`${MEM}/heredoc_quotes.md`]: `---\nname: heredoc-quotes\ndescription: ${HEREDOC}\nmetadata:\n  type: feedback\n---\nUse <<'EOF'.\n`,
  [`${MEM}/release_checklist.md`]: '---\nname: release-checklist\ndescription: Before tagging a release run the changelog script and bump every plugin version\n---\n',
  ...Object.fromEntries(
    Array.from({ length: 40 }, (_, i) => [`${HOME}/.claude/projects/-work-other/memory/f${i}.md`, `---\nname: f${i}\ndescription: gardening lettuce topic ${i}\n---\n`]),
  ),
}
const key = (p: string) => p.replace(/\\/g, '/').replace(/^[A-Za-z]:(?=\/)/, '') // Windows hands paths back with a drive letter

function world(on: Parameters<TestBody>[1]) {
  const contexts: (readonly string[] | undefined)[] = []
  mock.env(on, { USERPROFILE: HOME })
  on('session.root', () => ({ value: '/work/app' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'memory-audit' } }) as never)
  on('fs.list', (_, e) => {
    const dir = key((e as unknown as { path: string }).path)
    const kids = new Map<string, 'file' | 'dir'>()
    for (const f of Object.keys(FILES)) {
      if (!f.startsWith(`${dir}/`)) continue
      const rest = f.slice(dir.length + 1).split('/')
      kids.set(rest[0]!, rest.length > 1 ? 'dir' : 'file')
    }
    if (kids.size === 0) throw new Error('ENOENT')
    return { value: [...kids].map(([name, kind]) => ({ name, kind })) as never }
  })
  on('fs.read', (_, e) => {
    const text = FILES[key((e as unknown as { path: string }).path)]
    if (text === undefined) throw new Error('ENOENT')
    return { value: text as never }
  })
  on('prompt.submit', (_, e) => {
    contexts.push(e.context)
    return { text: e.text, context: e.context } as never
  })
  return contexts
}
const start = ($: Parameters<TestBody>[0]) => $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: true })
const submit = ($: Parameters<TestBody>[0], text: string, kind = 'composer') => $.prompt.submit({ text, origin: { kind } } as never)

test('a matching typed request gets one pointer, once per session; others get nothing', async ($, on) => {
  const contexts = world(on)
  await start($)
  await submit($, 'write a bash heredoc whose body has an apostrophe in it')
  expect(contexts[0]?.length).toBe(1)
  expect(contexts[0]?.[0]).toContain(`heredoc-quotes: ${HEREDOC} (${MEM}/heredoc_quotes.md)`)
  expect(contexts[0]?.[0]).not.toContain('release-checklist')

  await submit($, 'again: a bash heredoc whose body has an apostrophe')
  expect(contexts[1]).toBeUndefined() // already pointed at this session

  await submit($, 'please fix the login page styling')
  expect(contexts[2]).toBeUndefined()

  await submit($, 'tag the release: bump every plugin version and run the changelog script', 'task-notification')
  expect(contexts[3]).toBeUndefined() // only typed requests
})

test('recallOnPrompt off adds nothing', { options: { recallOnPrompt: false } }, async ($, on) => {
  const contexts = world(on)
  await start($)
  await submit($, 'write a bash heredoc whose body has an apostrophe in it')
  expect(contexts[0]).toBeUndefined()
})
