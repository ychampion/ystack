import { type TestBody, expect, test } from 'claude-code/testing'

import { envText, portBase, slug } from '../hooks/env.ts'
import { type SessionRecord, repoHash } from '../hooks/lanes.ts'
import { MAKES_MIGRATION, changedFiles, isMigration } from '../hooks/migrations.ts'
import { type Facts, parseStatus, parseTrees, reasons } from '../hooks/yard.ts'

const NOW = 1_700_000_000_000
const REPO = repoHash('c:/work/app/.git')
const DIR = `/home/t/.claude/lanes/${REPO}`

test('migration files, and files beside them that are not', () => {
  for (const f of ['db/migrate/20260101_add.rb', 'supabase/migrations/001_a.sql', 'app/users/migrations/0002_x.py', 'alembic/versions/ab12_x.py', 'prisma/migrations/2026_a/migration.sql', 'drizzle/0001_x.sql']) expect([f, isMigration(f)]).toEqual([f, true])
  for (const f of ['src/migrate.ts', 'app/users/migrations/__init__.py', 'docs/migrations/v2.sql', 'tests/migrations/a.py', 'src/migrations/README.md', 'prisma/schema.prisma', 'alembic/env.py']) expect([f, isMigration(f)]).toEqual([f, false])
  for (const c of ['python manage.py makemigrations', 'alembic -c a.ini revision -m x', 'npx prisma migrate dev --name x', 'bunx drizzle-kit generate']) expect([c, MAKES_MIGRATION.test(c)]).toEqual([c, true])
  for (const c of ['npx prisma migrate deploy', 'alembic upgrade head', 'git log -- db/migrate']) expect([c, MAKES_MIGRATION.test(c)]).toEqual([c, false])
  expect(changedFiles('?? db/a.sql\0R  new.sql\0old.sql\0 D gone.sql\0')).toEqual(['db/a.sql', 'new.sql'])
})

const other = (files: string[], over: Partial<SessionRecord> = {}): SessionRecord => ({
  sessionId: 'c',
  label: 'app: invoices',
  repoId: REPO,
  worktree: 'c:/work/app-feature',
  branch: 'feature',
  lastActive: NOW - 60_000,
  files: Object.fromEntries(files.map(f => [f, { since: NOW - 60_000, at: NOW - 60_000 }])),
  ...over,
})
const key = (p: string) => p.replace(/\\/g, '/').replace(/^[a-z]:/i, '')
function host(on: Parameters<TestBody>[1], files: Map<string, string>) {
  on('env.get', () => ({ value: '/home/t' }))
  on('session.id', () => ({ value: 'me' }))
  on('session.root', () => ({ value: 'c:/work/app' }))
  on('clock.now', () => ({ value: NOW }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'c:/work/app/.git\nc:/work/app\nmain\n', stderr: '' } as never }))
  on('fs.list', (_, e) => {
    const dir = key((e as unknown as { path: string }).path)
    return { value: [...files.keys()].filter(k => k.startsWith(`${dir}/`)).map(k => ({ name: k.slice(dir.length + 1), kind: 'file' as const })) as never }
  })
  on('fs.read', (_, e) => {
    const text = files.get(key((e as unknown as { path: string }).path))
    if (text === undefined) throw new Error('ENOENT')
    return { value: text as never }
  })
  on('fs.write', (_, e) => {
    const { path, text } = e as unknown as { path: string; text: string }
    files.set(key(path), text)
    return { value: undefined }
  })
  on('tool.call', () => ({ result: {} }))
}
const edit = (f: string) => ({ tool: 'Write', file_path: `c:/work/app/${f}`, content: 'x' }) as const
const ON = { options: { migrations: true } }

test('two worktrees with different new migrations: each side is told once', ON, async ($, on) => {
  const files = new Map([[`${DIR}/c.json`, JSON.stringify(other(['db/migrate/2_invoices.rb']))]])
  host(on, files)
  const r = await $.tool.call(edit('db/migrate/2_users.rb'))
  expect((r.context ?? []).join()).toContain('db/migrate/2_users.rb here, db/migrate/2_invoices.rb there')
  expect(files.get(`${DIR}/notice-c-me.json`)).toContain('db/migrate/2_invoices.rb here')
  expect((await $.tool.call(edit('db/migrate/3_more.rb'))).context ?? []).toEqual([])
})

