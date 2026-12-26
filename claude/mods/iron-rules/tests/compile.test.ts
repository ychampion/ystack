import { expect, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { breaksPath, broken, commandsIn } from '../hooks/check.ts'
import { type Approved, blocksFor, compile, readApproved } from '../hooks/compile.ts'

const matches = (rule: string) => {
  const b = blocksFor(rule)
  return typeof b === 'string' ? b : b.map(x => `${x.kind}:${x.match}`)
}

test('rules that name a command or a path become blocks', async () => {
  const cases: [string, string[]][] = [
    ['Never force-push.', ['command:git push --force', 'command:git push -f']],
    ['Use bun, never npm/npx.', ['command:npm', 'command:npx']],
    ['Never use `npm`; use `bun` instead.', ['command:npm']],
    ['Do not run `docker system prune`.', ['command:docker system prune']],
    ['Never touch `gen/` or `vendor/`, they are generated.', ['path:gen/', 'path:vendor/']],
    ['Never commit `.env`.', ['command:git add .env']],
    ['Never push to `main`.', ['command:git push * main', 'command:git push * *:main']],
  ]
  for (const [rule, want] of cases) expect([rule, matches(rule)]).toEqual([rule, want])
})

test('rules with a condition, about one use, or about behaviour are listed, not blocked', async () => {
  for (const rule of ['Never push to main without a review.', 'Never `git add` this file.', 'Never speculate about code you have not opened.', "Don't add dependencies unless asked."]) expect([rule, typeof blocksFor(rule)]).toEqual([rule, 'string'])
  const r = compile('# Rules\n\n- Never force-push.\n```\nnever run this\n```\n- Never guess.\n', 'CLAUDE.md', '/work')
  expect(r.proposals.map(p => p.source)).toEqual(['CLAUDE.md:3'])
  expect(r.unchecked.map(u => u.source)).toEqual(['CLAUDE.md:7'])
})

const block = (kind: 'command' | 'path', match: string): Approved => ({ kind, match, rule: 'r', source: 's', root: '/work' })
const stops = (command: string, match: string) => broken({ tool: 'Bash', command }, [block('command', match)], '/work') !== undefined

test('a command is matched by what runs, not by what is mentioned', async () => {
  for (const c of ['git push --force', 'git push origin x --force', 'cd a && git -C /b push --force', 'X=1 git push --force']) expect([c, stops(c, 'git push --force')]).toEqual([c, true])
  for (const c of ['git push', 'git push --force-with-lease', 'git stash push --force', 'echo "git push --force"', 'git commit -m "no git push --force"', 'grep force log']) expect([c, stops(c, 'git push --force')]).toEqual([c, false])
  expect(stops('rm -r -f build', 'rm -rf')).toBe(true)
  expect(stops('pnpm install', 'npm')).toBe(false)
  expect(stops('git push origin HEAD:main', 'git push * *:main')).toBe(true)
  expect(stops('git push origin main-menu', 'git push * main')).toBe(false)
  expect(stops('git add src/.env', 'git add .env')).toBe(true)
  expect(commandsIn("a 'b; c' | d")).toEqual([['a', 'b; c'], ['d']])
})

test('paths: a folder, a name anywhere, and only in the folder the rule came from', async () => {
  expect(breaksPath('C:\\work\\vendor\\a\\b.ts', 'vendor/', 'C:/work')).toBe(true)
  expect(breaksPath('/work/src/vendors.ts', 'vendor/', '/work')).toBe(false)
  expect(breaksPath('/work/apps/web/.env', '.env', '/work')).toBe(true)
  expect(breaksPath('/work/.env.example', '.env', '/work')).toBe(false)
  expect(broken({ tool: 'Edit', path: '/other/vendor/a.ts' }, [block('path', 'vendor/')], '/other')).toBeUndefined()
})

test('a damaged file blocks nothing', async () => {
  for (const t of [undefined, 'x', '{}', '{"rules":[{"kind":"command"}]}', '{"rules":[{"kind":"command","match":" ","rule":"r","source":"s"}]}']) expect(readApproved(t)).toEqual([])
})

function world(on: On) {
  const disk: Record<string, string> = { '/work/CLAUDE.md': '- Never force-push.\n- Never edit `vendor/`.\n- Never guess.\n' }
  const ran: string[] = []
  const plain = (p: string) => p.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
  on('session.root' as never, (() => ({ value: '/work' })) as never)
  on('env.get' as never, ((_: unknown, e: { name: string }) => ({ value: e.name === 'HOME' ? '/home/me' : undefined })) as never)
  on('fs.read' as never, ((_: unknown, e: { path: string }) => ({ value: disk[plain(e.path)] })) as never)
  on('fs.write' as never, ((_: unknown, e: { path: string; content?: string; data?: string }) => ((disk[plain(e.path)] = String(e.content ?? e.data ?? (e as never as { text: string }).text)), { value: undefined })) as never)
  on('tool.call', (_, e) => (ran.push(e.tool), { result: 'ok', text: 'ok' }) as never)
  return { disk, ran }
}
const cmd = async ($: Engine, args: string, kind = 'composer') => ((await $.command.run({ command: 'iron-rules', args, origin: { kind } } as never)) as { text: string }).text
const call = ($: Engine, input: Record<string, unknown>) => ($.tool.call as unknown as (i: unknown) => Promise<{ deny?: string }>)(input)
const bash = ($: Engine, command: string) => call($, { tool: 'Bash', command })

test('nothing is active until the person approves it, one by one', async ($, on) => {
  const { disk } = world(on)
  expect((await bash($, 'git push --force')).deny).toBeUndefined()
  expect(await cmd($, 'approve 1')).toContain('compile first')
  const said = await cmd($, 'compile')
  for (const part of ['1. CLAUDE.md:1', '+ block command  git push --force', '2. CLAUDE.md:2', 'Never guess.']) expect(said).toContain(part)
  expect((await bash($, 'git push --force')).deny).toBeUndefined()
  expect(await cmd($, 'approve 1', 'sdk')).toContain('Only you')
  expect(await cmd($, 'approve 1')).toContain('git push --force')
  expect(Object.keys(disk)).toContain('/home/me/.claude/iron-rules.json')
  expect((await bash($, 'git push --force')).deny).toContain('CLAUDE.md:1')
  expect((await bash($, 'git push')).deny).toBeUndefined()
  const edit = () => call($, { tool: 'Edit', file_path: '/work/vendor/a.ts', old_string: 'a', new_string: 'b' })
  expect((await edit()).deny).toBeUndefined() // rule 2 was not approved
  await cmd($, 'approve 2')
  expect((await edit()).deny).toContain('vendor/')
  expect(await cmd($, 'remove 1')).toContain('Off')
  expect((await bash($, 'git push --force')).deny).toBeUndefined()
})
