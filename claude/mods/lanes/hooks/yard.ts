import type { EngineInterface } from 'claude-code'

import type { YardRow } from '../types'
import { type SessionRecord, baseName, isLive, normPath, sessionOf } from './lanes.ts'
import { findSh } from './shell.ts'

// /lanes yard: every worktree of the repo, and which can go. A worktree is offered only when everything in it exists
// elsewhere too. `git worktree remove` deletes ignored files without a word, so those are looked at one by one.

export type Tree = { path: string; head: string; branch?: string; isLocked: boolean; isMissing: boolean }

/** `git worktree list --porcelain`; the first is the main one. */
export function parseTrees(text: string): Tree[] {
  return text
    .replace(/\r/g, '')
    .split('\n\n')
    .flatMap(block => {
      const get = (k: string) => block.split('\n').find(l => l === k || l.startsWith(`${k} `))?.slice(k.length + 1)
      const path = get('worktree')
      if (!path || get('bare') !== undefined) return []
      const branch = get('branch')?.replace(/^refs\/heads\//, '')
      return [{ path, head: get('HEAD') ?? '', ...(branch ? { branch } : {}), isLocked: get('locked') !== undefined, isMissing: get('prunable') !== undefined }]
    })
}

/** Ignored things a build or an install makes again. Any other ignored file may be the only copy: .env, a database, notes. */
const REBUILT =
  /(^|\/)(node_modules|dist|build|out|target|\.next|\.nuxt|\.output|\.svelte-kit|\.astro|\.turbo|\.parcel-cache|\.vite|\.cache|\.gradle|\.angular|\.expo|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.tox|\.venv|venv|coverage|\.nyc_output|\.eslintcache|\.DS_Store|Thumbs\.db|\.env\.lane|next-env\.d\.ts|[^/]+\.(pyc|tsbuildinfo|egg-info))(\/|$)/i

export function parseStatus(status: string): { changed: number; isUntracked: boolean; kept: string[] } {
  let changed = 0
  let isUntracked = false
  const kept: string[] = []
  const parts = status.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i] as string
    if (p.length < 4) continue
    const file = p.slice(3)
    if (p.startsWith('!!')) {
      if (!REBUILT.test(file)) kept.push(file)
      continue
    }
    changed++
    if (p.startsWith('??')) isUntracked = true
    if (/[RC]/.test(p.slice(0, 2))) i++
  }
  return { changed, isUntracked, kept }
}

export type Facts = {
  isMain: boolean
  isHere: boolean
  isLocked: boolean
  isMissing: boolean
  inUse?: string
  /** undefined: git could not be read */
  status?: { changed: number; isUntracked: boolean; kept: string[] }
  /** commits no remote and no main branch has; undefined when unknown */
  unpushed?: number
  hasSubmodules: boolean
  holdsOther: boolean
}

/** Why a worktree must stay; empty when all of it exists elsewhere. */
export function reasons(f: Facts): string[] {
  const why: string[] = []
  if (f.isMain) why.push('the main folder')
  if (f.isHere) why.push('this session works here')
  if (f.inUse) why.push(`in use by ${f.inUse}`)
  if (f.isLocked) why.push('locked')
  if (f.isMissing) return why.length > 0 ? why : ['its folder is gone; git worktree prune tidies the entry']
  if (!f.status) why.push('git could not read it')
  else {
    if (f.status.changed > 0) why.push(`${f.status.changed} uncommitted${f.status.isUntracked ? ' or untracked' : ''} file${f.status.changed === 1 ? '' : 's'}`)
    if (f.status.kept.length > 0) why.push(`ignored files that may be the only copy: ${f.status.kept.slice(0, 4).join(', ')}${f.status.kept.length > 4 ? ` and ${f.status.kept.length - 4} more` : ''}`)
  }
  if (f.unpushed === undefined) why.push('its commits could not be checked')
  else if (f.unpushed > 0) why.push(`${f.unpushed} unpushed commit${f.unpushed === 1 ? '' : 's'}`)
  if (f.hasSubmodules) why.push('has submodules, which are not checked')
  if (f.holdsOther) why.push('another worktree lies inside it')
  return why
}

const inside = (path: string, dir: string) => normPath(path) === normPath(dir) || normPath(path).startsWith(`${normPath(dir)}/`)

type Git = { ok: boolean; out: string }
async function git($: EngineInterface, cwd: string, args: string[], timeoutMs = 20_000): Promise<Git> {
  // No fsmonitor: it would run a program the repo names, and start one per worktree.
  const r = await $.process.run(['git', '-c', 'core.fsmonitor=', '--no-optional-locks', ...args], { cwd, timeoutMs }).catch(() => undefined)
  return { ok: r?.exitCode === 0 && !r.isStdoutTruncated, out: r?.stdout ?? '' }
}

