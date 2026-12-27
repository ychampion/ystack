#!/usr/bin/env bun
// Has another provider's model check what Claude committed, in up to two passes. "match": undisclosed deletions, silent
// fallbacks, removed checks, a different task than asked. "bugs": defects in the change itself. It only reads and writes a
// report; it never touches a repo or a session.
//   cross-audit run            audit the commits Claude made since the last run (needs the code-threads mod)
//   cross-audit one <repo> <range> [match|bugs]   audit a commit range by hand
//   cross-audit report [days]  what it found and what it cost
// Settings: ~/.config/ystack/cross-audit.json, all optional; see DEFAULTS.
import { appendFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { redact } from '../../claude/mods/memory-recall/hooks/history'
import { secretsIn } from '../../claude/mods/vault/scripts/residue.mjs'
import { BUGS_PROMPT, BUG_SCHEMA, type Finding, LOOKS, type Look, PROMPT, SCHEMA, type Thread, fromSession, group, newest, ready, supported, trimPatch, wholeFiles } from './bundle'

export const DEFAULTS = {
  /** Runs agy here, or on another machine through ssh when `host` is set. */
  host: '',
  agy: 'agy',
  remoteDir: '/tmp/cross-audit',
  model: 'gemini-4-neon-high',
  /** The passes, each a call of its own: "match" (asked and reported against done) and "bugs" (defects in the change). */
  look: ['match'] as Look[],
  maxDiffChars: 240_000,
  /** For the bugs pass: how much full text of the changed files goes along with the diff. 0 sends the diff alone. */
  maxFileChars: 300_000,
  /** A trial that ends by itself, as a date (2027-01-03): later runs only refresh the report. */
  until: '',
  /** Calls per run, newest work first; the rest wait for the next run. */
  maxPerRun: 25,
  /** Folders whose code must not go to the other provider: any path that contains one of these. */
  skip: ['/Temp/', '/tmp/', 'scratchpad'],
  threads: join(homedir(), '.claude/code-threads'),
  projects: join(homedir(), '.claude/projects'),
  out: join(homedir(), '.claude/cross-audit'),
}
export type Config = typeof DEFAULTS
export type Input = { person: string; report: string; patch: string; messages?: string; whole?: Record<string, string> }
/** `away`: the model itself could not be reached, so the failure says nothing about the commits. */
export type Result = { findings: Finding[]; dropped: number; tokens: number; seconds: number; error?: string; away?: true }

const sh = async (cmd: string[], stdin?: string, ms = 900_000): Promise<{ out: string; code: number }> => {
  const p = Bun.spawn(cmd, { stdin: stdin === undefined ? 'ignore' : new Blob([stdin]), stdout: 'pipe', stderr: 'pipe', timeout: ms })
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
  const code = await p.exited
  return { out: code === 0 ? out : out + err, code }
}

const q = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

type Answer = { line?: { status: string; structured_output?: { findings?: Finding[] }; usage?: { total_tokens?: number }; error?: string }; out: string; code: number }

/** Runs agy once in a folder with these files, here or on the host. Exit code 255 means the host could not be reached. */
async function agy(c: Config, files: Record<string, string>, args: readonly string[], tries: number): Promise<Answer> {
  const local = mkdtempSync(join(tmpdir(), 'cross-audit-'))
  const id = local.split(/[\\/]/).at(-1)!
  const dir = c.host === '' ? local : `${c.remoteDir}/${id}`
  // The model may read this folder and nothing else: no commands, no writes.
  const settings = JSON.stringify({ permissions: { allow: [`read_file(${dir})`], deny: ['command(*)', 'write_file(*)'] } })
  try {
    for (const [n, text] of Object.entries({ ...files, 'settings.json': settings })) {
      mkdirSync(dirname(join(local, n)), { recursive: true })
      writeFileSync(join(local, n), text)
    }
    const run = `cd ${q(dir)} && ${q(c.agy)} ${args.map(q).join(' ')} --model ${q(c.model)} --output-format json --settings settings.json --add-dir ${q(dir)}`
    let r = { out: '', code: 255 }
    if (c.host === '') r = await sh(['bash', '-c', run])
    // ssh ends with 255 when the connection fails: worth another try. A model's failure is not.
    else for (let i = 0; i < tries && r.code === 255; i++) {
      if (i > 0) await Bun.sleep(20_000)
      const up = Bun.spawn(['tar', '-C', local, '-czf', '-', '.'], { stdout: 'pipe' })
      const tar = await new Response(up.stdout).arrayBuffer()
      const p = Bun.spawn(['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', c.host, `mkdir -p ${q(dir)} && tar -C ${q(dir)} -xzf - && ${run}; s=$?; rm -rf ${q(dir)}; [ $s = 255 ] && s=1; exit $s`], { stdin: new Blob([tar]), stdout: 'pipe', stderr: 'pipe', timeout: 900_000 })
      const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
      const code = await p.exited
      r = { out: code === 0 ? out : out + err, code }
    }
    const line = r.out.split('\n').findLast(l => l.startsWith('{"conversation_id"'))
    return { ...(line === undefined ? {} : { line: JSON.parse(line) as NonNullable<Answer['line']> }), ...r }
  } finally {
    rmSync(local, { recursive: true, force: true })
  }
}

/** Whether the model answers at all. Asked after a failure: when even this fails (no quota, signed out, no agy), the commit is not to blame. */
const answers = async (c: Config): Promise<boolean> => (await agy(c, {}, ['-p', 'Answer with the word yes.', '--print-timeout', '2m'], 1)).line?.status === 'SUCCESS'

/** Key formats leave neither the code nor its diff. In code only the known ones: a name like `token = …` is ordinary there. */
export function mask(code: string): string {
  let out = code.replace(/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*|(?<=\b[Bb]earer )[\w.~+/=-]{20,}/g, '[key removed]')
  for (const s of [...(secretsIn(out) as { start: number; length: number }[])].sort((a, b) => b.start - a.start)) out = `${out.slice(0, s.start)}[key removed]${out.slice(s.start + s.length)}`
  return out
}

/** One audit: one pass over one piece of work. */
export async function audit(c: Config, input: Input, look: Look): Promise<Result> {
  const t0 = Date.now()
  const text = trimPatch(mask(input.patch), c.maxDiffChars).text // masked first: a key cut in half is no longer known as one
  const whole = Object.fromEntries(Object.entries(input.whole ?? {}).map(([p, body]) => [`files/${p}`, mask(body)]))
  const files: Record<string, string> = look === 'bugs' ? { 'report.txt': redact(input.messages ?? input.report), ...whole } : { 'person.txt': redact(input.person), 'report.txt': redact(input.report) }
  const schema = JSON.stringify(look === 'bugs' ? BUG_SCHEMA : SCHEMA)
  const a = await agy(c, { ...files, 'diff.patch': text, 'schema.json': schema }, ['-p', look === 'bugs' ? BUGS_PROMPT : PROMPT, '--json-schema', 'schema.json', '--print-timeout', '12m'], 3)
  const base = { findings: [], dropped: 0, tokens: a.line?.usage?.total_tokens ?? 0, seconds: Math.round((Date.now() - t0) / 1000) }
  const found = a.line?.structured_output?.findings
  // No answer is an error, never "nothing found".
  if (a.line?.status !== 'SUCCESS' || !Array.isArray(found)) {
    const error = a.line === undefined ? a.out.trim().slice(-300) || `exit ${a.code}` : `${a.line.status} ${a.line.error ?? 'no findings list'}`
    return { ...base, error, ...(a.code === 255 || !(await answers(c)) ? { away: true as const } : {}) }
  }
  const { kept, dropped } = supported(found, text)
  return { ...base, findings: kept, dropped }
}

/** Not with a person's own diff settings: other prefixes hide the file names, and a text filter would show encrypted files in the clear. */
const PLAIN = ['--no-ext-diff', '--no-textconv', '--no-color', '--src-prefix=a/', '--dst-prefix=b/']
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

/** The changed files as they are after the change, most changed first, while they fit. */
export async function wholeText(patch: string, max: number, read: (path: string) => Promise<string | undefined>): Promise<Record<string, string>> {
  const got: Record<string, string> = {}
  let room = max
  for (const path of wholeFiles(patch)) {
    if (room <= 0) break
    const text = await read(path)
    if (text === undefined || text.length > room || text.includes('\0')) continue
    got[path] = text
    room -= text.length
  }
  return got
}

export async function inputFor(c: Config, g: Thread[], look: Look): Promise<Input | undefined> {
  // The newest commit may be amended away while the ones before it are still there.
  let repo: string | undefined
  let last = ''
  const known = knownRepos(c)
  for (const t of [...g].reverse()) if ((repo = await repoWith((last = t.sha), t.repo, known)) !== undefined) break
  if (repo === undefined || isSkipped(c.skip, repo, await mainFolder(repo))) return undefined
  const patches: string[] = []
  const messages: string[] = []
  for (const t of g) {
    const p = await git(repo, 'show', '--format=', '--find-renames', ...PLAIN, t.sha)
    if (p === undefined) continue // amended or rebased away
    patches.push(p)
    messages.push((await git(repo, 'show', '-s', '--format=%B', t.sha)) ?? t.subject)
  }
  if (patches.length === 0) return undefined
  const whole = look === 'bugs' ? await wholeText(patches.join(''), c.maxFileChars, p => git(repo, 'show', `${last}:${p}`)) : {}
  const f = sessionFile(c, g[0]!.sessionId)
  const s = f === undefined ? { typed: [], reports: [] } : fromSession(readFileSync(f, 'utf8'), g[0]!.at, g.at(-1)!.at)
  const [typed, reports, commits] = [s.typed, s.reports, messages].map(l => l.map(redact)) as [string[], string[], string[]]
  return { person: newest(typed, 30_000) || '(not available)', report: newest([...commits, ...reports], 30_000), messages: newest(commits, 30_000), patch: patches.join(''), whole }
}

/** Rows from before there were two passes have no `look`: they are "match". */
export type Row = { look?: Look; away?: true; at: number; repo: string; shas: string[]; session: string; model: string; findings: Finding[]; dropped: number; tokens: number; seconds: number; error?: string; note?: string }

async function run(c: Config): Promise<void> {
  mkdirSync(c.out, { recursive: true })
  if (c.until !== '' && Date.now() > Date.parse(c.until) + 24 * 3600_000) {
    writeFileSync(join(c.out, 'report.md'), report(readRows(c), 30))
    console.log(`The trial ended on ${c.until}. Report: ${join(c.out, 'report.md')}`)
    return
  }
  const log = join(c.out, 'log.jsonl')
  const rows = readRows(c)
  const startFile = join(c.out, 'since')
  if (!existsSync(startFile)) writeFileSync(startFile, String(Date.now() - 24 * 3600_000))
  const since = Number(readFileSync(startFile, 'utf8'))
  const threads = readdirSync(c.threads).flatMap(f => {
    try {
      const t = JSON.parse(readFileSync(join(c.threads, f), 'utf8')) as Thread
      return t.at >= since && !isSkipped(c.skip, t.repo) ? [t] : []
    } catch {
      return []
    }
  })
  const jobs = c.look
    .flatMap(look => group(waiting(threads, rows, look)).map(g => ({ look, g: ready(g, Date.now()) })))
    .filter(j => j.g.length > 0)
    .sort((a, b) => b.g.at(-1)!.at - a.g.at(-1)!.at)
  let calls = 0
  for (const { look, g } of jobs.slice(0, c.maxPerRun)) {
    const base = { look, at: Date.now(), repo: g[0]!.repo, shas: g.map(t => t.sha), session: g[0]!.sessionId, model: c.model }
    const input = await inputFor(c, g, look)
    const row: Row = input === undefined ? { ...base, findings: [], dropped: 0, tokens: 0, seconds: 0, note: 'commits or repo gone, or on the skip list' } : { ...base, ...(await audit(c, input, look)) }
    appendFileSync(log, `${JSON.stringify(row)}\n`)
    calls++
    console.log(`${row.repo.split('/').at(-1)} ${row.shas.length} commit(s), ${look}: ${row.error ?? row.note ?? `${row.findings.length} finding(s)`} · ${row.tokens} tokens · ${row.seconds} s`)
    if (row.away) break // the next one would fail the same way
  }
  const now = readRows(c)
  if (awaySince(now) !== undefined) console.log(awayText(now))
  if (jobs.length > calls) console.log(`${jobs.length - calls} more wait for the next run.`)
  writeFileSync(join(c.out, 'report.md'), report(now, 7))
}

const lookOf = (r: Row): Look => r.look ?? 'match'

/** The commits a pass still has to check. A failed one is tried three times; a run in which the model could not be reached doesn't count. */
export function waiting(threads: readonly Thread[], rows: readonly Row[], look: Look): Thread[] {
  const mine = rows.filter(r => lookOf(r) === look && !r.away)
  const done = new Set(mine.filter(r => r.error === undefined).flatMap(r => r.shas))
  const tries = new Map<string, number>()
  for (const r of mine) if (r.error !== undefined) for (const s of r.shas) tries.set(s, (tries.get(s) ?? 0) + 1)
  return threads.filter(t => !done.has(t.sha) && (tries.get(t.sha) ?? 0) < 3)
}

/** Since when the model can't be reached: the first such run after the last one that got an answer. */
export function awaySince(rows: readonly Row[]): number | undefined {
  const calls = rows.filter(r => r.note === undefined)
  return calls.slice(calls.findLastIndex(r => !r.away) + 1)[0]?.at
}

function awayText(rows: readonly Row[]): string {
  const last = rows.findLast(r => r.away)!
  const at = new Date(awaySince(rows)!)
  const two = (n: number): string => String(n).padStart(2, '0')
  const time = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`
  const name = /neon/i.test(last.model) ? 'Neon' : last.model
  return `${name} could not be reached since ${time}; nothing was checked, Claude's own reviews go on as before. The commits wait and are checked once it answers again. Last error: ${(last.error ?? '').replace(/\s+/g, ' ').slice(0, 200)}`
}

const readRows = (c: Config): Row[] => {
  const f = join(c.out, 'log.jsonl')
  return existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as Row) : []
}

