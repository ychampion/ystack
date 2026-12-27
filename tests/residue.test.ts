// residue on planted, made-up secrets in a throw-away home folder. Never on real logs.
import { afterAll, beforeEach, expect, test } from 'bun:test'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fingerprint, isMadeUp, main, scanFile, secretsIn } from '../claude/mods/vault/scripts/residue.mjs'

const root = fs.mkdtempSync(join(tmpdir(), 'residue-'))
afterAll(() => fs.rmSync(root, { recursive: true, force: true }))
let home = ''
let n = 0
const DAY = 864e5
// Assembled here, so no key-shaped text is in the repository. Random-looking on purpose: made-up ones are skipped.
const mix = (len: number, seed = 7) => Array.from({ length: len }, (_, i) => 'aZ3kQ9mW1xR7bT5cY2dV8eU4fS6gP0hN'[(i * 11 + seed * (i % 5) + seed) % 32]).join('')
const GH = `ghp${'_'}${mix(36)}`
const AWS = `AK${'IA'}${mix(16, 3).toUpperCase()}`
const PEM = `-----BEGIN ${'RSA PRIVATE KEY'}-----\\n${mix(64, 2)}\\n${mix(64, 5)}\\n-----END ${'RSA PRIVATE KEY'}-----`

const put = (p: string, text: string, days = 3) => {
  const at = join(home, p)
  fs.mkdirSync(join(at, '..'), { recursive: true })
  fs.writeFileSync(at, text)
  fs.utimesSync(at, (Date.now() - days * DAY) / 1000, (Date.now() - days * DAY) / 1000)
  return at
}
const run = (...args: string[]) => {
  const out: string[] = []
  main([...args, '--home', home], {}, (s: string) => out.push(s))
  return out.join('\n')
}
beforeEach(() => {
  home = join(root, String(++n))
  fs.mkdirSync(home)
})

test('lists kind, fingerprint, count and age, and never a value', () => {
  put('.claude/projects/p/a.jsonl', `{"text":"line\\n${GH} and ${GH}"}\n`)
  put('.claude/projects/p/s1/tool-results/x.txt', `key ${AWS}\n`, 12)
  put('.codex/sessions/2026/r.jsonl', JSON.stringify({ t: GH }))
  put('.claude/recall/p/2026-10.0.jsonl', JSON.stringify({ t: '2026-10-05T10:00', x: AWS }), 12)
  put('.gemini/antigravity/brain/b.md', 'x postgres://app:' + mix(14) + '@db.internal.net/x')
  const text = run()
  expect(text).toMatch(new RegExp(`GitHub token +${fingerprint(GH)} +3 +2 +3d +Claude Code, Codex`))
  expect(text).toMatch(/AWS access key ID +[0-9a-f]{8} +2 +2 +12d/)
  expect(text).toContain('is never deleted by itself')
  expect(text).toMatch(/password in a URL .*Gemini/)
  for (const v of [GH, AWS, mix(14), GH.slice(4, 14)]) expect(text).not.toContain(v)
  expect(text).toContain('cleanupPeriodDays')
  expect(text).toContain('Read(//**/.env)')
  expect(run('--summary')).not.toContain(fingerprint(GH))
})

test('examples, placeholders, variables and ordinary code are not secrets', () => {
  for (const t of ['AKIAIOSFODNN7EXAMPLE', `ghp_${'x'.repeat(36)}`, `sk-${'proj'}-${'your-key-here-'.repeat(4)}`, 'postgres://user:password@db.host.com/x', 'postgres://u:${PASS}@db.host.com', 'https://github.com/a/b:c@d', `postgres://a:${mix(12)}@localhost:5432/x`, 'task-management-of-many-things-in-a-long-branch-name-here-and-more', `my${GH}`, `-----BEGIN ${'PRIVATE KEY'}----- goes here -----END `])
    expect([t.slice(0, 20), secretsIn(t).length]).toEqual([t.slice(0, 20), 0])
  expect(isMadeUp(GH)).toBe(false)
})

test('in a URL with the same user name and password, it is the password that is found', () => {
  const same = mix(12)
  const text = `x postgres://${same}:${same}@db.internal.net/x`
  expect(secretsIn(text).map((s: { start: number; length: number }) => [s.start, s.length])).toEqual([[text.lastIndexOf(same), 12]])
})

