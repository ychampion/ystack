import { type TestBody, expect, mock, test } from 'claude-code/testing'

import { counted, coveredNote, isCheckable, isRepeatedCorrection, staleTag, unusedNotes } from '../hooks/trust.ts'

test('a repeated correction is told from an ordinary request', () => {
  for (const t of [
    'I already told you to use bun, not npm',
    'how many times do I have to say this: no em dashes',
    'you keep adding comments to every line',
    "you're still using npm here",
    'stop adding a summary file after every task',
    'I told you not to push to main',
    'as I said, the fixtures are generated',
  ])
    expect([t, isRepeatedCorrection(t)]).toEqual([t, true])
  for (const t of ['run the tests again', 'again: a bash heredoc whose body has an apostrophe', 'stop the dev server', 'they told me the api is down', 'keep going', 'I asked for a quote from the printer'])
    expect([t, isRepeatedCorrection(t)]).toEqual([t, false])
})

test('paths are only checked on the kind of machine they belong to', () => {
  expect(isCheckable('C:/Users/a/x', 'C:/Users/a')).toBe(true)
  expect(isCheckable('/mnt/data/x', 'C:/Users/a')).toBe(false)
  expect(isCheckable('C:/Users/a/x', '/home/a')).toBe(false)
  expect(isCheckable('~/x', '/home/a')).toBe(true)
})

test('unused notes are named only after 30 days of counting', () => {
  const day = 86_400_000
  const uses = counted(undefined, ['/m/a.md'], 0)
  expect(unusedNotes(uses, ['/m/a.md', '/m/b.md'], 10 * day)).toBeUndefined()
  expect(unusedNotes(uses, ['/m/a.md', '/m/b.md'], 31 * day)).toEqual({ days: 31, files: ['b.md'] })
  expect(counted(uses, ['/m/a.md'], day).notes['/m/a.md']).toEqual({ n: 2, last: day })
  expect(staleTag([])).toBe('')
  expect(staleTag(['~/a', '~/b', '~/c'])).toContain('~/a and ~/b are gone, with 1 more')
})

const HOME = '/home/t'
const MEM = `${HOME}/.claude/projects/-work-app/memory`
const FILES: Record<string, string> = {
  [`${MEM}/reference_bun_pipes.md`]: '---\nname: bun-pipes-stall\ndescription: bun child process pipes stall on Windows\nmetadata:\n  type: reference\n---\n',
  [`${MEM}/bun.md`]: '---\nname: bun-not-npm\ndescription: Use bun, not npm, for package installs in each project\nmetadata:\n  type: feedback\n---\nWrapper script: ~/tools/pkg.sh\n',
  ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`${MEM}/f${i}.md`, `---\nname: f${i}\ndescription: gardening lettuce topic ${i}\n---\n`])),
}
const key = (p: string) => p.replace(/\\/g, '/').replace(/^[A-Za-z]:(?=\/)/, '')

function world(on: Parameters<TestBody>[1], answer = 'NONE', asked: string[] = []) {
  const contexts: (readonly string[] | undefined)[] = []
  on('session.model' as never, (() => ({ value: 'claude-opus-5-6' })) as never)
  on('model.complete', (_, e) => {
    asked.push(String((e as unknown as { prompt: string }).prompt))
    return { value: { isAnswered: true, text: answer, usage: { input_tokens: 1, output_tokens: 1 } } as never }
  })
  mock.env(on, { USERPROFILE: HOME })
  mock.clock(on, { now: 0 })
  mock.store(on, {})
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
  on('fs.exists', (_, e) => ({ value: FILES[key((e as unknown as { path: string }).path)] !== undefined }) as never)
  on('prompt.submit', (_, e) => {
    contexts.push(e.context)
    return { text: e.text, context: e.context } as never
  })
  return contexts
}
const start = ($: Parameters<TestBody>[0]) => $.session.start({ cwd: '/work/app', surface: 'terminal', isInteractive: true })
const submit = ($: Parameters<TestBody>[0], text: string) => $.prompt.submit({ text, origin: { kind: 'composer' } } as never)

test('a recalled note says when the files it names are gone', async ($, on) => {
  const contexts = world(on)
  await start($)
  await submit($, 'write the package installs script for each project')
  expect(contexts[0]?.[0]).toContain('bun-not-npm')
  expect(contexts[0]?.[0]).toContain('may be out of date: ~/tools/pkg.sh is gone')
})

test('a correction the notes already cover asks for something stronger than a note, even when it was recalled before', async ($, on) => {
  const asked: string[] = []
  const contexts = world(on, '1', asked)
  await start($)
  await submit($, 'write the package installs script for each project')
  expect(asked).toEqual([]) // an ordinary request costs nothing
  await submit($, 'I already told you to use bun, not npm')
  expect(asked[0]).toContain('1. bun-not-npm')
  expect(asked[0]).not.toContain('bun-pipes-stall') // a reference note is not something the person said
  expect(contexts[1]).toHaveLength(1)
  expect(contexts[1]?.[0]).toContain('it happened anyway: bun-not-npm')
})

test('a new correction adds nothing', async ($, on) => {
  const contexts = world(on, 'NONE')
  await start($)
  await submit($, 'I already told you the logo is blue')
  expect(contexts[0]).toBeUndefined()
  expect(coveredNote('7', [])).toBeUndefined()
  expect(coveredNote('Note 1 maybe', [])).toBeUndefined()
})
