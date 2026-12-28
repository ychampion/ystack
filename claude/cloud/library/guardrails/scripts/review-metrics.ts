#!/usr/bin/env bun
// Review metrics for one repo and time window, from GitHub through the gh CLI (read-only, uses your gh login):
// merged PRs, reverts, quick fix-forwards and, when the repo keeps a bug-class ledger, findings per review.
//
//   bun review-metrics.ts --repo owner/name [--days 30 | --since 2026-10-01 [--until 2026-11-01]]
//                         [--fix-days 3] [--ledger docs/bug-classes.md] [--json out.json | --json -]
//
// Revert rate:      PRs reverted (by a revert PR or a direct revert commit) / non-revert PRs merged.
// Fix-forward rate: merged PRs followed within --fix-days by a merged fix PR (fix/hotfix/regression in the
//                   title, branch or a bug label) that touches one of the same files (lockfiles and
//                   changelogs ignored).
// Findings:         the "Review log" table of the ledger (see the guardrails skill's ledger-template.md).

export type PR = {
  number: number
  title: string
  body: string
  mergedAt: string
  headRefName: string
  files: string[]
  labels: string[]
  mergeSha?: string
  url?: string
}
export type Commit = { sha: string; message: string; date: string }
export type Review = { pr: number; date: string; tier: string; must: number; should: number; classes: string[] }

const DAY = 86_400_000
const IGNORED = /(^|\/)(CHANGELOG[^/]*|CHANGES[^/]*|[^/]*\.lock|bun\.lockb|package-lock\.json|go\.sum|pnpm-lock\.yaml|yarn\.lock)$/i
const HUB_MIN_PRS = 5     // a file needs at least this many PRs in the window...
const HUB_SHARE = 0.1     // ...and more than this share of them to count as a hub
const FIX = /(^|[^a-z])(fix|fixes|fixed|hotfix|bugfix|regression)([^a-z]|$)/i

export function isRevert(pr: Pick<PR, 'title'>): boolean {
  return /^revert\b/i.test(pr.title.trim())
}

export function isFix(pr: PR): boolean {
  return !isRevert(pr) && (FIX.test(pr.title) || FIX.test(pr.headRefName) || pr.labels.some(l => /bug|regression|hotfix/i.test(l)))
}