test('a dry run changes nothing; its plan blanks exactly those bytes and keeps the JSON, size and time', () => {
  const line = JSON.stringify({ a: 'before', key: `export T=${GH}\n`, pem: 'PEM', b: 'né' }).replace('PEM', PEM)
  const at = put('.claude/projects/p/a.jsonl', `${line}\n${line}\n`)
  const before = fs.readFileSync(at)
  const { mtimeMs } = fs.statSync(at)
  const dry = run('--redact')
  expect(dry).toContain('Would blank 4 places in 1 file')
  expect(fs.readFileSync(at).equals(before)).toBe(true)
  const plan = /--redact ([0-9a-f]{10})/.exec(dry)?.[1] ?? ''
  expect(run('--redact', '0123456789')).toContain('nothing was done')
  expect(fs.readFileSync(at).equals(before)).toBe(true)
  expect(run('--redact', plan)).toContain('Blanked 4 places')
  const after = fs.readFileSync(at)
  expect(after.length).toBe(before.length)
  expect(after.toString()).not.toContain(GH)
  expect(after.toString()).not.toContain(mix(64, 2))
  const row = JSON.parse(after.toString().split('\n')[0] as string)
  expect([row.a, row.b]).toEqual(['before', 'né'])
  expect(row.key).toStartWith('export T=[redacted]*')
  expect(Math.abs(fs.statSync(at).mtimeMs - mtimeMs)).toBeLessThan(1000)
  expect(after.toString()).not.toContain(fingerprint(GH))
  expect(run()).toContain('No secrets found')
})

test('the id is another one in every run, so a guess can not be tested against it', () => {
  put('.claude/projects/p/a.jsonl', GH)
  const once = () => /GitHub token +([0-9a-f]{8})/.exec(Bun.spawnSync([process.execPath, join(import.meta.dir, '../ops/residue/residue.mjs'), '--home', home]).stdout.toString())?.[1]
  const [a, b] = [once(), once()]
  expect(a).toBeDefined()
  expect(a).not.toBe(b)
})

test('files of a running session, new files, the shared history and databases are never touched', () => {
  const id = 'aaaaaaaa-1111-2222-3333-444444444444'
  put(`.claude/sessions/${process.pid}.json`, JSON.stringify({ pid: process.pid, sessionId: id }))
  const kept = [
    put(`.claude/projects/p/${id}.jsonl`, GH, 9),
    put(`.claude/projects/p/${id}/subagents/x.jsonl`, GH, 9),
    put('.claude/projects/p/new.jsonl', GH, 0),
    put('.claude/history.jsonl', GH, 9),
    put('.codex/sessions/yesterday.jsonl', GH, 0.5),
    put('.codex/logs_1.sqlite', GH, 9),
  ]
  const old = put('.claude/projects/p/old.jsonl', GH, 9)
  const dry = run('--redact')
  expect(dry).toContain('Would blank 1 place in 1 file')
  run('--redact', /--redact ([0-9a-f]{10})/.exec(dry)?.[1] ?? '')
  for (const f of kept) expect(fs.readFileSync(f, 'utf8')).toBe(GH)
  expect(fs.readFileSync(old, 'utf8')).not.toContain(GH)
})

test('a plan is refused once a file in it has changed', () => {
  const at = put('.claude/projects/p/a.jsonl', GH)
  const plan = /--redact ([0-9a-f]{10})/.exec(run('--redact'))?.[1] ?? ''
  put('.claude/projects/p/a.jsonl', `more ${GH}`)
  expect(run('--redact', plan)).toContain('nothing was done')
  expect(fs.readFileSync(at, 'utf8')).toContain(GH)
})

test('--only blanks one secret and leaves the rest', () => {
  const at = put('.claude/projects/p/a.jsonl', `${GH} ${AWS}`)
  const plan = /--redact ([0-9a-f]{10})/.exec(run('--redact', '--only', 'aws-access-key-id'))?.[1] ?? ''
  run('--redact', plan, '--only', 'aws-access-key-id')
  const text = fs.readFileSync(at, 'utf8')
  expect(text).toContain(GH)
  expect(text).not.toContain(AWS)
})

test('a secret across the edge of two pieces of a big file is found once', () => {
  const edge = 8 * 1024 * 1024
  for (const at of [edge - 16 * 1024 - 10, edge - 10, edge - 16 * 1024]) {
    const f = put(`big-${at}.txt`, `${' '.repeat(at)}${GH}${' '.repeat(3000)}`)
    expect(scanFile(f).map((s: { start: number }) => s.start)).toEqual([at])
  }
})

test.skipIf(process.platform === 'win32')('links are not followed', () => {
  const outside = put('elsewhere/x.txt', GH)
  fs.mkdirSync(join(home, '.claude/projects'), { recursive: true })
  fs.symlinkSync(outside, join(home, '.claude/projects/l.txt'))
  fs.symlinkSync(join(home, 'elsewhere'), join(home, '.claude/projects/dir'))
  expect(run()).toContain('No secrets found')
})
