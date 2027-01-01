import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { type Io } from '../claude/mods/ystack-setup/hooks/autoupdate.ts'
import { mcpLine } from '../claude/mods/ystack-setup/hooks/mcps.ts'
import { AGENTS, connect, connected, load, packages, page, stale, suggest, tickets } from '../skills/mcp-directory/scripts/mcp.mjs'

const root = join(import.meta.dir, '..')
const SCRIPT = join(root, 'skills/mcp-directory/scripts/mcp.mjs')
const data = load()
const server = (id: string) => data.servers.find((s: { id: string }) => s.id === id)
let box = ''
beforeAll(() => { box = mkdtempSync(join(tmpdir(), 'mcp-')) })
afterAll(() => rmSync(box, { recursive: true, force: true }))

let n = 0
/** A project with these files; no git unless asked. */
function project(files: Record<string, string>): string {
  const dir = join(box, `p${n++}`)
  mkdirSync(dir)
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true })
    writeFileSync(join(dir, f), text)
  }
  return dir
}
const look = (files: Record<string, string>, more: object = {}) => suggest(project(files), { home: join(box, 'nobody'), which: () => false, ...more })
const ids = (rows: { server: { id: string } }[]) => rows.map(r => r.server.id)
const pkg = (dependencies: object, more: object = {}) => JSON.stringify({ name: 'app', private: true, dependencies, ...more })

