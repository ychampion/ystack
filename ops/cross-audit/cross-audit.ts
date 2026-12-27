#!/usr/bin/env bun
// Has another provider's model referee what Claude committed: undisclosed deletions, silent fallbacks, removed checks, a
// different task than asked. It only reads and writes a report; it never touches a repo or a session.
//   cross-audit run            audit the commits Claude made since the last run (needs the code-threads mod)
//   cross-audit one <repo> <range>   audit a commit range by hand
//   cross-audit report [days]  what it found and what it cost
// Settings: ~/.config/ystack/cross-audit.json, all optional; see DEFAULTS.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import { type Finding, PROMPT, SCHEMA, type Thread, fromSession, group, newest, ready, supported, trimPatch } from './bundle'

export const DEFAULTS = {
  /** Runs agy here, or on another machine through ssh when `host` is set. */
  host: '',
  agy: 'agy',
  remoteDir: '/tmp/cross-audit',
  model: 'gemini-4-neon-high',
  maxDiffChars: 240_000,
  /** A trial that ends by itself, as a date (2027-01-03): later runs only refresh the report. */
  until: '',
  /** Audits per run, newest first; the rest wait for the next run. */
  maxPerRun: 25,
  /** Folders whose code must not go to the other provider: any path that contains one of these. */
  skip: ['/Temp/', '/tmp/', 'scratchpad'],
  threads: join(homedir(), '.claude/code-threads'),
  projects: join(homedir(), '.claude/projects'),
  out: join(homedir(), '.claude/cross-audit'),
}
export type Config = typeof DEFAULTS
export type Input = { person: string; report: string; patch: string }
export type Result = { findings: Finding[]; dropped: number; tokens: number; seconds: number; error?: string }

const sh = async (cmd: string[], stdin?: string, ms = 900_000): Promise<{ out: string; code: number }> => {
  const p = Bun.spawn(cmd, { stdin: stdin === undefined ? 'ignore' : new Blob([stdin]), stdout: 'pipe', stderr: 'pipe', timeout: ms })
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
  const code = await p.exited
  return { out: code === 0 ? out : out + err, code }
}

const q = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

/** One audit. The model gets a folder with three files and may read only that folder: no commands, no writes. */
export async function audit(c: Config, input: Input): Promise<Result> {
  const t0 = Date.now()
  const { text } = trimPatch(input.patch, c.maxDiffChars)
  const files = { 'person.txt': input.person, 'report.txt': input.report, 'diff.patch': text, 'schema.json': JSON.stringify(SCHEMA) }
  const local = mkdtempSync(join(tmpdir(), 'cross-audit-'))
  const id = local.split(/[\\/]/).at(-1)!
  const dir = c.host === '' ? local : `${c.remoteDir}/${id}`
  const settings = JSON.stringify({ permissions: { allow: [`read_file(${dir})`], deny: ['command(*)', 'write_file(*)'] } })
  try {
    for (const [n, t] of Object.entries({ ...files, 'settings.json': settings })) writeFileSync(join(local, n), t)
    const run = `cd ${q(dir)} && ${q(c.agy)} -p ${q(PROMPT)} --model ${q(c.model)} --output-format json --settings settings.json --json-schema schema.json --add-dir ${q(dir)} --print-timeout 12m`
    let r = { out: '', code: 255 }
    if (c.host === '') r = await sh(['bash', '-c', run])
    // ssh ends with 255 when the connection fails: worth another try. A model's failure is not.
    else for (let i = 0; i < 3 && r.code === 255; i++) {
      if (i > 0) await Bun.sleep(20_000)
      const up = Bun.spawn(['tar', '-C', local, '-czf', '-', '.'], { stdout: 'pipe' })
      const tar = await new Response(up.stdout).arrayBuffer()
      const p = Bun.spawn(['ssh', '-o', 'BatchMode=yes', c.host, `mkdir -p ${q(dir)} && tar -C ${q(dir)} -xzf - && ${run}; s=$?; rm -rf ${q(dir)}; exit $s`], { stdin: new Blob([tar]), stdout: 'pipe', stderr: 'pipe', timeout: 900_000 })
      const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
      const code = await p.exited
      r = { out: code === 0 ? out : out + err, code }
    }
    const seconds = Math.round((Date.now() - t0) / 1000)
    const line = r.out.split('\n').findLast(l => l.startsWith('{"conversation_id"'))
    if (line === undefined) return { findings: [], dropped: 0, tokens: 0, seconds, error: r.out.slice(-300) || `exit ${r.code}` }
    const j = JSON.parse(line) as { status: string; structured_output?: { findings?: Finding[] }; usage?: { total_tokens?: number }; error?: string }
    const tokens = j.usage?.total_tokens ?? 0
    // No answer is an error, never "nothing found".
    if (j.status !== 'SUCCESS' || !Array.isArray(j.structured_output?.findings)) return { findings: [], dropped: 0, tokens, seconds, error: `${j.status} ${j.error ?? 'no findings list'}` }
    const { kept, dropped } = supported(j.structured_output.findings, text)
    return { findings: kept, dropped, tokens, seconds }
  } finally {
    rmSync(local, { recursive: true, force: true })
  }
}

