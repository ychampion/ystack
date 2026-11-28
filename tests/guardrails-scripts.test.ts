// Tests for the guardrails and pr-proof skills' scripts: review metrics, the doc-claims check and the proof
// section. No network and no gh: the pure functions get fixture data.
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compute, parseLedger, table, type PR } from '../skills/guardrails/scripts/review-metrics.ts'
import { scan } from '../skills/guardrails/recipes/ci/check-doc-claims.ts'
import { section, validate, secretsIn, type Manifest } from '../skills/pr-proof/scripts/proof-section.ts'

const pr = (n: number, title: string, mergedAt: string, files: string[], extra: Partial<PR> = {}): PR =>
  ({ number: n, title, body: '', mergedAt, headRefName: `branch-${n}`, files, labels: [], mergeSha: `${n}`.padStart(40, 'a'), ...extra })

describe('review-metrics', () => {
  const prs: PR[] = [
    pr(1, 'Add login page', '2026-10-02T10:00:00Z', ['src/login.ts', 'CHANGELOG.md']),
    pr(2, 'Add billing export', '2026-10-03T10:00:00Z', ['src/billing.ts']),
    pr(3, 'Fix login redirect loop', '2026-10-04T09:00:00Z', ['src/login.ts']),           // fix-forward of #1 (2 days)
    pr(4, 'Revert "Add billing export"', '2026-10-05T10:00:00Z', ['src/billing.ts'], { body: 'Reverts acme/app#2' }),
    pr(5, 'Tidy docs', '2026-10-06T10:00:00Z', ['CHANGELOG.md']),                           // only ignored files
    pr(6, 'Add search', '2026-10-07T10:00:00Z', ['src/search.ts']),
    pr(7, 'hotfix search crash', '2026-10-20T10:00:00Z', ['src/search.ts']),               // too late for #6
    pr(8, 'Add export', '2026-10-21T10:00:00Z', ['src/export.ts'], { mergeSha: 'b'.repeat(40) }),
    pr(9, 'Update deps', '2026-10-22T10:00:00Z', ['bun.lock']),
  ]
  const commits = [
    { sha: 'c'.repeat(40), message: 'Revert "Add export"\n\nThis reverts commit ' + 'b'.repeat(40) + '.', date: '2026-10-23T10:00:00Z' },
    { sha: 'd'.repeat(40), message: 'Revert "Add billing export" (#4)\n\nThis reverts commit ' + '2'.padStart(40, 'a') + '.', date: '2026-10-05T10:00:00Z' },
  ]
  const ledger = `# Bug-class ledger

## Review log

| PR | Date | Tier | MUST | SHOULD | Classes |
| --- | --- | --- | --- | --- | --- |
| #1 | 2026-10-02 | trust-boundary | 2 | 1 | BC-01, BC-04 |
| [#2](https://example.com/2) | 2026-10-03 | trust-boundary | 0 | 3 | - |
| #6 | 2026-10-07 | combined | 1 | 0 | BC-07 |

## Something else
| #99 | x | y | 9 | 9 | z |
`
  const m = compute({ repo: 'acme/app', prs, commits, reviews: parseLedger(ledger), since: new Date('2026-10-01T00:00:00Z'), until: new Date('2026-11-01T00:00:00Z'), fixDays: 3 })

  test('counts merged PRs without the reverts', () => {
    expect(m.merged).toBe(9)
    expect(m.mergedExcludingReverts).toBe(8)
  })
  test('finds a revert PR and a direct revert commit, and does not count the squash commit of the revert PR twice', () => {
    expect(m.reverts.items.map(r => r.target).sort()).toEqual(['#2', '#8'])
    expect(m.reverts.count).toBe(2)
    expect(m.reverts.ratePct).toBe(25)
  })
  test('a fix PR within the window on the same file is a fix-forward; a late one or ignored files are not', () => {
    expect(m.fixForwards.items).toEqual([{ pr: 1, fix: 3, days: 2, files: ['src/login.ts'], basis: 'same files' }])
    expect(m.fixForwards.items.map(f => [f.pr, f.fix])).toEqual([[1, 3]])
    expect(m.fixForwards.ratePct).toBe(12.5)
  })
  test('reads the ledger review log only, with links and dashes', () => {
    const r = parseLedger(ledger)
    expect(r.map(x => x.pr)).toEqual([1, 2, 6])
    expect(r[0].classes).toEqual(['BC-01', 'BC-04'])
    expect(r[1].classes).toEqual([])
    expect(m.reviews?.count).toBe(3)
    expect(m.reviews?.mustPerReview).toBe(1)
    expect(m.reviews?.byTier['trust-boundary']).toEqual({ prs: 2, reviews: 2, must: 2, should: 4, reverted: 1, fixedForward: 1 })
    expect(m.reviews?.byTier['not logged'].prs).toBe(5)
    expect(m.reviews?.byTier['not logged'].reverted).toBe(1)
  })
  test('a fix that names its PR wins over a more recent PR on the same files; hub files and late fixes do not count', () => {
    const hubbed: PR[] = [
      pr(10, 'Add A', '2026-10-01T10:00:00Z', ['src/a.ts', 'src/registry.ts']),
      pr(11, 'Add B', '2026-10-01T12:00:00Z', ['src/b.ts', 'src/registry.ts']),
      pr(12, 'Add C', '2026-10-01T13:00:00Z', ['src/c.ts', 'src/registry.ts']),
      pr(13, 'Add D', '2026-10-01T14:00:00Z', ['src/d.ts', 'src/registry.ts']),
      pr(14, 'fix: crash in A (follow-up to #10)', '2026-10-02T10:00:00Z', ['src/a.ts', 'src/registry.ts']),
      pr(15, 'fix registry ordering', '2026-10-02T11:00:00Z', ['src/registry.ts']),
      pr(16, 'Add E', '2026-10-03T10:00:00Z', ['src/e.ts']),
      pr(17, 'Add F', '2026-10-03T11:00:00Z', ['src/f.ts']),
      pr(18, 'fix E', '2026-10-09T10:00:00Z', ['src/e.ts']),
    ]
    const h = compute({ repo: 'acme/app', prs: hubbed, commits: [], reviews: null, since: new Date('2026-10-01T00:00:00Z'), until: new Date('2026-11-01T00:00:00Z'), fixDays: 3 })
    expect(h.fixForwards.items.map(f => [f.pr, f.fix, f.basis])).toEqual([[10, 14, 'named']])
  })
  test('no ledger: reviews is null, and the table still prints', () => {
    const n = compute({ repo: 'acme/app', prs, commits: [], reviews: null, since: new Date('2026-10-01T00:00:00Z'), until: new Date('2026-11-01T00:00:00Z'), fixDays: 3 })
    expect(n.reviews).toBeNull()
    expect(table(n)).toContain('| Reverted | 1 (12.5%) |')
  })
  test('a ledger without a review log gives no reviews', () => {
    expect(parseLedger('# Ledger\n\n## Classes\n| a | b |\n| - | - |\n| 1 | 2 |')).toEqual([])
  })
})