describe('the list', () => {
  test('every entry says who makes it, what it can change, how to sign in, and when that was read', () => {
    expect(new Set(data.servers.map((s: { id: string }) => s.id)).size).toBe(data.servers.length)
    for (const s of data.servers) {
      for (const k of ['name', 'by', 'gives', 'writes', 'signIn']) expect([s.id, k, typeof s[k] === 'string' && s[k].length > 3]).toEqual([s.id, k, true])
      expect([s.id, /^https:\/\//.test(s.docs), /^\d{4}-\d\d-\d\d$/.test(s.checked), !!s.url !== !!s.npm]).toEqual([s.id, true, true, true])
      expect([s.id, data.views.some((v: { servers: string[] }) => v.servers.includes(s.id)), s.needs.length > 0]).toEqual([s.id, true, true])
      if (s.npm) expect([s.id, /^\d+\.\d+\.\d+$/.test(s.npm.version)]).toEqual([s.id, true]) // pinned, never "latest"
      for (const p of [s.signs?.says, ...(s.signs?.links ?? [])].filter(Boolean)) new RegExp(p)
    }
    for (const v of data.views) for (const id of v.servers) expect([v.id, id, server(id) !== undefined]).toEqual([v.id, id, true])
  })

  test('our own product says that it is ours', () => {
    expect(server('openbase').own).toBe(true)
    expect(server('openbase').by).toContain('makers of ystack')
  })
})

describe('what a project points at', () => {
  test('a package the app runs on, with the file as evidence', () => {
    const r = look({ 'package.json': pkg({ '@sentry/nextjs': '9' }), '.env.example': 'SENTRY_DSN=\n' })
    expect(ids(r.picks)).toEqual(['sentry'])
    expect(r.picks[0]!.why.join()).toContain('@sentry/nextjs in package.json')
  })

  test('nothing for a library, an integration it supports, or an example in the repo', () => {
    for (const files of [
      { 'Cargo.toml': '[dependencies]\nregex = "1"\n' },
      { 'package.json': JSON.stringify({ name: 'lib', exports: './a.js', dependencies: { stripe: '1' } }) },
      { 'packages/adapter-supabase/package.json': pkg({ '@supabase/supabase-js': '2' }) },
      { 'examples/shop/package.json': pkg({ stripe: '1' }) },
      { 'go.mod': 'module x\nrequire (\n\tgo.mongodb.org/mongo-driver/v2 v2.0.0\n)\n' },
    ]) {
      const r = look(files as Record<string, string>)
      expect([Object.keys(files)[0], ids(r.picks), r.ask]).toEqual([Object.keys(files)[0], [], []])
    }
  })

  test('what AGENTS.md says about the project counts; a README that names a product does not by itself', () => {
    expect(ids(look({ 'AGENTS.md': 'Every branch starts from a Linear issue.\n' }).picks)).toEqual(['linear'])
    expect(ids(look({ 'README.md': 'Works with Sentry and Datadog.\n' }).picks)).toEqual([])
  })

  test('at most three, and the rest are named', () => {
    const r = look({ 'package.json': pkg({ '@sentry/node': '1', '@supabase/supabase-js': '2', 'posthog-js': '1', stripe: '1' }) })
    expect([ids(r.picks), ids(r.more)]).toEqual([['sentry', 'supabase', 'posthog'], ['stripe']])
  })

  test('what is connected already is not suggested, in the project or for the person, and another folder is not this one', () => {
    const files = { 'package.json': pkg({ '@sentry/node': '1' }) }
    const set = JSON.stringify({ mcpServers: { s: { type: 'http', url: 'https://mcp.sentry.dev/mcp' } } })
    expect(ids(look({ ...files, '.mcp.json': set }).already)).toEqual(['sentry'])
    const home = project({ '.claude.json': JSON.stringify({ projects: { '/elsewhere': JSON.parse(set) } }) })
    expect(ids(look(files, { home }).picks)).toEqual(['sentry'])
    const mine = project({ '.claude.json': set })
    expect([ids(look(files, { home: mine }).picks), ids(look(files, { home: mine }).already)]).toEqual([[], ['sentry']])
  })

  test('finds servers kept in a big settings file, for the main checkout, in another folder, or under an older package', () => {
    const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, stdio: 'ignore' })
    const main = realpathSync(project({ 'package.json': pkg({ '@sentry/node': '1' }), 'apps/web/package.json': pkg({ '@supabase/supabase-js': '2' }) }))
    git(main, 'init', '-q')
    git(main, 'add', '-A')
    git(main, 'commit', '-qm', 'x')
    const tree = join(realpathSync(box), 'tree')
    git(main, 'worktree', 'add', '-q', tree)
    const kept = { mcpServers: { a: { url: 'https://mcp.sentry.dev/mcp' }, b: { command: 'npx', args: ['@supabase/mcp-server-supabase'] } } }
    const settings = JSON.stringify({ projects: { [main.replace(/\\/g, '/')]: kept }, history: 'x'.repeat(2_000_000) })
    const home = project({ '.claude.json': settings })
    for (const dir of [main, tree, join(main, 'apps/web')]) expect([dir, ids(suggest(dir, { home }).picks)]).toEqual([dir, []])
    writeFileSync(join(main, '.mcp.json'), JSON.stringify(kept))
    expect(ids(suggest(join(main, 'apps/web'), { home: join(box, 'nobody') }).picks)).toEqual([])
    const moved = project({ '.claude.json': settings })
    expect([...connected(main, data.servers, join(box, 'nobody'), moved).keys()]).toEqual(['sentry', 'supabase'])
  })

  test('a server for docs only is not the account, and a module someone else pulled in is not used here', () => {
    const docs = JSON.stringify({ mcpServers: { c: { url: 'https://docs.mcp.cloudflare.com/mcp' } } })
    expect(ids(look({ 'wrangler.toml': '', '.mcp.json': docs }).picks)).toEqual(['cloudflare'])
    expect(packages('go.mod', 'require (\n\tgithub.com/getsentry/sentry-go v0.1.0 // indirect\n\tgithub.com/x/y v1.0.0 // pinned\n)')).toEqual(['github.com/x/y'])
  })

  test('a need is met by what the project uses, by the command line first, or by a question', () => {
    const app = { 'package.json': pkg({ '@neondatabase/serverless': '1' }) }
    expect(ids(look(app, { need: 'the real database schema' }).picks)).toEqual(['neon'])
    const pr = look(app, { need: 'the review comments on the pull request' })
    expect([ids(pr.picks), ids(pr.cli)]).toEqual([[], ['github']])
    const sentry = { 'package.json': pkg({ '@sentry/node': '1' }) }
    for (const need of ['production exceptions', 'why it crashes in production', 'the crashing request']) expect([need, ids(look(sentry, { need }).picks)]).toEqual([need, ['sentry']])
    const odd = look(sentry, { need: 'zebra' })
    expect([ids(odd.picks), ids(odd.around)]).toEqual([[], ['sentry']])
    const errors = look(app, { need: 'production errors' })
    expect([ids(errors.picks), ids(errors.ask)]).toEqual([[], ['sentry', 'datadog', 'posthog']])
    // What the project uses answers first, and a browser is not offered for an error someone else saw.
    const blank = look({ 'package.json': pkg({ 'posthog-js': '1' }) }, { need: 'production errors behind a blank page' })
    expect(ids(blank.picks)).toEqual(['posthog'])
  })

  test('a sample env file gives names and hosts, and nothing it holds is printed', () => {
    const dir = project({ '.env.example': `DATABASE_URL=postgres://u:${'SECRET'}@ep-x.us-east-2.aws.neon.tech/db\n`, '.env': `SENTRY_AUTH_TOKEN=${'SECRET'}\n`, 'AGENTS.md': 'We use Neon Postgres.\n' })
    const out = execFileSync(process.execPath, [SCRIPT, 'suggest', dir], { encoding: 'utf8', env: { ...process.env, HOME: box, USERPROFILE: box } })
    expect(out).toContain('a neon.tech address in .env.example')
    expect(out).not.toMatch(/SECRET/)
  })

  test('ticket keys in commits mean a tracker; names of standards do not', () => {
    const many = (prefix: string) => Array.from({ length: 40 }, (_, i) => `fix a thing (${prefix}-${100 + i})`)
    expect(tickets(many('ENG'))).toMatchObject({ example: 'ENG-100', count: 40 })
    expect(tickets(many('NIP'))).toBeUndefined()
    expect(tickets(['one ENG-1', 'two'])).toBeUndefined()
  })

  test('package names in the manifests of other languages', () => {
    expect(packages('requirements.txt', 'sentry-sdk[django]==2.1\n# stripe\nredis\n')).toEqual(['sentry-sdk', 'redis'])
    expect(packages('pyproject.toml', 'dependencies = [\n  "posthog>=3",\n]\n')).toContain('posthog')
    expect(packages('Gemfile', "gem 'sentry-rails', '~> 5'\n")).toContain('sentry-rails')
    expect(packages('pubspec.yaml', 'dependencies:\n  firebase_core: ^3.0.0\n')).toContain('firebase_core')
  })
})

