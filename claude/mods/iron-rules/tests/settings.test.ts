import { expect, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

type Seen = { ran: string[]; env: Record<string, string>; contexts: string[][] }

/** Stands in for the shell, the environment and the prompt beneath the plugin, and records what reached them. */
function engine(on: On, isEnvRefused = false): Seen {
  const seen: Seen = { ran: [], env: {}, contexts: [] }
  on('tool.call', async (_, e) => {
    if (e.tool === 'Bash') seen.ran.push(e.command)
    return { result: 'ok' }
  })
  on('env.set' as never, ((_: unknown, e: { name: string; value: string }) => {
    if (isEnvRefused) return { value: { deny: 'managed' } }
    seen.env[e.name] = e.value
    return { value: {} }
  }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }) as never)
  on('prompt.submit', (_, e) => {
    seen.contexts.push([...(e.context ?? [])])
    return { text: e.text } as never
  })
  return seen
}

const start = ($: Engine) => $.session.start({ source: 'startup', cwd: '/work' } as never)
const bash = ($: Engine, command: string) => ($.tool.call as unknown as (i: unknown) => Promise<{ deny?: string }>)({ tool: 'Bash', command })
const ask = ($: Engine, text: string) => $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false } as Parameters<typeof $.prompt.submit>[0])
const ALL = { gitName: 'octocat', gitEmail: 'o@example.com', useBun: true, noAttribution: true }

test('a fresh install changes nothing: every house rule is off until turned on', async ($, on) => {
  const seen = engine(on)
  await start($)
  await ask($, 'hi')
  const command = 'git commit -m "Co-Authored-By: Claude" && npm install'
  await bash($, command)
  expect(seen).toEqual({ ran: [command], env: {}, contexts: [[]] })
})

test('the identity goes into the environment and commands run exactly as written', { options: ALL }, async ($, on) => {
  const seen = engine(on)
  await start($)
  expect(seen.env).toEqual({ GIT_AUTHOR_NAME: 'octocat', GIT_AUTHOR_EMAIL: 'o@example.com', GIT_COMMITTER_NAME: 'octocat', GIT_COMMITTER_EMAIL: 'o@example.com' })
  const commands = ['git commit -m "Fix it"', 'git merge-base main HEAD', 'git merge main && git push']
  for (const c of commands) expect((await bash($, c)).deny).toBeUndefined()
  expect(seen.ran).toEqual(commands)
})

test('a command that breaks a rule goes back with the version to send', { options: ALL }, async ($, on) => {
  const seen = engine(on)
  await start($)
  const r = await bash($, 'git commit -m "x" -m "Co-Authored-By: Claude <noreply@anthropic.com>" && npm install')
  expect(r.deny).toContain('git commit -m "x" -m "" && bun install')
  expect(seen.ran).toEqual([])
})

test('git where the environment does not reach still needs the identity', { options: ALL }, async ($, on) => {
  engine(on)
  await start($)
  expect((await bash($, 'ssh box "git commit -m x"')).deny).toContain('-c user.name=octocat -c user.email=o@example.com commit')
})

test('an environment that cannot be set falls back to sending the command back', { options: ALL }, async ($, on) => {
  engine(on, true)
  await start($)
  expect((await bash($, 'git commit -m x')).deny).toContain('-c user.name=octocat')
})

test('the rules are said once, up front', { options: ALL }, async ($, on) => {
  const seen = engine(on)
  await start($)
  await ask($, 'first')
  await ask($, 'second')
  expect(seen.contexts.map(c => c.length)).toEqual([1, 0])
  expect(seen.contexts[0]?.[0]).toContain('bun and bunx')
})
