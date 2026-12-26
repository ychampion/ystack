import { TEST_CMD } from './caption.ts'

// /brief-me risk: the changed files, the ones hardest to undo first, and what ran that really used each one.
// Everything here is read off the session's own commands; no model is asked.

/** A shell command of this session: when it started, what it printed, whether it ended well. */
export type Run = { at: number; command: string; output: string; isOk: boolean }
/** `changedAt`: the file's last change; 0 when unknown (a deleted file). */
export type Changed = { path: string; isDeleted: boolean; changedAt: number }

const KINDS: { kind: string; weight: number; why: string; re: RegExp }[] = [
  { kind: 'database migration', weight: 6, why: 'runs once on real data', re: /(^|\/)(migrations?|db\/migrate|alembic\/versions|drizzle|flyway)\/.*\.\w+$|(^|\/)schema\.(prisma|sql|rb)$/i },
  { kind: 'money', weight: 5, why: 'charges and refunds can\'t be taken back quietly', re: /(billing|payment|checkout|stripe|paypal|razorpay|invoice|subscription|refund|payout|pricing)/i },
  { kind: 'sign-in and permissions', weight: 5, why: 'a mistake lets people in, or locks them out', re: /(^|[/_.-])(auth(?:n|z|entication|orization)?|login|signin|signup|session|password|oauth|jwt|token|permission|rbac|acl|roles?|security|middleware|crypto)s?([/_.-]|$)/i },
  { kind: 'public API', weight: 4, why: 'others already build on it', re: /(^|\/)(api|routes?|graphql|openapi|proto|webhooks?)\/|(openapi|swagger)\.\w+$|\.(proto|graphql)$|(^|\/)route\.[jt]s$/i },
  { kind: 'deploy and settings', weight: 3, why: 'changes how everything runs', re: /(^|\/)(\.github\/workflows\/|dockerfile|docker-compose|terraform\/|k8s\/|helm\/|infra\/|wrangler\.|vercel\.json|netlify\.toml|nginx|\.env)|\.(tf|tfvars)$|(^|\/)(package\.json|pyproject\.toml|cargo\.toml|go\.mod|[\w.-]*config\.\w+|settings\.\w+)$/i },
]
const DELETED = { kind: 'deleted', weight: 5, why: 'whatever used it breaks' }
const PLAIN = { kind: 'other', weight: 1, why: '' }
/** Tests, docs and lock files: wrong ones break nothing for a customer. */
const HARMLESS = /(^|\/)(tests?|__tests__|spec|e2e|docs?|fixtures?)\/|[._-](test|spec)\.\w+$|\.(md|mdx|txt|rst|snap|lock|lockb)$|(^|\/)(package-lock\.json|pnpm-lock\.yaml|license)$/i

export function kindOf(f: Changed): { kind: string; weight: number; why: string } {
  if (HARMLESS.test(f.path)) return { ...PLAIN, weight: 0 }
  const k = KINDS.find(x => x.re.test(f.path))
  if (f.isDeleted) return k ? { ...k, kind: `${k.kind}, deleted`, weight: k.weight + 1 } : DELETED
  return k ?? PLAIN
}