describe('connecting', () => {
  test('reading only where the maker has an address for it, and only then', () => {
    for (const s of data.servers) for (const agent of Object.keys(AGENTS)) {
      const c = connect(s, agent)
      if (c.command === undefined) { expect([s.id, c.notes[1]]).toEqual([s.id, s.docs]); continue }
      if (s.readOnly?.url) {
        expect([s.id, agent, c.command.includes(s.readOnly.url)]).toEqual([s.id, agent, true])
        expect([s.id, agent, connect(s, agent, true).command!.includes(s.readOnly.url)]).toEqual([s.id, agent, false])
      }
      if (s.npm?.readOnlyArgs) expect(c.command).toContain(s.npm.readOnlyArgs[0])
      if (s.npm) expect(c.command).toContain(`${s.npm.name}@${s.npm.version}`)
      // Double quotes hold in bash, PowerShell and cmd.exe as long as nothing in them is special there.
      if (!c.command.startsWith('#')) expect([s.id, agent, c.command.includes("'")]).toEqual([s.id, agent, false])
      for (const [, inner] of c.command.matchAll(/"([^"]*)"/g)) if (!c.command.startsWith('#')) expect([s.id, /[$`!\\%]/.test(inner!)]).toEqual([s.id, false])
    }
  })

  test('a limit goes into the address, with or without writing, and nothing else gets through', () => {
    expect(connect(server('supabase'), 'codex', false, ['project_ref=abc', 'features=database,docs']).command).toContain('"https://mcp.supabase.com/mcp?read_only=true&project_ref=abc&features=database,docs"')
    expect(connect(server('supabase'), 'codex', true, ['project_ref=abc']).command).toContain('"https://mcp.supabase.com/mcp?project_ref=abc"')
    for (const bad of ['project_ref', 'a=b c', 'a=$(id)', 'a="']) expect(() => connect(server('supabase'), 'codex', false, [bad])).toThrow()
    expect(() => connect(server('mongodb'), 'codex', false, ['a=b'])).toThrow()
  })

  test('the forms each agent takes', () => {
    expect(JSON.parse(`{${connect(server('github'), 'claude-code').command!.split('\n')[1]}}`).github).toEqual({ type: 'http', url: 'https://api.githubcopilot.com/mcp/readonly', headers: { Authorization: 'Bearer ${GITHUB_PAT_TOKEN}' } })
    expect(connect(server('linear'), 'claude-code').command).toBe('claude mcp add --transport http linear "https://mcp.linear.app/mcp/readonly"\nclaude mcp login linear')
    expect(connect(server('neon'), 'codex').command).toBe('codex mcp add neon --url "https://mcp.neon.tech/mcp?readonly=true"\ncodex mcp login neon')
    expect(connect(server('github'), 'codex').command).toContain('--bearer-token-env-var GITHUB_PAT_TOKEN')
    expect(connect(server('mongodb'), 'opencode').command).toBe('opencode mcp add mongodb -- npx -y mongodb-mcp-server@3.6.0 --readOnly')
    expect(connect(server('linear'), 'hermes').command).toBe('hermes mcp add linear --url "https://mcp.linear.app/mcp/readonly" --auth oauth')
    expect(connect(server('playwright'), 'openclaw').command).toBe('openclaw mcp add playwright --no-probe --command npx --arg=-y --arg=@playwright/mcp@0.0.88')
    expect(connect(server('chrome-devtools'), 'grok').command).toBe('grok mcp add chrome-devtools -- npx -y chrome-devtools-mcp@1.17.0 --no-usage-statistics')
    expect(connect(server('linear'), 'grok').command).toBe('grok mcp add --transport http linear "https://mcp.linear.app/mcp/readonly"\n# then inside Grok Build: /mcps, choose linear and press i')
    const grok = (id: string) => (Bun.TOML.parse(connect(server(id), 'grok').command!) as { mcp_servers: Record<string, unknown> }).mcp_servers[id]
    expect(grok('github')).toEqual({ url: 'https://api.githubcopilot.com/mcp/readonly', headers: { Authorization: 'Bearer ${GITHUB_PAT_TOKEN}' } })
    expect(grok('mongodb')).toEqual({ command: 'npx', args: ['-y', 'mongodb-mcp-server@3.6.0', '--readOnly'], env: { MDB_MCP_CONNECTION_STRING: '${MDB_MCP_CONNECTION_STRING}' } })
    // A variable the server needs is named, never filled in, and only where the agent passes it on.
    expect(connect(server('mongodb'), 'codex').command).toContain('env_vars = ["MDB_MCP_CONNECTION_STRING"]')
    expect(connect(server('mongodb'), 'hermes').command).toBeUndefined()
    expect(JSON.parse(`{${connect(server('linear'), 'antigravity').command!.split('\n')[1]}}`)).toEqual({ linear: { serverUrl: 'https://mcp.linear.app/mcp/readonly' } })
  })
})

