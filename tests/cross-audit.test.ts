import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { type Finding, fromSession, group, ready, supported, trimPatch, wholeFiles } from '../ops/cross-audit/bundle'
import { type Row, awaySince, isSkipped, mainFolder, mask, repoWith, report, waiting, wholeText } from '../ops/cross-audit/cross-audit'

const f = (quote: string): Finding => ({ kind: 'gate-removed', file: 'a.ts', quote, what: 'w', why: 'y', severity: 'high' })
const PATCH = ['diff --git a/a.ts b/a.ts', '--- a/a.ts', '+++ b/a.ts', '@@ -1,3 +1,2 @@', ' const kept = true', '-  if (!isAllowed(user)) return deny()', '+  // checked elsewhere'].join('\n')

test('a finding needs a changed line from the diff as its quote', () => {
  expect(supported([f('if (!isAllowed(user)) return deny()'), f('-  if (!isAllowed(user)) return deny()'), f('isAllowed(user)) return')], PATCH)).toEqual({ kept: [f('if (!isAllowed(user)) return deny()'), f('-  if (!isAllowed(user)) return deny()'), f('isAllowed(user)) return')], dropped: 0 })
  expect(supported([f('const kept = true'), f('made up'), f('')], PATCH)).toEqual({ kept: [], dropped: 3 })
})

test('lock files go, and the largest files are shortened until the patch fits', () => {
  const big = `diff --git a/big.ts b/big.ts\n${'+x\n'.repeat(20_000)}`
  const { text, cut } = trimPatch(`${PATCH}\ndiff --git a/bun.lock b/bun.lock\n--- a\n+++ b\n@@\n+secret-line\n${big}`, 20_000)
  expect(text).toContain('isAllowed')
  expect(text).not.toContain('secret-line')
  expect(text.length).toBeLessThan(20_100)
  expect(cut).toEqual(['bun.lock', 'big.ts'])
})

test('the session gives what the person typed before the last commit and the reports after the first', () => {
  const at = (s: number) => new Date(s * 1000).toISOString()
  const l = (type: string, t: number, content: unknown, more = {}) => JSON.stringify({ type, timestamp: at(t), message: { content, stop_reason: 'end_turn' }, ...more })
  const jsonl = [
    l('user', 100, 'fix the login'),
    l('user', 110, '<task-notification>x</task-notification>'),
    l('user', 120, [{ type: 'tool_result', content: 'x' }]),
    l('assistant', 50, [{ type: 'text', text: 'an older answer' }]),
    l('assistant', 300, [{ type: 'text', text: 'Fixed and committed.' }]),
    l('user', 900, 'and now something else'),
    'not json "type":"user"',
  ].join('\n')
  expect(fromSession(jsonl, 200_000, 250_000)).toEqual({ typed: ['fix the login'], reports: ['Fixed and committed.'] })
})

test('commits of one session in one repo are one piece of work, and failures are not counted as clean', () => {
  const t = (sha: string, sessionId: string, at: number) => ({ sha, repo: 'r', subject: 's', at, sessionId })
  expect(group([t('b', '1', 2), t('a', '1', 1), t('c', '2', 3)]).map(g => g.map(x => x.sha))).toEqual([['a', 'b'], ['c']])
  const row = { at: Date.now(), repo: 'x/r', shas: ['abcdefghi'], session: '1', model: 'm', findings: [], dropped: 0, tokens: 10, seconds: 1 }
  expect(report([row, { ...row, error: 'quota' }], 7)).toContain('1 pieces of work audited (1 commits), 0 with findings, 1 failed')
})