/** Folders open sessions sit in, from Claude Code's own list. One left behind by a crash only makes a worktree stay. */
async function sessionFolders($: EngineInterface, home: string): Promise<string[]> {
  const out: string[] = []
  for (const f of await $.fs.list(`${home}/.claude/sessions`).catch(() => [])) {
    if (!f.name.endsWith('.json')) continue
    const text = await $.fs.read(`${home}/.claude/sessions/${f.name}`).catch(() => undefined)
    try {
      const cwd = typeof text === 'string' ? (JSON.parse(text) as { cwd?: unknown }).cwd : undefined
      if (typeof cwd === 'string') out.push(cwd)
    } catch {
      // half written
    }
  }
  return out
}

async function mainBranch($: EngineInterface, cwd: string): Promise<string | undefined> {
  for (const ref of ['refs/remotes/origin/HEAD', 'refs/heads/main', 'refs/heads/master', 'refs/remotes/origin/main', 'refs/remotes/origin/master']) if ((await git($, cwd, ['rev-parse', '--verify', '-q', `${ref}^{commit}`])).ok) return ref
  return undefined
}

type Around = { here: string; trees: Tree[]; main?: string; lanes: readonly SessionRecord[]; open: string[]; now: number; me: string }

async function around($: EngineInterface, here: string, home: string, lanes: readonly SessionRecord[], me: string): Promise<Around | undefined> {
  const list = await git($, here, ['worktree', 'list', '--porcelain'])
  if (!list.ok) return undefined
  const main = await mainBranch($, here)
  return { here, trees: parseTrees(list.out), ...(main ? { main } : {}), lanes, open: await sessionFolders($, home), now: await $.clock.now(), me }
}

async function look($: EngineInterface, t: Tree, a: Around): Promise<YardRow> {
  const lane = a.lanes.find(r => isLive(r, a.now) && sessionOf(r.sessionId) !== a.me && inside(r.worktree, t.path))
  const isOpen = a.open.some(d => inside(d, t.path))
  const known = a.main ? ['--not', '--remotes', a.main] : ['--not', '--remotes']
  const [status, ahead, merged, when] = t.isMissing
    ? [undefined, undefined, undefined, undefined]
    : await Promise.all([
        git($, t.path, ['status', '--porcelain', '-z', '--ignored', '--untracked-files=normal'], 60_000),
        git($, t.path, ['rev-list', '--count', 'HEAD', ...known]),
        a.main ? git($, t.path, ['merge-base', '--is-ancestor', 'HEAD', a.main]) : undefined,
        git($, t.path, ['log', '-g', '-1', '--format=%gd', '--date=unix', 'HEAD']),
      ])
  const count = Number(ahead?.out.trim())
  const used = Number(/\{(\d+)\}/.exec(when?.out ?? '')?.[1])
  const why = reasons({
    isMain: normPath(t.path) === normPath(a.trees[0]?.path ?? ''),
    isHere: inside(a.here, t.path),
    isLocked: t.isLocked,
    isMissing: t.isMissing,
    ...(lane ? { inUse: `"${lane.label}"` } : isOpen ? { inUse: 'an open Claude session' } : {}),
    ...(status?.ok ? { status: parseStatus(status.out) } : {}),
    ...(ahead?.ok && Number.isFinite(count) ? { unpushed: count } : {}),
    hasSubmodules: await $.fs.exists(`${t.path}/.gitmodules`).catch(() => true),
    holdsOther: a.trees.some(o => o !== t && inside(o.path, t.path)),
  })
  return { path: t.path, branch: t.branch ?? `detached at ${t.head.slice(0, 8)}`, isMerged: merged?.ok === true, usedAt: used ? used * 1000 : 0, why }
}

/** Every worktree, oldest use first among those that can go, then the ones that must stay. */
export async function yard($: EngineInterface, here: string, home: string, lanes: readonly SessionRecord[], me: string): Promise<YardRow[] | undefined> {
  const a = await around($, here, home, lanes, me)
  if (!a) return undefined
  const rows: YardRow[] = []
  // Four at a time: each is a full git status.
  for (let i = 0; i < a.trees.length; i += 4) rows.push(...(await Promise.all(a.trees.slice(i, i + 4).map(t => look($, t, a)))))
  return rows.sort((x, y) => Number(x.why.length > 0) - Number(y.why.length > 0) || x.usedAt - y.usedAt)
}

