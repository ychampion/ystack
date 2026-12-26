import type { EngineInterface, Register } from 'claude-code'

import { readCommand, type Threat } from './danger.ts'
import { TooSlow, budget, git, repoAt, split0, type Clock, type Repo } from './git.ts'
import { apply, compare, type Change, type Comparison } from './restore.ts'
import { buildTree, list, prune, take, type Cache, type Skipped, type Snapshot } from './snapshot.ts'

/** What a snapshot may take before the turn's first change, and before a command that destroys files. */
const TURN_MS = 1500
const THREAT_MS = 4000
/** After three that were too slow in a row, leave a repository alone this long. */
const REST_MS = 10 * 60_000

type State = { cache: Cache; last?: string; slow: number; restUntil: number; isTold: boolean }
const states = new Map<string, State>() // worktree -> what the last snapshots there were like
const queue = new Map<string, Promise<unknown>>() // worktree -> the snapshot being taken
let begun = new Map<string, Promise<boolean>>() // worktree -> this turn's first snapshot
let repos = new Map<string, Promise<Repo | undefined>>() // folder -> repository, for this turn

const slashes = (p: string) => p.replace(/\\/g, '/')
const isAbs = (p: string) => p.startsWith('/') || /^[A-Za-z]:/.test(p)
const dirOf = (p: string) => p.replace(/\/[^/]*$/, '') || '/'
const say = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