test('a migration the other side does not have, or in the same worktree, is no clash', ON, async ($, on) => {
  host(on, new Map([[`${DIR}/c.json`, JSON.stringify(other(['src/a.ts']))], [`${DIR}/d.json`, JSON.stringify(other(['db/migrate/9.rb'], { sessionId: 'd', worktree: 'c:/work/app', branch: 'main' }))]]))
  expect((await $.tool.call(edit('db/migrate/2_users.rb'))).context ?? []).toEqual([])
})

test('making a migration does not get a shared stash past the check that protects the other session', ON, async ($, on) => {
  host(on, new Map([[`${DIR}/c.json`, JSON.stringify(other([]))]]))
  const r = await $.tool.call({ tool: 'Bash', command: 'git stash && python manage.py makemigrations' })
  expect(r.deny ?? r.text ?? '').toContain('one stash for every worktree')
})

test('off: nothing is said', async ($, on) => {
  host(on, new Map([[`${DIR}/c.json`, JSON.stringify(other(['db/migrate/2_invoices.rb']))]]))
  expect((await $.tool.call(edit('db/migrate/2_users.rb'))).context ?? []).toEqual([])
})

test('ports: the same for a branch every time, ten to itself, moved on when taken, never one browsers refuse', () => {
  const p = portBase('feature/login', [])
  expect(portBase('feature/login', [])).toBe(p)
  expect(portBase('feature/login', [p]) - p).toBe(p === 28_990 ? 11_000 - p : 10)
  for (const b of ['main', 'a', 'x/y', 'ünï']) expect(portBase(b, []) >= 11_000 && portBase(b, []) + 9 < 29_000).toBe(true)
  const text = envText('My App', 'Feature/Add "x"; rm -rf', 11_000)
  expect(text).toContain('COMPOSE_PROJECT_NAME=my-app-feature-add-x-rm-rf\n')
  expect(text).toContain('DB_SCHEMA=lane_feature_add_x_rm_rf\n')
  expect(slug('///', 10)).toBe('lane')
  const long = (end: string) => /LANE=(.*)/.exec(envText('a', `feature/${'very-long-'.repeat(8)}${end}`, 1))?.[1] ?? ''
  expect(long('a') === long('b')).toBe(false)
  expect(long('a').length <= 40).toBe(true)
})

const OK: Facts = { isMain: false, isHere: false, isLocked: false, isMissing: false, status: { changed: 0, isUntracked: false, kept: [] }, unpushed: 0, hasSubmodules: false, holdsOther: false }
test('a worktree can go only when nothing in it is the only copy', () => {
  expect(reasons(OK)).toEqual([])
  const no: Partial<Facts>[] = [{ isMain: true }, { isHere: true }, { isLocked: true }, { isMissing: true }, { inUse: 'x' }, { unpushed: 2 }, { hasSubmodules: true }, { holdsOther: true }, { status: { changed: 1, isUntracked: true, kept: [] } }, { status: { changed: 0, isUntracked: false, kept: ['.env'] } }]
  for (const f of no) expect(reasons({ ...OK, ...f }).length).toBe(1)
  const { status: _s, unpushed: _u, ...unknown } = OK
  expect(reasons(unknown).length).toBe(2)
})

test('ignored files: what a build makes again can go, anything else is kept', () => {
  const s = parseStatus('!! node_modules/\0!! apps/web/dist/\0!! .env\0!! data.sqlite\0!! a.pyc\0?? new.ts\0 M a.ts\0')
  expect(s).toEqual({ changed: 2, isUntracked: true, kept: ['.env', 'data.sqlite'] })
})

test('the list of worktrees: main first, detached, locked and missing ones', () => {
  const t = parseTrees('worktree /a\nHEAD 1\nbranch refs/heads/main\n\nworktree /b c\nHEAD 2\ndetached\nlocked why\n\nworktree /d\nHEAD 3\nbranch refs/heads/x/y\nprunable gitdir file points to non-existent location\n\n')
  expect(t).toEqual([
    { path: '/a', head: '1', branch: 'main', isLocked: false, isMissing: false },
    { path: '/b c', head: '2', isLocked: true, isMissing: false },
    { path: '/d', head: '3', branch: 'x/y', isLocked: false, isMissing: true },
  ])
})