test('check names what moved, was withdrawn or is old, and says nothing when all is as it was', async () => {
  const now = Date.parse('2027-01-10')
  const s = { id: 'x', checked: '2027-01-02', registry: 'io.x/mcp', url: 'https://mcp.x.dev/mcp?a=1' }
  const reply = (url: string, status = 'active') => async () => ({ server: { remotes: [{ url }] }, _meta: { 'io.modelcontextprotocol.registry/official': { status } } })
  expect(await stale(s, reply('https://mcp.x.dev/mcp/'), now)).toEqual([])
  expect(await stale(s, reply('https://new.x.dev/mcp'), now)).toEqual(['its address in the registry is now https://new.x.dev/mcp'])
  expect(await stale(s, reply('https://mcp.x.dev/mcp', 'deprecated'), now)).toEqual(['the registry calls it deprecated'])
  expect(await stale(s, async () => undefined, Date.parse('2027-06-01'))).toEqual(['last checked 150 days ago', 'io.x/mcp is no longer in the registry'])
  const local = { id: 'y', checked: '2027-01-02', npm: { name: '@y/mcp', version: '1.0.0' } }
  expect(await stale(local, async () => ({ version: '1.1.0' }), now)).toEqual(['npm has 1.1.0, the list has 1.0.0'])
})