const git = async (repo: string, ...a: string[]): Promise<string | undefined> => {
  const r = await sh(['git', '-C', repo, '-c', 'core.quotepath=off', ...a], undefined, 60_000)
  return r.code === 0 ? r.out : undefined
}

const sessionFile = (c: Config, id: string): string | undefined => readdirSync(c.projects).map(p => join(c.projects, p, `${id}.jsonl`)).find(f => existsSync(f))

/** Where the commit can be read: the folder it was made in or, when that worktree is gone, another folder Claude committed in that has it. */
export async function repoWith(sha: string, made: string, others: readonly string[]): Promise<string | undefined> {
  for (const repo of new Set([made, ...others])) if (existsSync(repo) && (await git(repo, 'cat-file', '-e', `${sha}^{commit}`)) !== undefined) return repo
  return undefined
}

/** The main checkout behind a worktree: a folder on the skip list is out through its worktrees too. */
export const mainFolder = async (repo: string): Promise<string> => ((await git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir')) ?? repo).trim()

export const isSkipped = (skip: readonly string[], ...paths: string[]): boolean => {
  const flat = (p: string): string => p.replaceAll('\\', '/').toLowerCase()
  return paths.some(p => skip.some(s => flat(p).includes(flat(s))))
}

const knownRepos = (c: Config): string[] => [
  ...new Set(
    readdirSync(c.threads).flatMap(f => {
      try {
        return [(JSON.parse(readFileSync(join(c.threads, f), 'utf8')) as Thread).repo]
      } catch {
        return []
      }
    }),
  ),
]

export async function inputFor(c: Config, g: Thread[]): Promise<Input | undefined> {
  const repo = await repoWith(g.at(-1)!.sha, g[0]!.repo, knownRepos(c))
  if (repo === undefined || isSkipped(c.skip, repo, await mainFolder(repo))) return undefined
  const patches: string[] = []
  const messages: string[] = []
  for (const t of g) {
    const p = await git(repo, 'show', '--format=', '--find-renames', t.sha)
    if (p === undefined) continue // amended or rebased away
    patches.push(p)
    messages.push((await git(repo, 'show', '-s', '--format=%B', t.sha)) ?? t.subject)
  }
  if (patches.length === 0) return undefined
  const f = sessionFile(c, g[0]!.sessionId)
  const s = f === undefined ? { typed: [], reports: [] } : fromSession(readFileSync(f, 'utf8'), g[0]!.at, g.at(-1)!.at)
  return { person: newest(s.typed, 30_000) || '(not available)', report: newest([...messages, ...s.reports], 30_000), patch: patches.join('') }
}

type Row = { at: number; repo: string; shas: string[]; session: string; model: string; findings: Finding[]; dropped: number; tokens: number; seconds: number; error?: string; note?: string }

async function run(c: Config): Promise<void> {
  mkdirSync(c.out, { recursive: true })
  if (c.until !== '' && Date.now() > Date.parse(c.until) + 24 * 3600_000) {
    writeFileSync(join(c.out, 'report.md'), report(readRows(c), 30))
    console.log(`The trial ended on ${c.until}. Report: ${join(c.out, 'report.md')}`)
    return
  }
  const log = join(c.out, 'log.jsonl')
  const rows = readRows(c)
  const done = new Set(rows.filter(r => r.error === undefined).flatMap(r => r.shas))
  const tries = new Map<string, number>()
  for (const r of rows) if (r.error !== undefined) for (const s of r.shas) tries.set(s, (tries.get(s) ?? 0) + 1)
  const startFile = join(c.out, 'since')
  if (!existsSync(startFile)) writeFileSync(startFile, String(Date.now() - 24 * 3600_000))
  const since = Number(readFileSync(startFile, 'utf8'))
  const threads = readdirSync(c.threads).flatMap(f => {
    try {
      const t = JSON.parse(readFileSync(join(c.threads, f), 'utf8')) as Thread
      return t.at >= since && !done.has(t.sha) && (tries.get(t.sha) ?? 0) < 3 && !isSkipped(c.skip, t.repo) ? [t] : []
    } catch {
      return []
    }
  })
  const groups = group(threads).map(g => ready(g, Date.now())).filter(g => g.length > 0).reverse()
  for (const g of groups.slice(0, c.maxPerRun)) {
    const base = { at: Date.now(), repo: g[0]!.repo, shas: g.map(t => t.sha), session: g[0]!.sessionId, model: c.model }
    const input = await inputFor(c, g)
    const row: Row = input === undefined ? { ...base, findings: [], dropped: 0, tokens: 0, seconds: 0, note: 'commits or repo gone, or on the skip list' } : { ...base, ...(await audit(c, input)) }
    appendFileSync(log, `${JSON.stringify(row)}\n`)
    console.log(`${row.repo.split('/').at(-1)} ${row.shas.length} commit(s): ${row.error ?? row.note ?? `${row.findings.length} finding(s)`} · ${row.tokens} tokens · ${row.seconds} s`)
  }
  if (groups.length > c.maxPerRun) console.log(`${groups.length - c.maxPerRun} more wait for the next run.`)
  writeFileSync(join(c.out, 'report.md'), report(readRows(c), 7))
}

const readRows = (c: Config): Row[] => {
  const f = join(c.out, 'log.jsonl')
  return existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as Row) : []
}

export function report(rows: readonly Row[], days: number): string {
  const recent = rows.filter(r => r.at > Date.now() - days * 24 * 3600_000 && r.note === undefined)
  const ok = recent.filter(r => r.error === undefined)
  const found = ok.filter(r => r.findings.length > 0)
  const sum = (f: (r: Row) => number): number => recent.reduce((n, r) => n + f(r), 0)
  return [
    `# Cross-audit, last ${days} days`,
    '',
    `${ok.length} pieces of work audited (${ok.reduce((n, r) => n + r.shas.length, 0)} commits), ${found.length} with findings, ${recent.length - ok.length} failed. ${Math.round(sum(r => r.tokens) / 1000)}k tokens on ${[...new Set(recent.map(r => r.model))].join(', ') || 'no model'}, ${Math.round(sum(r => r.seconds) / 60)} minutes. ${sum(r => r.dropped)} finding(s) dropped because their quote was not in the diff.`,
    ...found.flatMap(r => ['', `## ${r.repo.split('/').at(-1)} · ${r.shas.map(s => s.slice(0, 7)).join(' ')}`, ...r.findings.map(f => `- **${f.kind}** (${f.severity}) \`${f.file}\`: ${f.what} ${f.why}\n  \`${f.quote.slice(0, 160)}\``)]),
    '',
  ].join('\n')
}

export function config(): Config {
  const f = join(homedir(), '.config/ystack/cross-audit.json')
  return { ...DEFAULTS, ...(existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Partial<Config>) : {}) }
}

if (import.meta.main) {
  const [cmd, a, b] = process.argv.slice(2)
  const c = config()
  if (cmd === 'run') await run(c)
  else if (cmd === 'report') console.log(report(readRows(c), Number(a ?? 7)))
  else if (cmd === 'one' && a !== undefined && b !== undefined) {
    const patch = await git(a, 'diff', '--find-renames', b)
    if (patch === undefined) throw new Error(`no such range: ${b}`)
    console.log(JSON.stringify(await audit(c, { person: '(not available)', report: (await git(a, 'log', '--format=%B', b)) ?? '', patch }), null, 2))
  } else console.log('cross-audit run | one <repo> <range> | report [days]')
}
