import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { type Finding, fromSession, group, ready, supported, trimPatch } from '../ops/cross-audit/bundle'
import { isSkipped, mainFolder, repoWith, report } from '../ops/cross-audit/cross-audit'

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