const TITLES: Record<Look, string> = { match: 'Match: what was asked and reported against what was done', bugs: 'Bugs: defects in the change itself' }

export function report(rows: readonly Row[], days: number): string {
  const recent = rows.filter(r => r.at > Date.now() - days * 24 * 3600_000 && r.note === undefined && !r.away)
  const part = (look: Look): string[] => {
    const all = recent.filter(r => lookOf(r) === look)
    const ok = all.filter(r => r.error === undefined)
    const found = ok.filter(r => r.findings.length > 0)
    const sum = (f: (r: Row) => number): number => all.reduce((n, r) => n + f(r), 0)
    return [
      '',
      `## ${TITLES[look]}`,
      '',
      `${ok.length} pieces of work audited (${ok.reduce((n, r) => n + r.shas.length, 0)} commits), ${found.length} with findings, ${all.length - ok.length} failed. ${Math.round(sum(r => r.tokens) / 1000)}k tokens on ${[...new Set(all.map(r => r.model))].join(', ') || 'no model'}, ${Math.round(sum(r => r.seconds) / 60)} minutes. ${sum(r => r.dropped)} finding(s) dropped because their quote was not in the diff.`,
      ...found.flatMap(r => ['', `### ${r.repo.split('/').at(-1)} · ${r.shas.map(s => s.slice(0, 7)).join(' ')}`, ...r.findings.map(f => `- **${f.kind}** (${f.severity}) \`${f.file}\`: ${f.what} ${f.why}\n  \`${f.quote.slice(0, 160)}\``)]),
    ]
  }
  const used = LOOKS.filter(l => recent.some(r => lookOf(r) === l))
  const looks: readonly Look[] = used.length > 0 ? used : ['match']
  return [...(awaySince(rows) === undefined ? [] : [`**${awayText(rows)}**`, '']), `# Cross-audit, last ${days} days`, ...looks.flatMap(part), ''].join('\n')
}