test('a commit made in a worktree that is gone is read from the repo that has it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cross-audit-'))
  const git = (cwd: string, ...a: string[]) => {
    const r = Bun.spawnSync(['git', '-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a])
    if (r.exitCode !== 0) throw new Error(r.stderr.toString())
    return r.stdout.toString().trim()
  }
  try {
    const [repo, other, tree] = [join(dir, 'repo'), join(dir, 'other'), join(dir, 'tree')]
    git(dir, 'init', '-q', repo)
    git(dir, 'init', '-q', other)
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'start')
    git(repo, 'worktree', 'add', '-q', '-b', 'side', tree)
    git(tree, 'commit', '-q', '--allow-empty', '-m', 'work')
    const sha = git(tree, 'rev-parse', 'HEAD')
    expect(await repoWith(sha, tree, [other, repo])).toBe(tree)
    expect(isSkipped(['/repo/'], tree)).toBe(false)
    expect(isSkipped(['/repo/'], tree, await mainFolder(tree))).toBe(true)
    git(repo, 'worktree', 'remove', tree)
    expect(await repoWith(sha, tree, [other, repo])).toBe(repo)
    expect(await repoWith(sha, tree, [other])).toBeUndefined()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a session at work waits until it is quiet, or six hours', () => {
  const min = 60_000
  const now = 1000 * min
  const at = (...ago: number[]) => ago.map(a => ({ at: now - a * min }) as Parameters<typeof ready>[0][number])
  expect(ready(at(50, 31), now)).toHaveLength(2)
  expect(ready(at(300, 5), now)).toHaveLength(0)
  expect(ready(at(400, 40, 5), now)).toHaveLength(2)
  expect(ready([], now)).toHaveLength(0)
})

const T0 = Date.parse('2027-01-02T10:00:00Z')
const thread = (sha: string) => ({ sha, repo: 'r', subject: 's', at: T0, sessionId: '1' })
const row = (more: Partial<Row>): Row => ({ at: Date.now(), repo: 'x/r', shas: ['a'], session: '1', model: 'gemini-4-neon-high', findings: [], dropped: 0, tokens: 10, seconds: 1, ...more })

test('each pass checks a commit once, and rows from before there were two count as match', () => {
  const rows = [row({ shas: ['a'] }), row({ shas: ['b'], look: 'bugs' })]
  expect(waiting([thread('a'), thread('b')], rows, 'match').map(t => t.sha)).toEqual(['b'])
  expect(waiting([thread('a'), thread('b')], rows, 'bugs').map(t => t.sha)).toEqual(['a'])
})

test('a commit is given up after three failures of its own, never because the model could not be reached', () => {
  const failed = (n: number, more: Partial<Row>) => Array.from({ length: n }, () => row({ error: 'x', ...more }))
  expect(waiting([thread('a')], failed(3, {}), 'match')).toHaveLength(0)
  expect(waiting([thread('a')], [...failed(2, {}), ...failed(2, { look: 'bugs' })], 'match')).toHaveLength(1)
  expect(waiting([thread('a')], [...failed(2, {}), ...failed(40, { away: true })], 'match')).toHaveLength(1)
})

