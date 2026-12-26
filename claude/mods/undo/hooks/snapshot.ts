// Taking a snapshot: a tree of the project's files as they are on disk, and a ref in the side repository.
//
// Unchanged tracked files are taken from the index as they are (that is what makes it fast). A changed, new or
// named ignored file is stored byte for byte, without the conversions git would make (CRLF, LFS, encryption), and
// its path is remembered in `raw`, so putting it back skips them too.

import type { EngineInterface } from 'claude-code'

import { filtered, hashes, isWindowsPath, modesOf, noFilters, privateFiles } from './content.ts'
import { besideEnv, ensureSide, git, must, nul, sideArgs, split0, type Clock, type Repo } from './git.ts'

export type Skipped = { path: string; why: string }
export type Meta = {
  v: 1
  at: number
  top: string
  why: string
  head?: string
  branch?: string
  /** Paths stored byte for byte; the others are as git has them. */
  raw: string[]
  /** Permission bits of raw files, where they are not the usual 644 or 755. */
  modes: Record<string, string>
  /** Some bits could not be read: files without an entry come back readable by their owner only. */
  isModeUnknown?: boolean
  /** Paths the snapshot doesn't hold, and why. */
  skipped: Skipped[]
  /** Ignored files it holds because a command named them. */
  ignored: string[]
}
export type Snapshot = { n: number; ref: string; commit: string; tree: string; session: string; meta: Meta }
export type Tree = { tree: string; raw: string[]; modes: Record<string, string>; skipped: Skipped[]; isModeUnknown?: boolean }

export const REFS = 'refs/ystack/undo'
export const MAX_FILE = 20 * 1024 * 1024
const MAX_TOTAL = 200 * 1024 * 1024
const MAX_FILES = 5000

let counter = 0
/** A name no other session, and no other snapshot of this one, uses. */
export async function scratch($: EngineInterface, repo: Repo, kind: string): Promise<string> {
  const id = (await $.session.id()).replace(/[^\w-]/g, '')
  return `${repo.side}/${kind}-${id}-${(await $.clock.now()).toString(36)}-${counter++}`
}

/** Mode and object of these paths in an index. */
async function entries($: EngineInterface, repo: Repo, env: Record<string, string>, paths: string[], clock: Clock) {
  const chars = paths.reduce((n, p) => n + p.length + 1, 0)
  const isFew = chars < 20_000
  const out = await must($, ['ls-files', '-s', '-z', '--full-name', ...(isFew ? ['--', ...paths] : [])], { cwd: repo.top, env, clock })
  const map = new Map<string, { mode: string; oid: string }>()
  for (const l of split0(out)) {
    const m = /^(\d+) ([0-9a-f]+) \d\t([\s\S]+)$/.exec(l)
    if (m) map.set(m[3] as string, { mode: m[1] as string, oid: m[2] as string })
  }
  return map
}

/** The first folder on the way to this path that is a link: what is seen beyond it belongs to another place. */
export async function linkAbove($: EngineInterface, repo: Repo, path: string): Promise<string | undefined> {
  const parts = path.split('/')
  for (let i = 1; i < parts.length; i++) {
    const dir = parts.slice(0, i).join('/')
    if ((await $.fs.stat(`${repo.top}/${dir}`).catch(() => undefined))?.isLink) return dir
  }
  return undefined
}

/** Files already stored, by path: hashing hundreds of changed files again each turn is what takes long on Windows. */
export type Cache = Map<string, { size: number; mtimeMs: number; oid: string; at: number }>
/** Under the hour after which `prune` may drop an object no snapshot holds. */
const CACHE_MS = 45 * 60_000

export type TreeInit = { clock: Clock; cache?: Cache; /** ignored files to take too */ extras?: readonly string[]; /** paths to store raw even if unchanged */ forced?: readonly string[] }