/** Sizes, the slow part; a folder that takes too long stays without one. */
export async function sizes($: EngineInterface, paths: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  const s = await findSh($)
  if (!s) return out
  for (const p of paths) {
    const r = await $.process.run([s.sh, '-c', 'du -sk -- "$1" 2>/dev/null', 'du', p], { timeoutMs: 30_000 }).catch(() => undefined)
    const kb = Number(/^(\d+)/.exec(r?.stdout ?? '')?.[1])
    if (kb) out.set(p, kb * 1024)
  }
  return out
}

const RECYCLE =
  "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($env:LANES_PATH, 'OnlyErrorDialogs', 'SendToRecycleBin', 'ThrowException')"
/** macOS: ~/.Trash. Linux: gio, which knows each disk's trash. Exit 3: there is no trash to use. */
const TRASH = 'if [ "$(uname)" = Darwin ]; then mv -- "$1" "$HOME/.Trash/$(basename "$1") $(date +%Y-%m-%d-%H%M%S)"; elif command -v gio >/dev/null 2>&1; then gio trash -- "$1"; else exit 3; fi'

/** Removes one worktree, after looking at it again: work may have started in it since the list was drawn. */
export async function removeTree($: EngineInterface, path: string, here: string, home: string, lanes: readonly SessionRecord[], me: string): Promise<string> {
  const name = baseName(path)
  const a = await around($, here, home, lanes, me)
  const t = a?.trees.find(x => normPath(x.path) === normPath(path))
  if (!a || !t) return `${name}: not a worktree of this repo any more.`
  const { why, branch } = await look($, t, a)
  if (why.length > 0) return `${name}: kept (${why.join('; ')}).`

  const isWindows = (await $.env.get('OS')) === 'Windows_NT'
  const moved = await $.process
    .run(isWindows ? ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', RECYCLE] : ['sh', '-c', TRASH, 'trash', t.path], { cwd: a.here, timeoutMs: 120_000, ...(isWindows ? { env: { LANES_PATH: t.path.replace(/\//g, '\\') } } : {}) })
    .catch(() => undefined)
  const isGone = !(await $.fs.exists(t.path).catch(() => true))
  if (!isGone && moved?.exitCode !== 3) return `${name}: could not be moved to the ${isWindows ? 'Recycle Bin' : 'Trash'} (a program may still have a file in it open). Look at the folder before you use it again.`
  // Its folder is in the trash, or this machine has none: then git removes it, and without --force refuses if anything turned up.
  const r = await git($, a.here, ['worktree', 'remove', ...(isGone ? ['--force'] : []), t.path], 120_000)
  if (!r.ok) return isGone ? `${name}: moved to the trash, but git still lists it; git worktree prune tidies that.` : `${name}: git would not remove it.`
  return `${name}: ${isGone ? `moved to the ${isWindows ? 'Recycle Bin' : 'Trash'}` : 'deleted (this machine has no trash command)'}; ${t.branch ? `branch ${branch} is still there` : 'its commits are on a remote or the main branch'}.`
}

const size = (n: number | undefined) => (n === undefined ? '' : n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`)
const age = (at: number, now: number) => {
  if (at === 0) return 'last use unknown'
  const d = Math.floor((now - at) / 86_400_000)
  return d < 1 ? 'used today' : `used ${d} day${d === 1 ? '' : 's'} ago`
}
export const describeRow = (r: YardRow, now: number) => [size(r.size), age(r.usedAt, now), r.isMerged ? 'merged' : 'not merged'].filter(Boolean).join(', ')

export function yardText(rows: YardRow[], now: number, isMac: boolean): string {
  const free = rows.filter(r => r.why.length === 0)
  const lines = rows.map((r, i) => `${r.why.length === 0 ? `${i + 1}.` : '- '} ${baseName(r.path)} (${r.branch}): ${describeRow(r, now)}${r.why.length === 0 ? '' : `. Stays: ${r.why.join('; ')}`}`)
  return [
    `${rows.length} worktree${rows.length === 1 ? '' : 's'}, ${free.length} can go: all in ${free.length === 1 ? 'it' : 'them'} is pushed, merged or made by a build.`,
    ...lines,
    ...(free.length > 0 ? ['Tick them in the pane, or type /lanes yard remove 1 2. They go to the trash; branches stay.'] : []),
    ...(isMac ? ['macOS indexes every worktree: add their folder under System Settings, Spotlight, Search Privacy to save time and battery.'] : []),
  ].join('\n')
}