describe('check-doc-claims', () => {
  const root = join(import.meta.dir, 'guardrails', 'doc-claims')
  const read = (f: string) => Bun.file(join(root, f)).text()
  test('a doc whose claims all point at a test, a measurement or a waiver passes', async () => {
    expect(scan('good.md', await read('good.md'), root)).toEqual([])
  })
  test('untested claims and stale or empty markers are reported with their line', async () => {
    const f = scan('bad.md', await read('bad.md'), root)
    expect(f.filter(x => x.kind === 'untested-claim').map(x => x.line)).toEqual([3, 5, 7])
    expect(f.filter(x => x.kind === 'stale-marker').map(x => x.line)).toEqual([9, 11, 13])
  })
})

describe('proof-section', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proof-'))
  const head = 'abcdef1234567890abcdef1234567890abcdef12'
  writeFileSync(join(dir, 'after.png'), 'png')
  writeFileSync(join(dir, 'trace.zip'), 'zip')
  writeFileSync(join(dir, 'timings.json'), JSON.stringify({ metrics: { load: { unit: 'ms', before: [200, 210, 190, 205, 300], after: [100, 110, 95, 105, 150] } } }))
  writeFileSync(join(dir, 'api.log'), 'GET /v1/me 200\nAuthorization: Bearer abcdefghijklmnopqrstuvwxyz123456\n')
  const good: Manifest = {
    sha: head, ran: '2026-11-28T10:00:00Z', environment: 'Chromium, local build',
    commands: ['bun run dev', 'bunx playwright test e2e/checkout.spec.ts'],
    claims: [{ claim: 'Checkout shows the saved card', result: 'pass', evidence: ['after.png', 'trace.zip'] }],
    timings: 'timings.json', notShown: ['mobile layout'], unscannedChecked: true,
  }
  test('good proof on the head validates and renders claims, images, timings and the reproduce block', () => {
    expect(validate(good, { dir, head, dirty: false })).toEqual([])
    const md = section(good, { dir, baseUrl: 'https://example.com/proof/pr-1' })
    expect(md).toContain('Ran on `abcdef123456` (the PR head)')
    expect(md).toContain('| Checkout shows the saved card | pass | [after.png](https://example.com/proof/pr-1/after.png) · [trace.zip](https://example.com/proof/pr-1/trace.zip) |')
    expect(md).toContain('![after.png](https://example.com/proof/pr-1/after.png)')
    expect(md).toContain('| load | 205 / 300 ms (n=5) | 105 / 150 ms (n=5) | -48.8% |')
    expect(md).toContain('bunx playwright test e2e/checkout.spec.ts')
    expect(md).toContain('**Not shown:** mobile layout')
  })
  test('proof from another commit, a dirty tree, a failed or bare claim, a missing file or a path outside is refused', () => {
    const errs = validate({ ...good, sha: '1111111', claims: [
      { claim: 'Fails', result: 'fail', evidence: ['after.png'] },
      { claim: 'Bare', result: 'pass', evidence: [] },
      { claim: 'Missing', result: 'pass', evidence: ['nope.png', '../outside.png'] },
    ] }, { dir, head, dirty: true })
    expect(errs.join('\n')).toContain('the PR head is abcdef123456')
    expect(errs.join('\n')).toContain('uncommitted changes')
    expect(errs.join('\n')).toContain('"Fails" result is "fail"')
    expect(errs.join('\n')).toContain('"Bare" has no evidence')
    expect(errs.join('\n')).toContain('nope.png not found')
    expect(errs.join('\n')).toContain('must be inside the proof folder')
  })
  test('a token in a text evidence file is refused without printing it', () => {
    const errs = validate({ ...good, claims: [{ claim: 'API', result: 'pass', evidence: ['api.log'] }] }, { dir, head, dirty: false })
    expect(errs).toEqual(['api.log contains what looks like a bearer token: redact it before attaching'])
    expect(errs.join('')).not.toContain('abcdefghijklmnop')
  })
  test('a token in the manifest itself is refused (it is published in the PR body)', () => {
    const errs = validate({ ...good, commands: ['curl -H "Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123" http://localhost'] }, { dir, head, dirty: false })
    expect(errs.join('\n')).toContain('the manifest itself')
    expect(errs.join('')).not.toContain('abcdefghijklmnop')
  })
  test('archive evidence needs an explicit check', () => {
    const exists = () => true
    const m = { ...good, claims: [{ claim: 'flow', result: 'pass', evidence: ['trace.zip'] }], unscannedChecked: false }
    expect(validate(m, { dir, head, dirty: false, exists }).join('\n')).toContain("trace.zip can't be scanned")
    expect(validate({ ...m, unscannedChecked: true }, { dir, head, dirty: false, exists })).toEqual([])
  })
  test('unknown evidence types fail closed; pictures, videos and text do not need the check', () => {
    const exists = () => true
    const m = { ...good, unscannedChecked: false, claims: [{ claim: 'flow', result: 'pass', evidence: ['run.tar.xz', 'dump.bin', 'shot.png', 'clip.webm'] }] }
    const errs = validate(m, { dir, head, dirty: false, exists, read: () => '' }).join('\n')
    expect(errs).toContain('run.tar.xz, dump.bin')
    expect(errs).not.toContain('shot.png')
    expect(errs).not.toContain('clip.webm')
  })
  test('secret patterns', () => {
    expect(secretsIn('"password": "hunter22"')).toEqual(['password field'])
    expect(secretsIn('all fine here')).toEqual([])
  })
  test('cleanup', () => rmSync(dir, { recursive: true, force: true }))
})