/** The ledger's "Review log" table, one row per review. Unknown or missing columns are tolerated. */
export function parseLedger(md: string): Review[] {
  const lines = md.replace(/\r\n/g, '\n').split('\n')
  const start = lines.findIndex(l => /^#{1,4}\s+review log\b/i.test(l.trim()))
  if (start < 0) return []
  const rows: string[][] = []
  for (const l of lines.slice(start + 1)) {
    const t = l.trim()
    if (/^#{1,4}\s/.test(t)) break
    if (!t.startsWith('|')) continue
    rows.push(t.replace(/^\||\|$/g, '').split('|').map(c => c.trim()))
  }
  if (rows.length < 2) return []
  const head = rows[0].map(h => h.toLowerCase())
  const col = (name: string) => head.findIndex(h => h.startsWith(name))
  const [cPr, cDate, cTier, cMust, cShould, cClasses] = ['pr', 'date', 'tier', 'must', 'should', 'class'].map(col)
  const num = (s: string | undefined) => { const m = /\d+/.exec(s ?? ''); return m ? Number(m[0]) : 0 }
  return rows.slice(1)
    .filter(r => !r.every(c => /^:?-+:?$/.test(c)))
    .map(r => ({
      pr: num(r[cPr]),
      date: r[cDate] ?? '',
      tier: (cTier >= 0 ? r[cTier] : '') || 'unknown',
      must: num(r[cMust]),
      should: num(r[cShould]),
      classes: cClasses >= 0 ? (r[cClasses] ?? '').split(/[,\s]+/).filter(c => c && c !== '-') : [],
    }))
    .filter(r => r.pr > 0)
}

export type Metrics = ReturnType<typeof compute>

export function compute(o: { repo: string; prs: PR[]; commits: Commit[]; reviews?: Review[] | null; since: Date; until: Date; fixDays: number }) {
  const t = (s: string) => new Date(s).getTime()
  const inWindow = (s: string) => t(s) >= o.since.getTime() && t(s) < o.until.getTime()
  const all = [...o.prs].sort((a, b) => t(a.mergedAt) - t(b.mergedAt))
  const merged = all.filter(p => inWindow(p.mergedAt))
  const work = merged.filter(p => !isRevert(p))
  const byNumber = new Map(all.map(p => [p.number, p]))
  const bySha = (sha: string) => all.find(p => p.mergeSha && (p.mergeSha.startsWith(sha) || sha.startsWith(p.mergeSha)))
  const byTitle = (title: string) => all.find(p => !isRevert(p) && p.title.trim() === title.trim())

  // Reverts: what was reverted, deduplicated by target.
  const reverts: { by: string; target: string; targetPr?: number }[] = []
  const seen = new Set<string>()
  const add = (by: string, target: string, targetPr?: number) => {
    const key = targetPr ? `#${targetPr}` : target
    if (seen.has(key)) return
    seen.add(key)
    reverts.push({ by, target: key, targetPr })
  }
  for (const p of merged.filter(isRevert)) {
    const ref = /Reverts\s+(?:[\w.-]+\/[\w.-]+)?#(\d+)/i.exec(p.body)
    const sha = /This reverts commit ([0-9a-f]{7,40})/i.exec(p.body)
    const quoted = /^Revert\s+"(.+)"\s*$/i.exec(p.title.trim())
    const target = ref ? byNumber.get(Number(ref[1])) : sha ? bySha(sha[1]) : quoted ? byTitle(quoted[1].replace(/\s*\(#\d+\)$/, '')) : undefined
    const n = ref ? Number(ref[1]) : target?.number
    add(`#${p.number}`, n ? `#${n}` : sha ? sha[1].slice(0, 12) : p.title, n)
  }
  const prMergeShas = new Set(all.map(p => p.mergeSha).filter(Boolean) as string[])
  for (const c of o.commits.filter(c => inWindow(c.date))) {
    if (prMergeShas.has(c.sha)) continue // a PR's own merge commit: already counted through the PR
    const m = /This reverts commit ([0-9a-f]{7,40})/i.exec(c.message)
    if (!m) continue
    if (/\(#\d+\)\s*$/m.test(c.message.split('\n')[0])) continue // squash-merged revert PR, counted above
    const target = bySha(m[1])
    add(c.sha.slice(0, 12), target ? `#${target.number}` : m[1].slice(0, 12), target?.number)
  }

  // Fix-forwards: a fix PR merged within fixDays after an earlier PR, and attributed to at most one of them:
  // the PR it names ("#123" in its title or body) if any, else the most recent PR that changed the same files.
  // "Hub" files that a large share of PRs touch (registries, routers, big shared modules) don't count as
  // shared, or every fix would look like a fix of whatever merged just before it.
  const touches = new Map<string, number>()
  for (const p of merged) for (const f of new Set(p.files)) touches.set(f, (touches.get(f) ?? 0) + 1)
  const hub = (f: string) => { const n = touches.get(f) ?? 0; return n >= HUB_MIN_PRS && n / Math.max(merged.length, 1) > HUB_SHARE }
  const own = (p: PR) => new Set(p.files.filter(f => !IGNORED.test(f) && !hub(f)))
  const fixForwards: { pr: number; fix: number; days: number; files: string[]; basis: 'named' | 'same files' }[] = []
  for (const f of all.filter(p => inWindow(p.mergedAt) && isFix(p))) {
    const earlier = work.filter(p => p.number !== f.number &&
      t(p.mergedAt) < t(f.mergedAt) && t(f.mergedAt) - t(p.mergedAt) <= o.fixDays * DAY)
    const named = new Set([...`${f.title}\n${f.body}`.matchAll(/(?:^|[^\w&])#(\d+)\b/g)].map(m => Number(m[1])))
    const fFiles = own(f)
    let hit = earlier.filter(p => named.has(p.number)).pop()
    let basis: 'named' | 'same files' = 'named'
    if (!hit) { hit = earlier.filter(p => [...own(p)].some(x => fFiles.has(x))).pop(); basis = 'same files' }
    if (!hit || fixForwards.some(x => x.pr === hit!.number)) continue
    const shared = hit.files.filter(x => fFiles.has(x))
    fixForwards.push({ pr: hit.number, fix: f.number, days: Math.round((t(f.mergedAt) - t(hit.mergedAt)) / DAY * 10) / 10, files: shared, basis })
  }

  const rate = (n: number) => work.length ? Math.round(n / work.length * 10000) / 100 : 0
  const revertedPrs = new Set(reverts.map(r => r.targetPr).filter(Boolean))
  const fixedPrs = new Set(fixForwards.map(f => f.pr))

  let reviews = null as null | {
    count: number; must: number; should: number; mustPerReview: number
    byTier: Record<string, { prs: number; reviews: number; must: number; should: number; reverted: number; fixedForward: number }>
  }
  if (o.reviews) {
    const workNumbers = new Set(work.map(p => p.number))
    const rs = o.reviews.filter(r => workNumbers.has(r.pr) || (r.date && inWindow(r.date)))
    const tierOf = new Map<number, string>()
    for (const r of rs) tierOf.set(r.pr, r.tier)
    const byTier: NonNullable<typeof reviews>['byTier'] = {}
    const row = (tier: string) => (byTier[tier] ??= { prs: 0, reviews: 0, must: 0, should: 0, reverted: 0, fixedForward: 0 })
    for (const r of rs) { const b = row(r.tier); b.reviews++; b.must += r.must; b.should += r.should }
    for (const p of work) {
      const b = row(tierOf.get(p.number) ?? 'not logged')
      b.prs++
      if (revertedPrs.has(p.number)) b.reverted++
      if (fixedPrs.has(p.number)) b.fixedForward++
    }
    const must = rs.reduce((s, r) => s + r.must, 0)
    reviews = { count: rs.length, must, should: rs.reduce((s, r) => s + r.should, 0), mustPerReview: rs.length ? Math.round(must / rs.length * 100) / 100 : 0, byTier }
  }

  return {
    repo: o.repo,
    window: { since: o.since.toISOString().slice(0, 10), until: o.until.toISOString().slice(0, 10) },
    fixDays: o.fixDays,
    merged: merged.length,
    mergedExcludingReverts: work.length,
    reverts: { count: reverts.length, ratePct: rate(reverts.length), items: reverts },
    fixForwards: { count: fixForwards.length, ratePct: rate(fixForwards.length), items: fixForwards },
    reviews,
  }
}

export function table(m: Metrics): string {
  const out = [
    `${m.repo}  ${m.window.since} .. ${m.window.until}`,
    '',
    '| Metric | Value |',
    '| --- | --- |',
    `| Merged PRs (excluding reverts) | ${m.mergedExcludingReverts} |`,
    `| Reverted | ${m.reverts.count} (${m.reverts.ratePct}%) |`,
    `| Fixed forward within ${m.fixDays} days | ${m.fixForwards.count} (${m.fixForwards.ratePct}%; ${m.fixForwards.items.filter(f => f.basis === 'named').length} named the PR) |`,
  ]
  if (m.reviews) {
    out.push(`| Reviews logged | ${m.reviews.count} |`, `| MUST findings per review | ${m.reviews.mustPerReview} |`, '',
      '| Tier | PRs | Reviews | MUST | SHOULD | Reverted | Fixed forward |', '| --- | --- | --- | --- | --- | --- | --- |')
    for (const [tier, b] of Object.entries(m.reviews.byTier)) out.push(`| ${tier} | ${b.prs} | ${b.reviews} | ${b.must} | ${b.should} | ${b.reverted} | ${b.fixedForward} |`)
  }
  return out.join('\n')
}

// ---- CLI: everything below talks to GitHub through gh.

function gh(args: string[]): string {
  const r = Bun.spawnSync(['gh', ...args], { stdout: 'pipe', stderr: 'pipe' })
  if (r.exitCode !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')} failed: ${r.stderr.toString().trim().split('\n')[0]}`)
  return r.stdout.toString()
}

const ymd = (d: Date) => d.toISOString().slice(0, 10)

function fetchPrs(repo: string, since: Date, until: Date): PR[] {
  const out: PR[] = []
  for (let a = new Date(since); a < until; a = new Date(a.getTime() + 7 * DAY)) {
    const b = new Date(Math.min(a.getTime() + 7 * DAY, until.getTime()) - DAY)
    const raw = JSON.parse(gh(['pr', 'list', '-R', repo, '--state', 'merged', '--limit', '1000',
      '--search', `merged:${ymd(a)}..${ymd(b)}`,
      '--json', 'number,title,body,mergedAt,headRefName,files,labels,mergeCommit,url'])) as any[]
    if (raw.length >= 1000) console.error(`warning: ${ymd(a)}..${ymd(b)} hit the 1000-PR search limit; counts are low`)
    for (const p of raw) out.push({
      number: p.number, title: p.title ?? '', body: p.body ?? '', mergedAt: p.mergedAt, headRefName: p.headRefName ?? '',
      files: (p.files ?? []).map((f: any) => f.path), labels: (p.labels ?? []).map((l: any) => l.name),
      mergeSha: p.mergeCommit?.oid, url: p.url,
    })
  }
  return [...new Map(out.map(p => [p.number, p])).values()]
}

function fetchCommits(repo: string, since: Date, until: Date): Commit[] {
  const branch = gh(['repo', 'view', repo, '--json', 'defaultBranchRef', '-q', '.defaultBranchRef.name']).trim()
  const q = `repos/${repo}/commits?sha=${encodeURIComponent(branch)}&since=${since.toISOString()}&until=${until.toISOString()}&per_page=100`
  return gh(['api', '--paginate', q, '--jq', '.[] | {sha, message: .commit.message, date: .commit.committer.date}'])
    .split('\n').filter(Boolean).map(l => JSON.parse(l))
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined }
  const repo = opt('repo')
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    console.error('usage: bun review-metrics.ts --repo owner/name [--days 30 | --since YYYY-MM-DD [--until YYYY-MM-DD]] [--fix-days 3] [--ledger path] [--json file|-]')
    process.exit(2)
  }
  const until = opt('until') ? new Date(`${opt('until')}T00:00:00Z`) : new Date()
  const since = opt('since') ? new Date(`${opt('since')}T00:00:00Z`) : new Date(until.getTime() - Number(opt('days') ?? 30) * DAY)
  const fixDays = Number(opt('fix-days') ?? 3)
  if ([until, since].some(d => Number.isNaN(d.getTime())) || since >= until || !(fixDays >= 0)) {
    console.error('bad --since/--until/--days/--fix-days'); process.exit(2)
  }
  const ledgerPath = opt('ledger')
  let reviews: Review[] | null = null
  if (ledgerPath) {
    const f = Bun.file(ledgerPath)
    if (!(await f.exists())) { console.error(`ledger not found: ${ledgerPath}`); process.exit(2) }
    reviews = parseLedger(await f.text())
  }
  const fetchUntil = new Date(Math.min(until.getTime() + fixDays * DAY, Date.now() + DAY))
  const m = compute({ repo, prs: fetchPrs(repo, since, fetchUntil), commits: fetchCommits(repo, since, until), reviews, since, until, fixDays })
  const json = opt('json')
  if (json === '-') console.log(JSON.stringify(m, null, 2))
  else {
    if (json) await Bun.write(json, JSON.stringify(m, null, 2) + '\n')
    console.log(table(m))
  }
}