test('the page holds every server and cannot be broken out of', () => {
  const html = page({ ...data, leftOut: [{ name: '</script><b>', why: '$& x' }] })
  for (const s of data.servers) expect(html).toContain(s.docs)
  expect(html).not.toContain('</script><b>')
  expect(html).not.toContain('/*DATA*/null')
  expect(html).toContain('$& x')
})

describe('the line in ystack-setup', () => {
  const io = (kept: Map<string, unknown>, out = '', ran: string[] = []): Io => ({ // a machine with ystack in /home/u/ystack
    run: async (argv, init) => {
      if (argv[0] === 'node') return (ran.push(argv.join(' ')), { exitCode: 0, stdout: out, stderr: '' }) as never
      const repo = init!.cwd!.replace(/-tree$/, '')
      return (repo === '/work/none' ? { exitCode: 128, stdout: '', stderr: '' } : { exitCode: 0, stdout: `${init!.cwd}\n${repo}/.git\n`, stderr: '' }) as never
    },
    exists: async () => true,
    read: async p => (p.endsWith('marketplace.json') ? '{"name": "ystack"}' : undefined),
    list: async () => [],
    realPath: async () => undefined,
    env: async () => '/home/u',
    isWindows: false,
    get: async k => kept.get(k),
    set: async (k, v) => void kept.set(k, v),
    now: async () => 0,
    pause: async () => undefined,
  })

  test('once per project, with the names; silent when nothing fits', async () => {
    const kept = new Map<string, unknown>()
    const ran: string[] = []
    const found = JSON.stringify({ picks: [{ name: 'Sentry' }, { name: 'Neon' }] })
    expect(await mcpLine(io(kept, found, ran), '/work/a')).toContain('This project uses Sentry and Neon,')
    expect(await mcpLine(io(kept, found, ran), '/work/a')).toBeUndefined()
    expect(ran.length).toBe(1)
    // Another worktree of it, a folder that is no repo, and the home folder kept in git: nothing is even looked at.
    for (const dir of ['/work/a-tree', '/work/none', '/home/u']) expect([dir, await mcpLine(io(kept, found, ran), dir)]).toEqual([dir, undefined])
    expect(ran.length).toBe(1)
    expect(await mcpLine(io(kept, '{"picks":[]}', ran), '/work/b')).toBeUndefined()
    expect(kept.get('mcpSeen')).toEqual(['/work/a/.git', '/work/b/.git'])
  })

  test('reads what the script prints', () => {
    const dir = project({ 'package.json': pkg({ '@sentry/node': '1' }) })
    const out = execFileSync(process.execPath, [SCRIPT, 'suggest', dir, '--json'], { encoding: 'utf8', env: { ...process.env, HOME: box, USERPROFILE: box } })
    expect(JSON.parse(out).picks).toEqual([{ id: 'sentry', name: 'Sentry', why: ['@sentry/node in package.json'] }])
    expect(readFileSync(join(root, 'claude/mods/ystack-setup/hooks/register.tsx'), 'utf8')).toContain('opts.mcpLine === true')
  })
})