async function absolute($: EngineInterface, path: string, base: string): Promise<string> {
  let p = slashes(path)
  if (p === '~' || p.startsWith('~/')) p = slashes((await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')) ?? '~') + p.slice(1)
  if (/^[A-Za-z]:/.test(base)) p = p.replace(/^\/(?:cygdrive\/|mnt\/)?([a-zA-Z])(?=\/|$)/, (_, d: string) => `${d.toUpperCase()}:`)
  const out: string[] = []
  for (const part of (isAbs(p) ? p : `${base}/${p}`).split('/')) {
    if (part === '..' && out.length > 1) out.pop()
    else if (part !== '.' && part !== '..' && (part !== '' || out.length === 0)) out.push(part)
  }
  return out.join('/') || '/'
}

async function repoOf($: EngineInterface, folder: string): Promise<Repo | undefined> {
  // A Write may name a folder that doesn't exist yet: go up to one that does.
  let dir = folder
  while (dir.includes('/') && dir !== dirOf(dir) && (await $.fs.stat(dir).catch(() => undefined))?.kind !== 'dir') dir = dirOf(dir)
  const have = repos.get(dir)
  if (have) return have
  const found = budget($, 5000).then(c => repoAt($, dir, c)).catch(() => undefined)
  repos.set(dir, found)
  return found
}

const REBUILT = /(^|\/)(node_modules|\.venv|venv|__pycache__|\.next|\.turbo|\.cache|\.gradle|\.pytest_cache|target)\/?$/

/** Ignored files under these paths, without folders any install or build makes again. */
async function ignoredUnder($: EngineInterface, repo: Repo, paths: readonly string[], clock: Clock): Promise<string[]> {
  const top = slashes(repo.top).toLowerCase()
  const rel = paths.flatMap(p => (p.toLowerCase() === top ? ['.'] : p.toLowerCase().startsWith(`${top}/`) ? [p.slice(top.length + 1)] : []))
  const wanted = rel.filter(p => !REBUILT.test(p))
  if (wanted.length === 0) return []
  // Pathspecs with globs on, so `rm *.log` finds what the shell would.
  const args = ['ls-files', '-z', '-o', '-i', '--exclude-standard', '--full-name']
  const env = { GIT_LITERAL_PATHSPECS: '0' }
  const some = await git($, [...args, '--directory', '--', ...wanted], { cwd: repo.top, env, clock })
  const found = split0(some.out).filter(p => !REBUILT.test(p))
  const dirs = found.filter(p => p.endsWith('/'))
  const files = found.filter(p => !p.endsWith('/'))
  if (dirs.length === 0) return files
  const more = await git($, [...args, '--', ...dirs], { cwd: repo.top, env: { GIT_LITERAL_PATHSPECS: '1' }, clock })
  return [...files, ...split0(more.out).filter(p => !p.split('/').some(d => REBUILT.test(d)) && !p.endsWith('/'))]
}

function stateOf(repo: Repo): State {
  const have = states.get(repo.top) ?? { cache: new Map(), slow: 0, restUntil: 0, isTold: false }
  states.set(repo.top, have)
  return have
}

/** Takes one snapshot (false: there is none), never throws, and tells the person once when a repository can't have them. */
async function snap($: EngineInterface, repo: Repo, why: string, ms: number, targets?: readonly string[]): Promise<boolean> {
  const s = stateOf(repo)
  if ((await $.clock.now()) < s.restUntil) return false
  // One at a time per worktree: calls made together would copy the same state twice.
  const before = queue.get(repo.top)
  const run = (async () => {
    await before?.catch(() => undefined)
    try {
      const clock = await budget($, ms)
      const extras = targets ? await ignoredUnder($, repo, targets, clock) : []
      const made = await take($, repo, { clock, why, extras, cache: s.cache, ...(s.last ? { last: s.last } : {}) })
      if (made) s.last = made.tree
      s.slow = 0
      return true
    } catch (err) {
      const isSlow = err instanceof TooSlow
      // Finish the slow part, storing many changed files, without holding anyone up: the next one is quick.
      if (isSlow && s.slow === 0) void budget($, 60_000).then(clock => buildTree($, repo, { clock, cache: s.cache })).catch(() => undefined)
      if (!isSlow || ++s.slow >= 3) s.restUntil = (await $.clock.now()) + REST_MS
      if (!s.isTold) $.ui.toast(`undo: no snapshot of ${repo.top} this time (${isSlow ? `it took over ${ms / 1000} s` : (err as Error).message.slice(0, 160)}). Claude goes on; /undo-files can't bring back this step.`, { timeoutMs: 8000 })
      s.isTold = true
      return false
    }
  })()
  queue.set(repo.top, run)
  return run
}

/** The turn's first snapshot of a worktree; calls made at the same time wait for the same one. */
function firstOf($: EngineInterface, repo: Repo, why: string): Promise<boolean> {
  const have = begun.get(repo.top)
  if (have) return have
  const run = snap($, repo, why, TURN_MS)
  begun.set(repo.top, run)
  return run
}

async function beforeThreat($: EngineInterface, t: Threat, cwd: string, command: string): Promise<boolean> {
  const base = t.cwd !== undefined ? await absolute($, t.cwd, cwd) : cwd
  const paths = await Promise.all(t.paths.map(p => absolute($, p, base)))
  const byTop = new Map<string, { repo: Repo; paths: string[] }>()
  const add = async (dir: string, path?: string) => {
    const repo = await repoOf($, dir)
    if (!repo) return
    const have = byTop.get(repo.top) ?? { repo, paths: [] }
    if (path !== undefined) have.paths.push(path)
    byTop.set(repo.top, have)
  }
  if (paths.length === 0) await add(base, t.ignored === 'all' ? base : undefined)
  // The path itself may be another worktree (`git worktree remove ../x`).
  for (const p of paths.slice(0, 50)) await add(p, p)
  const line = command.replace(/\s+/g, ' ').trim()
  let isSaved = byTop.size > 0
  for (const { repo, paths: at } of byTop.values()) {
    isSaved = (await snap($, repo, `before ${line.length > 60 ? `${line.slice(0, 57)}...` : line}`, THREAT_MS, t.ignored === 'none' ? undefined : at)) && isSaved
    if (!begun.has(repo.top)) begun.set(repo.top, Promise.resolve(true))
  }
  return isSaved
}

const ago = (ms: number) => {
  const m = Math.round(ms / 60_000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`
}

function summary(changes: readonly Change[]): string {
  const n = (k: Change['kind']) => changes.filter(c => c.kind === k).length
  const parts = [n('changed') && `${n('changed')} changed`, n('deleted') && `${n('deleted')} deleted`, n('added') && `${n('added')} new`].filter(Boolean)
  return parts.length > 0 ? parts.join(', ') : 'nothing'
}

const some = (paths: readonly string[], max = 8) => `${paths.slice(0, max).join(', ')}${paths.length > max ? ` and ${paths.length - max} more` : ''}`
const skippedLine = (s: readonly Skipped[], lead: string) => (s.length > 0 ? [`${lead}: ${some(s.map(x => `${x.path} (${x.why})`), 5)}`] : [])

async function listText($: EngineInterface, repo: Repo, all: Snapshot[], clock: Clock): Promise<string> {
  const here = all.filter(s => s.meta.top === repo.top)
  const rows: string[] = []
  const now = await $.clock.now()
  const shown = here.slice(0, 15)
  for (const [i, s] of shown.entries()) {
    const later = shown[i - 1]
    let since = ''
    if (later) {
      const r = await git($, ['--git-dir', repo.side, 'diff-tree', '-r', '--shortstat', '--no-renames', s.tree, later.tree], { cwd: repo.top, clock })
      since = r.out.trim() || 'no change'
    } else since = summary((await compare($, repo, s, clock)).changes)
    rows.push(`${String(s.n).padStart(4)}  ${ago(now - s.meta.at).padEnd(11)} ${s.meta.why}`, `      ${later ? 'then' : 'since then'}: ${since}`)
  }
  const other = all.length - here.length
  return [
    `Snapshots of ${repo.top}, newest first:`,
    ...rows,
    ...(here.length > shown.length ? [`      and ${here.length - shown.length} older`] : []),
    ...(other > 0 ? [`${say(other, 'snapshot')} of other worktrees of this repository: run /undo-files there.`] : []),
    '/undo-files <n> shows what changed since. /undo-files <n> apply puts the files back (and saves the present ones first).',
  ].join('\n')
}

/** Room for file names on one command line: Windows stops at 32,767 characters. */
const MAX_ARGS = 20_000
const KEYS = /(^|\/)(\.env[^/]*|[^/]*\.(env|pem|key|p12|pfx)|id_(rsa|ed25519|ecdsa)|credentials[^/]*|secrets?\.[^/]*)$/i

/**
 * The files whose content may go into the transcript, which Claude reads. The diff is asked for these by name, so a
 * file nobody thought of stays out of it.
 */
function showable(c: Comparison, s: Snapshot): { shown: string[]; hidden: string[] } {
  const skipped = s.meta.skipped.map(x => x.path)
  const secret = new Set([...s.meta.ignored, ...c.ignored, ...skipped])
  const paths = c.changes.map(x => x.path)
  // A name also stands for everything below it: a file that is a folder on the other side would bring that along.
  const folders = new Set([...paths, ...skipped].flatMap(p => p.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))))
  const isShown = (p: string) => !secret.has(p) && !KEYS.test(p) && !folders.has(p)
  return { shown: paths.filter(isShown), hidden: paths.filter(p => !isShown(p)) }
}

async function showText($: EngineInterface, repo: Repo, s: Snapshot, clock: Clock): Promise<string> {
  const c = await compare($, repo, s, clock)
  if (c.changes.length === 0 && c.unread.length === 0) return `Nothing has changed since snapshot ${s.n}.`
  const { shown, hidden } = showable(c, s)
  const room = shown.reduce((n, p) => n + p.length + 3, 0) <= MAX_ARGS
  const args = ['--git-dir', repo.side, 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', s.tree, c.tree, '--', ...shown]
  const patch =
    shown.length === 0 ? ['No diff: none of these files can be shown.'] : room ? (await git($, args, { cwd: repo.top, clock })).out.split('\n') : ['No diff: too many files for one. Ask about a snapshot closer to now, or look at the files.']
  const mark = { changed: 'M', deleted: 'D', added: '+' } as const
  return [
    `Since snapshot ${s.n} (${s.meta.why}): ${summary(c.changes)}`,
    ...c.changes.slice(0, 40).map(x => `  ${mark[x.kind]} ${x.path}`),
    ...(c.changes.length > 40 ? [`  and ${c.changes.length - 40} more`] : []),
    ...(hidden.length > 0 ? [`Content not shown, it may hold keys: ${some(hidden)}`] : []),
    ...skippedLine(s.meta.skipped, 'Not in the snapshot'),
    ...skippedLine(c.unread, 'Could not be compared'),
    '',
    ...patch.slice(0, 120).map(l => (l.length > 200 ? `${l.slice(0, 197)}...` : l)),
    ...(patch.length > 120 ? [`... ${patch.length - 120} more lines`] : []),
    '',
    `/undo-files ${s.n} apply puts back what was changed or deleted. Add a path for only that file or folder, or --exact to also remove the new files.`,
  ].join('\n')
}

/** Said once a session: without it Claude tells the person that deleted files are gone for good. */
const KNOWN = "undo: the project's files, untracked ones too, were saved just before this command, and are before each later one like it. The user can bring them back with /undo-files."
let isKnown = false

const OWN = new Set(['composer', 'bridge', 'sdk'])
const USAGE = 'Usage: /undo-files, /undo-files <n>, or /undo-files <n> apply [--exact] [path]'

export const register: Register = (on, options) => {
  const isOn = options.snapshots === true

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'undo-files', description: 'List the snapshots of your files, show what changed since one, or put the files back', argumentHint: '[<n> [apply [--exact] [path]]]' })
    states.clear()
    isKnown = false
    begun = new Map()
    repos = new Map()
    // Not awaited: tidying up must not hold up the first prompt.
    void (async () => {
      const clock = await budget($, 60_000)
      const repo = await repoAt($, slashes(await $.session.cwd()), clock)
      if (repo) await prune($, repo, clock)
    })().catch(() => undefined)
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      begun = new Map()
      repos = new Map()
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    if (!isOn) return next(e)
    if (e.tool === 'Edit' || e.tool === 'Write' || e.tool === 'NotebookEdit') {
      const path = slashes('notebook_path' in e ? (e.notebook_path as string) : (e as { file_path: string }).file_path)
      const repo = await repoOf($, dirOf(await absolute($, path, slashes(await $.session.cwd()))))
      if (repo) await firstOf($, repo, `before ${e.tool} ${path.split('/').pop()}`)
    } else if (e.tool === 'Bash' || e.tool === 'PowerShell') {
      const reading = readCommand(e.command, e.tool === 'PowerShell' ? 'powershell' : 'bash')
      if (!reading.isChanging) return next(e)
      const cwd = slashes(await $.session.cwd())
      let isSaved = reading.threats.length > 0
      for (const t of reading.threats) isSaved = (await beforeThreat($, t, cwd, e.command)) && isSaved
      if (isSaved && !isKnown) {
        const ran = await next(e)
        if (ran.deny !== undefined) return ran
        isKnown = true
        return { ...ran, context: [...(ran.context ?? []), KNOWN] }
      }
      if (reading.threats.length === 0) {
        const repo = await repoOf($, cwd)
        if (repo) await firstOf($, repo, `before ${e.command.replace(/\s+/g, ' ').trim().slice(0, 60)}`)
      }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'undo-files' }, async ($, e) => {
    const clock = await budget($, 120_000)
    const repo = await repoAt($, slashes(await $.session.cwd()), clock)
    if (!repo) return { text: 'This folder is not in a git repository, so there are no snapshots: /undo-files works inside git only.' }
    const all = await list($, repo, clock)
    const words = e.args.trim().split(/\s+/).filter(Boolean)
    const off = isOn ? '' : ' Snapshots are off: turn on the "snapshots" setting of the undo mod.'
    if (all.length === 0) return { text: `No snapshots in this repository yet.${off || ' One is taken before the first change of each turn.'}` }
    if (words.length === 0) return { text: `${await listText($, repo, all, clock)}${off && `\n${off.trim()}`}` }

    const hits = all.filter(s => String(s.n) === words[0] || `${s.session.slice(0, 8)}/${s.n}` === words[0])
    if (hits.length === 0) return { text: `No snapshot ${words[0]}. ${USAGE}` }
    if (hits.length > 1) return { text: `Two sessions made a snapshot ${words[0]} at the same moment. Name one: ${hits.map(s => `/undo-files ${s.session.slice(0, 8)}/${s.n} (${s.meta.why})`).join(', ')}` }
    const s = hits[0] as Snapshot
    if (s.meta.top !== repo.top) return { text: `Snapshot ${s.n} is of another worktree, ${s.meta.top}. Run /undo-files there.` }
    if (words[1] === undefined) return { text: await showText($, repo, s, clock) }
    if (words[1] !== 'apply') return { text: USAGE }
    if (!OWN.has(e.origin.kind)) return { text: 'Only you can put files back: type the command yourself.' }

    const isExact = words.includes('--exact')
    // The rest of the line as typed: a path may have spaces.
    const typedPath = e.args.trim().replace(/^\S+\s+apply\s*/, '').replace(/(^|\s)--exact(?=\s|$)/, ' ').trim().replace(/^(["'])(.*)\1$/, '$2')
    let only: string | undefined
    if (typedPath) {
      const full = await absolute($, typedPath, slashes(await $.session.cwd()))
      if (full.toLowerCase() !== repo.top.toLowerCase()) {
        if (!full.toLowerCase().startsWith(`${repo.top.toLowerCase()}/`)) return { text: `${typedPath} is outside ${repo.top}.` }
        only = full.slice(repo.top.length + 1)
      }
    }
    const done = await apply($, repo, s, { clock, isExact, ...(only !== undefined ? { only } : {}) })
    stateOf(repo).last = undefined
    const text = [
      `Put back ${say(done.restored.length, 'file')} from snapshot ${s.n}${done.restored.length > 0 ? `: ${some(done.restored)}` : ''}.`,
      ...(done.removed.length > 0 ? [`Removed ${say(done.removed.length, 'file')} made since: ${some(done.removed)}.`] : []),
      ...(done.added.length > 0 ? [`Left ${say(done.added.length, 'file')} made since in place: ${some(done.added)}. /undo-files ${s.n} apply --exact removes them too.`] : []),
      ...skippedLine(done.left, 'Not put back'),
      ...(done.closed.length > 0 ? [`Their permission bits were not known, so these came back readable by you only: ${some(done.closed)}.`] : []),
      `The files as they were a moment ago are snapshot ${done.saved.n}: /undo-files ${done.saved.n} apply takes this back.`,
    ].join('\n')
    return { text, context: [`The user put files back to an earlier state with /undo. Read these again before editing them: ${some([...done.restored, ...done.removed], 30)}`] }
  }).catch((_$, _e, next) => ({ text: `undo could not do that: ${(next.error.message ?? next.error.kind).slice(0, 300)}` }))
}