/** Commands that run the project's code. Reading, searching, linting and type checks do not. */
const RUNS = /(^|[;&|(]\s*)(?:[A-Z_]+=\S*\s+)*(?:npx\s+|bunx\s+|uv\s+run\s+|poetry\s+run\s+)?(node|bun|deno|tsx|ts-node|python[\d.]*|ruby|php|go\s+run|cargo\s+run|curl|psql|sqlite3|playwright|cypress|(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:start|dev|e2e)|rails|rake|alembic|prisma\s+(?:migrate|db)|drizzle-kit\s+(?:push|migrate)|docker\s+compose\s+up)\b/i
const CHECKS_ONLY = /^\s*(?:cd\s+\S+\s*&&\s*)?(?:npx\s+|bunx\s+)?(?:tsc|eslint|biome|prettier|ruff|mypy)\b|\b(typecheck|run\s+(?:build|lint)|cargo\s+(?:check|build)|go\s+(?:vet|build)|(?:vite|next)\s+build)\b/i
const isTest = (c: string) => TEST_CMD.test(c) && !CHECKS_ONLY.test(c)

/** Names too common to prove anything without their folder. */
const COMMON = /^(index|main|app|utils?|types?|route|page|layout|mod|lib|init|__init__|config|schema|settings|helpers?|constants)$/i
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Whether a command or its output names this file: by path, by its test's name, or by its own when that is telling. */
function names(text: string, path: string): boolean {
  const flat = text.replace(/\\/g, '/')
  if (flat.includes(path)) return true
  const parts = path.split('/')
  const stem = (parts.pop() ?? '').replace(/\.\w+$/, '')
  const folder = parts.pop()
  const needle = COMMON.test(stem) || stem.length < 4 ? (folder ? `${escape(folder)}/${escape(stem)}` : undefined) : escape(stem)
  return needle !== undefined && new RegExp(`(^|[^\\w-])(?:test[_-])?${needle}(?:[._-](?:test|spec))?(?=[^\\w-]|$)`, 'i').test(flat)
}

export type Proof = { level: 'used' | 'failed' | 'suite' | 'none'; command?: string; isStale: boolean }

export function proofOf(f: Changed, runs: readonly Run[]): Proof {
  const real = runs.filter(r => isTest(r.command) || (RUNS.test(r.command) && !CHECKS_ONLY.test(r.command)))
  const since = real.filter(r => r.at >= f.changedAt)
  const own = since.filter(r => names(r.command, f.path) || names(r.output, f.path)).pop()
  if (own) return { level: own.isOk ? 'used' : 'failed', command: own.command, isStale: false }
  // The whole suite passed, but nothing shows that this file was part of it.
  const suite = since.filter(r => isTest(r.command) && r.isOk).pop()
  if (suite) return { level: 'suite', command: suite.command, isStale: false }
  return { level: 'none', isStale: real.some(r => names(r.command, f.path) || names(r.output, f.path)) }
}

const short = (c: string) => {
  const one = c.replace(/\s+/g, ' ').replace(/^cd\s+("[^"]*"|\S+)\s*&&\s*/, '').trim()
  return one.length > 90 ? `${one.slice(0, 89)}…` : one
}
const RANK = { failed: 0, none: 1, suite: 2, used: 3 } as const

/** Unproven risky files first; within that, the hardest to undo first. */
export function riskText(files: readonly Changed[], runs: readonly Run[]): string {
  if (files.length === 0) return 'No changed files to look at.'
  const rows = files
    .map(f => ({ f, k: kindOf(f), p: proofOf(f, runs) }))
    .sort((a, b) => Number(b.k.weight >= 3 && b.p.level !== 'used') - Number(a.k.weight >= 3 && a.p.level !== 'used') || b.k.weight - a.k.weight || RANK[a.p.level] - RANK[b.p.level] || a.f.path.localeCompare(b.f.path))
  const say = (p: Proof) =>
    p.level === 'used' ? `run by: ${short(p.command ?? '')}` : p.level === 'failed' ? `FAILED: ${short(p.command ?? '')}` : p.level === 'suite' ? `only the whole test run passed (${short(p.command ?? '')}); nothing shows it used this file` : p.isStale ? 'changed again after it was last run' : 'nothing has run it'
  const risky = rows.filter(r => r.k.weight >= 3)
  const rest = rows.filter(r => r.k.weight < 3 && r.k.weight > 0)
  const open = risky.filter(r => r.p.level !== 'used')
  const line = (r: (typeof rows)[number]) => `- ${r.f.path}${r.k.why ? ` (${r.k.kind}: ${r.k.why})` : ''}: ${say(r.p)}`
  const part = (title: string, list: typeof rows, max: number) => (list.length === 0 ? [] : ['', title, ...list.slice(0, max).map(line), ...(list.length > max ? [`- and ${list.length - max} more`] : [])])
  const quiet = rows.length - risky.length - rest.length
  return [
    `${rows.length} changed file${rows.length === 1 ? '' : 's'}; ${risky.length} hard to undo, ${open.length} of them not shown to work.`,
    ...part('Hard to undo and not shown to work:', open, 15),
    ...part('Hard to undo, and something ran them:', risky.filter(r => r.p.level === 'used'), 10),
    ...part('The rest:', rest, 10),
    ...(quiet > 0 ? ['', `Tests, docs and lock files left out: ${quiet}.`] : []),
    '',
    'Read off this session\'s commands: "run by" means a test or program named the file after its last change, not that it is right.',
  ].join('\n')
}

/** `git diff --name-status -z --no-renames` output, plus untracked names. */
export function parseChanges(diff: string, untracked: string): { path: string; isDeleted: boolean }[] {
  const out = new Map<string, boolean>()
  const parts = diff.split('\0')
  for (let i = 0; i + 1 < parts.length; i += 2) if (parts[i]) out.set(parts[i + 1] as string, parts[i] === 'D')
  for (const p of untracked.split('\0')) if (p) out.set(p, false)
  return [...out].map(([path, isDeleted]) => ({ path, isDeleted }))
}