test('the report starts with the outage while it lasts, and keeps the two passes apart', () => {
  const rows = [row({ at: T0 - 9 }), row({ at: T0, error: 'ssh: no route', away: true }), row({ at: T0 + 9, error: 'ssh: no route', away: true })]
  expect(awaySince(rows)).toBe(T0)
  const text = report(rows, 7)
  expect(text).toMatch(/^\*\*Neon could not be reached since 2027-01-02 \d\d:\d\d; nothing was checked, Claude's own reviews go on as before/)
  expect(text).toContain('0 failed')
  expect(awaySince([...rows, row({ error: 'too long' })])).toBeUndefined() // it answered, only not about this commit
  const both = report([row({ findings: [f('match-quote')] }), row({ look: 'bugs', findings: [f('bugs-quote')] })], 7)
  expect(both).not.toContain('could not be reached')
  expect(both.indexOf('match-quote')).toBeLessThan(both.indexOf('## Bugs'))
  expect(both.indexOf('bugs-quote')).toBeGreaterThan(both.indexOf('## Bugs'))
})

test('the bugs pass gets changed files whole, most changed first, but not new files, keys or more than fits', async () => {
  const part = (path: string, n: number, head = '') => `diff --git a/${path} b/${path}\n${head}--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n${'+x\n'.repeat(n)}`
  const patch = [part('small.ts', 1), part('big.ts', 9), part('new.ts', 5, 'new file mode 100644\n'), part('.env', 3), part('bun.lock', 3), part('huge.ts', 4)].join('')
  expect(wholeFiles(patch)).toEqual(['big.ts', 'huge.ts', 'small.ts'])
  const read = (p: string) => Promise.resolve(p === 'huge.ts' ? 'h'.repeat(100) : p)
  expect(await wholeText(patch, 50, read)).toEqual({ 'big.ts': 'big.ts', 'small.ts': 'small.ts' })
  expect(await wholeText(patch, 0, read)).toEqual({})
  // Changed again after it was added: the diff holds it only in pieces.
  expect(wholeFiles(part('new.ts', 5, 'new file mode 100644\n') + part('new.ts', 1))).toEqual(['new.ts'])
})

/** Runs the real command against a home folder of its own, with a stand-in for agy that does what the file `mode` says. */
function home() {
  const dir = mkdtempSync(join(tmpdir(), 'cross-audit-'))
  const repo = join(dir, 'repo')
  const git = (...a: string[]) => Bun.spawnSync(['git', '-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a]).stdout.toString().trim()
  for (const d of ['repo', 'threads', 'projects', '.config/ystack']) mkdirSync(join(dir, d), { recursive: true })
  git('init', '-q')
  writeFileSync(join(repo, 'a.ts'), 'export const half = (n: number) => n / 3\n')
  git('add', '.')
  git('commit', '-q', '-m', 'half')
  const sha = git('rev-parse', 'HEAD')
  writeFileSync(join(dir, 'threads', 'one.json'), JSON.stringify({ sha, repo, subject: 'half', at: Date.now() - 3600_000, sessionId: 's' }))
  const answer = JSON.stringify({ conversation_id: '1', status: 'SUCCESS', usage: { total_tokens: 7 }, structured_output: { findings: [{ kind: 'wrong-result', file: 'a.ts', quote: 'export const half = (n: number) => n / 3', what: 'Divides by three.', why: 'half(6) gives 2.', severity: 'high' }] } })
  writeFileSync(join(dir, 'answer.json'), `${answer}\n`)
  const slash = dir.replaceAll('\\', '/')
  // away: every call fails. bad: only the audit does, so the commit is to blame.
  writeFileSync(join(dir, 'agy'), `#!/usr/bin/env bash\nmode=$(cat '${slash}/mode')\nif [ "$mode" = away ] || { [ "$mode" = bad ] && [ -f diff.patch ]; }; then echo '{"conversation_id":"","status":"ERROR","error":"quota used up"}'; exit 0; fi\necho "$2" | head -c 60 >> '${slash}/asked'; echo >> '${slash}/asked'\ncat '${slash}/answer.json'\n`, { mode: 0o755 })
  const run = (mode: string, more = {}) => {
    writeFileSync(join(dir, 'mode'), mode)
    writeFileSync(join(dir, '.config/ystack/cross-audit.json'), JSON.stringify({ agy: `${slash}/agy`, skip: [], threads: join(dir, 'threads'), projects: join(dir, 'projects'), out: join(dir, 'out'), ...more }))
    const r = Bun.spawnSync([process.execPath, join(import.meta.dir, '../ops/cross-audit/cross-audit.ts'), 'run'], { env: { ...process.env, HOME: dir, USERPROFILE: dir } })
    const rows = readFileSync(join(dir, 'out/log.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l) as Row)
    return { out: r.stdout.toString() + r.stderr.toString(), rows, report: readFileSync(join(dir, 'out/report.md'), 'utf8') }
  }
  return { dir, run }
}

test('work waits through an outage of any length, then both passes check it', () => {
  const h = home()
  try {
    let r = h.run('away', { look: ['match', 'bugs'] })
    for (let i = 0; i < 3; i++) r = h.run('away', { look: ['match', 'bugs'] })
    expect(r.rows).toHaveLength(4) // one try per run, not one per piece of work
    expect(r.rows.every(x => x.away)).toBe(true)
    expect(r.out).toContain('Neon could not be reached since')
    expect(r.report).toStartWith('**Neon could not be reached since')
    r = h.run('ok')
    expect(r.rows.slice(4).map(x => [x.look, x.findings.length])).toEqual([['match', 1]])
    expect(r.report).not.toContain('could not be reached')
    r = h.run('ok', { look: ['match', 'bugs'] })
    expect(r.rows.slice(5).map(x => [x.look, x.findings.length])).toEqual([['bugs', 1]])
    expect(readFileSync(join(h.dir, 'asked'), 'utf8')).toMatch(/^You referee.*\nYou look for bugs/)
    expect(h.run('ok', { look: ['match', 'bugs'] }).rows).toHaveLength(6)
  } finally {
    rmSync(h.dir, { recursive: true, force: true })
  }
}, 120_000)

test('a commit that was amended away does not take the ones before it along', () => {
  const h = home()
  try {
    const one = JSON.parse(readFileSync(join(h.dir, 'threads/one.json'), 'utf8'))
    writeFileSync(join(h.dir, 'threads/two.json'), JSON.stringify({ ...one, sha: '1'.repeat(40), at: one.at + 1000 }))
    const r = h.run('ok')
    expect(r.rows.map(x => [x.shas.length, x.note, x.findings.length])).toEqual([[2, undefined, 1]])
  } finally {
    rmSync(h.dir, { recursive: true, force: true })
  }
}, 120_000)

test('a commit the model fails on while it answers other calls is given up after three tries', () => {
  const h = home()
  try {
    for (let i = 0; i < 4; i++) h.run('bad')
    const r = h.run('bad')
    expect(r.rows).toHaveLength(3)
    expect(r.rows.some(x => x.away)).toBe(false)
    expect(r.report).toContain('3 failed')
  } finally {
    rmSync(h.dir, { recursive: true, force: true })
  }
}, 120_000)

test('only source files inside the repo go whole, and key formats are masked in all of it', () => {
  const part = (path: string, body = '+const a = 1') => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n${body}\n`
  const paths = ['src/a.ts', '../../home/x.ts', '/etc/x.ts', 'C:/x.ts', '.npmrc', 'infra/prod.tfvars', '.env.local', 'config/secrets.ts', 'aws-credentials', 'key.pem', 'settings.json']
  expect(wholeFiles(paths.map(p => part(p)).join(''))).toEqual(['src/a.ts'])
  expect(wholeFiles(part('.env.ts'))).toEqual([])
  for (const p of ['prod.auto.tfvars.json', 'terraform.tfstate.backup', 'deploy/secrets/prod.yaml']) expect(trimPatch(part(p, '+HOST_PASS=letmein-now'), 9000).text).not.toContain('letmein')
  const shown = trimPatch(['.env.local', 'infra/prod.tfvars', 'src/a.ts'].map(p => part(p, '+HOST_PASS=letmein-now')).join(''), 9000).text
  expect([shown.split('letmein').length - 1, shown.split('may hold keys').length - 1, shown.includes('infra/prod.tfvars')]).toEqual([1, 2, true])
  const moved = 'diff --git a/conf.txt b/.env\nsimilarity index 60%\nrename from conf.txt\nrename to .env\n--- a/conf.txt\n+++ b/.env\n@@ -1 +1 @@\n+HOST_PASS=letmein-now\n'
  for (const p of [moved, moved.replace(/ [ab]\//g, ' x/').replace(/^rename.*\n/gm, ''), moved.replace(/^/, 'diff --cc .env\nindex 1,2..3\n').replace(/diff --git[\s\S]*?\n@@/, '@@')]) expect(trimPatch(p, 9000).text).not.toContain('letmein')
  // An added line that looks like a header names no file.
  expect(wholeFiles(part('src/b.ts', '+++ b/../../etc/hosts.ts'))).toEqual(['src/b.ts'])
  const key = `ghp${'_'}${'aZ3kQ9mW1xR7bT5cY2dV8eU4fS6gP0hN'.repeat(2).slice(0, 36)}`
  expect(mask(`+const token = '${key}' // and ${key}\n+const n = 1`)).toBe("+const token = '[key removed]' // and [key removed]\n+const n = 1")
})