/** The files on disk as a tree. Reads the project's index through a copy; writes only to the side repository. */
export async function buildTree($: EngineInterface, repo: Repo, init: TreeInit): Promise<Tree> {
  const { clock } = init
  const index = await scratch($, repo, 'index')
  try {
    // A copy keeps the modification time, which git needs to tell which entries it must read again.
    const copied = $.fs.stat(`${repo.gitDir}/index`).then(() => true, () => false).then(is => (is ? $.fs.copy(`${repo.gitDir}/index`, index) : undefined))
    const [filters, hidden] = await Promise.all([noFilters($, repo, clock), privateFiles($, repo, clock), copied])
    const env = { ...besideEnv(repo, index), ...filters.env }
    const [listed, unfiltered] = await Promise.all([
      must($, ['ls-files', '-z', '-m', '-o', '--exclude-standard', '--full-name'], { cwd: repo.top, env, clock }).then(split0),
      filtered($, repo, filters, env, clock),
    ])
    const all = [...new Set([...listed, ...(init.extras ?? [])])]
    const isListed = new Set(all)
    // Taken raw although unchanged, but only if git tracks them: `hidden` has ignored files too.
    const forced = [...new Set([...(init.forced ?? []), ...unfiltered, ...(hidden ?? [])])].filter(p => !isListed.has(p))
    if (all.length > MAX_FILES) throw new Error(`${all.length} changed or new files, more than ${MAX_FILES}`)

    const skipped: Skipped[] = all.filter(p => p.endsWith('/')).map(path => ({ path, why: 'a git repository of its own' }))
    const files = all.filter(p => !p.endsWith('/'))
    const isRegular = new Set<string>()
    let total = 0
    const stats = await Promise.all([...files, ...forced].map(p => $.fs.stat(`${repo.top}/${p}`).catch(() => undefined)))
    let todo = files.filter((path, i) => {
      const s = stats[i]
      if (s === undefined || s.isLink || s.kind !== 'file') return true // deleted, a link, or a submodule
      if (s.size > MAX_FILE || total + s.size > MAX_TOTAL) {
        skipped.push({ path, why: `${Math.round(s.size / 1048576)} MB, too big` })
        return false
      }
      total += s.size
      isRegular.add(path)
      return true
    })
    forced.forEach((p, i) => {
      const s = stats[files.length + i]
      if (s?.kind === 'file' && !s.isLink) isRegular.add(p)
    })

    // Windows has no modes to read from disk, so there the bytes are hashed once, below, instead of twice.
    const isWindows = isWindowsPath(repo.top)
    if (isWindows) todo = todo.filter(p => !isRegular.has(p))
    // A file git can't open (locked by a running program) is left out by name; the rest still counts.
    for (let tries = 0; todo.length > 0; tries++) {
      const r = await git($, ['update-index', '--add', '--remove', '--replace', '-z', '--stdin'], { cwd: repo.top, env, stdin: nul(todo), clock })
      if (r.ok) break
      const bad = /Unable to process path ([^\n]+)/.exec(r.err)?.[1]?.trim()
      if (tries >= 5 || bad === undefined || !todo.includes(bad)) throw new Error(r.err || 'git update-index failed')
      const link = await linkAbove($, repo, bad)
      const isOut = (p: string) => (link !== undefined ? p.startsWith(`${link}/`) : p === bad)
      if (link === undefined) skipped.push({ path: bad, why: 'could not be read' })
      // Its folder is a link now: what is seen there belongs to another place, and the file itself is gone.
      else await git($, ['update-index', '--force-remove', '-z', '--stdin'], { cwd: repo.top, env, stdin: nul(todo.filter(isOut)), clock })
      for (const p of todo.filter(isOut)) isRegular.delete(p)
      todo = todo.filter(p => !isOut(p))
    }

    let raw: string[] = []
    let modes: Record<string, string> = {}
    let isModeUnknown = hidden === undefined
    if (isRegular.size > 0) {
      const have = await entries($, repo, env, [...isRegular], clock)
      const regular = [...isRegular].filter(p => (have.get(p)?.mode ?? (isWindows && isListed.has(p) ? '100644' : '')).startsWith('100'))
      const sizes = new Map([...files, ...forced].map((p, i) => [p, stats[i]] as const))
      const at = await $.clock.now()
      const known = regular.map(p => {
        const c = init.cache?.get(p)
        const s = sizes.get(p)
        return c && s && c.size === s.size && c.mtimeMs === s.mtimeMs && at - c.at < CACHE_MS ? c.oid : undefined
      })
      const fresh = regular.filter((_, i) => known[i] === undefined)
      const [made, bits] = await Promise.all([hashes($, repo, env, fresh, true, clock, true), modesOf($, repo, regular, clock)])
      const byPath = new Map(fresh.map((p, i) => [p, made[i]] as const))
      const oids = regular.map((p, i) => known[i] ?? byPath.get(p))
      for (const [p, oid] of byPath) {
        const s = sizes.get(p)
        // One written in the last two seconds could change again within the same time stamp.
        if (oid && s && at - s.mtimeMs > 2000) init.cache?.set(p, { size: s.size, mtimeMs: s.mtimeMs, oid, at })
      }
      const lines: string[] = []
      regular.forEach((p, i) => {
        const e = have.get(p)
        if (!oids[i]) skipped.push({ path: p, why: 'could not be read' })
        else if (e?.oid !== oids[i]) lines.push(`${e?.mode ?? '100644'} ${oids[i]}\t${p}`)
      })
      // Also where git stores the same bytes: on the way out it might still turn LF into CRLF.
      raw = regular.filter((_, i) => oids[i])
      modes = bits ?? Object.fromEntries(raw.map(p => [p, '600']))
      isModeUnknown ||= bits === undefined
      if (lines.length > 0) await must($, ['update-index', '-z', '--index-info'], { cwd: repo.top, env, stdin: nul(lines), clock })
    }
    const tree = (await must($, ['write-tree', '--missing-ok'], { cwd: repo.top, env, clock })).trim()
    return { tree, raw, modes, skipped, ...(isModeUnknown ? { isModeUnknown } : {}) }
  } finally {
    await $.fs.remove(index).catch(() => undefined)
  }
}