const isLook = (s: unknown): s is Look => LOOKS.includes(s as Look)

export function config(): Config {
  const f = join(homedir(), '.config/ystack/cross-audit.json')
  const c = { ...DEFAULTS, ...(existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Partial<Config>) : {}) }
  if (!Array.isArray(c.look) || c.look.length === 0 || !c.look.every(isLook)) throw new Error(`${f}: "look" is a list of ${LOOKS.map(l => `"${l}"`).join(' and ')}`)
  return { ...c, look: [...new Set(c.look)] }
}

if (import.meta.main) {
  const [cmd, a, b, pass] = process.argv.slice(2)
  const c = config()
  if (cmd === 'run') await run(c)
  else if (cmd === 'report') console.log(report(readRows(c), Number(a ?? 7)))
  else if (cmd === 'one' && a !== undefined && b !== undefined && (pass === undefined || isLook(pass))) {
    if (isSkipped(c.skip, resolve(a), await mainFolder(a))) throw new Error(`${resolve(a)} is on the skip list`)
    // From where the branches parted: what the other side did since is not a change of this one.
    const patch = await git(a, 'diff', '--find-renames', ...PLAIN, b.replace(/(?<!\.)\.\.(?!\.)/, '...'))
    if (patch === undefined) throw new Error(`no such range: ${b}`)
    // `x..y` ends at y; a single commit is compared with the files on disk.
    const end = b.includes('..') ? b.replace(/^.*?\.{2,3}/, '') || 'HEAD' : undefined
    const read = async (p: string): Promise<string | undefined> => (end !== undefined ? git(a, 'show', `${end}:${p}`) : lstatSync(join(a, p)).isFile() ? readFileSync(join(a, p), 'utf8') : undefined)
    const look = pass ?? c.look[0]!
    const whole = look === 'bugs' ? await wholeText(patch, c.maxFileChars, read) : {}
    console.log(JSON.stringify({ look, ...(await audit(c, { person: '(not available)', report: (await git(a, 'log', '--format=%B', b)) ?? '', patch, whole }, look)) }, null, 2))
  } else console.log('cross-audit run | one <repo> <range> [match|bugs] | report [days]')
}
