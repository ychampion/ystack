import { expect, test } from 'claude-code/testing'

import { buildIndex, match, parseNote, projectDir } from '../hooks/index.ts'

const note = (project: string, name: string, description: string) => ({ ...parseNote(`/m/${project}/${name}.md`, `---\nname: ${name}\ndescription: ${description}\n---\n`, false)!, project })
const filler = Array.from({ length: 200 }, (_, i) => note('C--work-other', `filler-${i}`, `unrelated topic number ${i} about gardening lettuce`))
const idx = buildIndex([
  note('C--work-app', 'heredoc-quotes', 'bash heredoc with an apostrophe truncates the script: syntax unexpected end'),
  note('C--work-other', 'heredoc-elsewhere', 'bash heredoc with an apostrophe truncates the script: syntax unexpected end'),
  note('C--work-other', 'spawn-exhaustion', 'Windows 0xC0000142 when too many agents spawn processes at once'),
  ...filler,
])
const ERR = 'bash: -c: line 97: syntax error: unexpected end of file (heredoc apostrophe)'

test('projectDir spells the folder as Claude Code names its memory folder', () => {
  expect(projectDir('C:\\Users\\me\\app')).toBe('C--Users-me-app')
  expect(projectDir('/home/me/app/')).toBe('-home-me-app')
})

test("on words alone, this project's note is recalled and another project's is not", () => {
  const own = new Set(['C--work-app'])
  const names = match(idx, ERR, 2, own).map(m => m.entry.name)
  expect(names).toContain('heredoc-quotes')
  expect(names).not.toContain('heredoc-elsewhere')
})

test("a specific error code still recalls another project's note", () => {
  const names = match(idx, 'spawn failed: 0xC0000142', 2, new Set(['C--work-app'])).map(m => m.entry.name)
  expect(names).toContain('spawn-exhaustion')
})

test('without an own set, every note is matched by the plain rule (as before)', () => {
  const names = match(idx, ERR, 2).map(m => m.entry.name)
  expect(names).toContain('heredoc-elsewhere')
})