const WHO = { GIT_AUTHOR_NAME: 'undo', GIT_AUTHOR_EMAIL: 'undo@localhost', GIT_COMMITTER_NAME: 'undo', GIT_COMMITTER_EMAIL: 'undo@localhost' }

export type TakeInit = TreeInit & { why: string; /** the tree of the last snapshot: the same again makes no new one */ last?: string }

/** Takes a snapshot. The ref is written last, so one cut short leaves nothing that looks like a snapshot. */
export async function take($: EngineInterface, repo: Repo, init: TakeInit): Promise<Snapshot | undefined> {
  const { clock } = init
  await ensureSide($, repo, clock)
  const cwd = repo.top
  const [t, head, refs] = await Promise.all([
    buildTree($, repo, init),
    git($, ['log', '-1', '--format=%h', '--no-show-signature'], { cwd, clock }),
    must($, [...sideArgs(repo), 'for-each-ref', '--format=%(refname)', REFS], { cwd, clock }),
  ])
  if (t.tree === init.last) return undefined
  const branch = (await $.fs.read(`${repo.gitDir}/HEAD`).catch(() => ''))?.toString().match(/^ref: refs\/heads\/(.+)/)?.[1]?.trim()
  const session = (await $.session.id()).replace(/[^\w-]/g, '') || 'session'
  const meta: Meta = { v: 1, at: await $.clock.now(), top: repo.top, why: init.why, ...(head.ok ? { head: head.out.trim() } : {}), ...(branch ? { branch } : {}), raw: t.raw, modes: t.modes, skipped: t.skipped, ...(t.isModeUnknown ? { isModeUnknown: true } : {}), ignored: [...(init.extras ?? [])] }
  const commit = (await must($, [...sideArgs(repo), 'commit-tree', t.tree, '-F', '-'], { cwd, env: WHO, stdin: `undo snapshot\n\n${JSON.stringify(meta)}\n`, clock })).trim()
  let n = refs.split(/\r?\n/).reduce((m, r) => Math.max(m, Number(r.split('/').pop()) || 0), 0)
  for (let tries = 0; tries < 5; tries++) {
    const ref = `${REFS}/${session}/${++n}`
    const r = await git($, [...sideArgs(repo), 'update-ref', ref, commit, '0'.repeat(commit.length)], { cwd, clock })
    if (r.ok) return { n, ref, commit, tree: t.tree, session, meta }
  }
  throw new Error('could not write the snapshot ref')
}

/** Every snapshot in this repository, newest first. */
export async function list($: EngineInterface, repo: Repo, clock: Clock): Promise<Snapshot[]> {
  const r = await git($, [...sideArgs(repo), 'for-each-ref', '--format=%(objectname) %(tree) %(refname) %(contents:body)%00', REFS], { cwd: repo.top, clock })
  const found: Snapshot[] = []
  for (const row of r.ok ? r.out.split('\0') : []) {
    const m = /^\s*([0-9a-f]+) ([0-9a-f]+) (\S+) ([\s\S]+)$/.exec(row)
    if (!m) continue
    const [session, n] = (m[3] as string).split('/').slice(-2) as [string, string]
    try {
      found.push({ commit: m[1] as string, tree: m[2] as string, ref: m[3] as string, session, n: Number(n), meta: JSON.parse(m[4] as string) as Meta })
    } catch {
      // not one of ours
    }
  }
  return found.sort((a, b) => b.meta.at - a.meta.at || b.n - a.n)
}

export const KEEP_MS = 7 * 24 * 3600_000

/** Drops snapshots older than 7 days, leftovers of interrupted ones, and objects nothing needs any more. */
export async function prune($: EngineInterface, repo: Repo, clock: Clock): Promise<number> {
  const now = await $.clock.now()
  const files = await $.fs.list(repo.side).catch(() => [])
  if (files.length === 0) return 0
  for (const f of files) {
    if (f.kind !== 'file' || !/^index-/.test(f.name)) continue
    const s = await $.fs.stat(`${repo.side}/${f.name}`).catch(() => undefined)
    if (s && now - s.mtimeMs > 3600_000) await $.fs.remove(`${repo.side}/${f.name}`).catch(() => undefined)
  }
  const old = (await list($, repo, clock)).filter(s => now - s.meta.at > KEEP_MS)
  if (old.length === 0) return 0
  await must($, [...sideArgs(repo), 'update-ref', '--stdin'], { cwd: repo.top, stdin: old.map(s => `delete ${s.ref} ${s.commit}\n`).join(''), clock })
  // An hour's grace: another session may be writing a snapshot right now.
  await git($, [...sideArgs(repo), 'prune', '--expire=1.hour.ago'], { cwd: repo.top, clock })
  return old.length
}
