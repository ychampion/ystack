// Comparing a snapshot with the files now, and putting files back. The present state is always saved first, and
// nothing is overwritten that this save doesn't hold.

import type { EngineInterface } from 'claude-code'

import { hashes, isWindowsPath, lfsContent, noFilters } from './content.ts'
import { besideEnv, ensureSide, git, must, nul, sideArgs, split0, type Clock, type Repo } from './git.ts'
import { buildTree, linkAbove, scratch, take, type Skipped, type Snapshot } from './snapshot.ts'

export type Change = { path: string; kind: 'changed' | 'deleted' | 'added'; mode: string; oid: string; now: string }
export type Comparison = { changes: Change[]; tree: string; unread: Skipped[]; /** compared although git ignores them now */ ignored: string[] }

/** The mode of a submodule's entry. */
const GITLINK = '160000'

async function diffTrees($: EngineInterface, repo: Repo, snap: Snapshot, tree: string, clock: Clock): Promise<Change[]> {
  const out = await must($, [...sideArgs(repo), 'diff-tree', '-r', '-z', '--raw', '--no-renames', '--no-abbrev', snap.tree, tree], { cwd: repo.top, clock })
  const words = out.split('\0')
  const left = new Set(snap.meta.skipped.map(s => s.path))
  const isWindows = /^[A-Za-z]:/.test(repo.top)
  const found: Change[] = []
  for (let i = 0; i + 1 < words.length; i += 2) {
    const m = /^:(\d+) (\d+) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])/.exec(words[i] as string)
    const path = words[i + 1] as string
    if (!m || left.has(path)) continue
    if (isWindows && m[3] === m[4] && m[5] === 'M') continue // only the mode, which Windows doesn't have
    const kind = m[5] === 'A' ? 'added' : m[5] === 'D' ? 'deleted' : 'changed'
    found.push({ path, kind, mode: (kind === 'added' ? m[2] : m[1]) as string, oid: m[3] as string, now: m[4] as string })
  }
  return settle($, repo, snap, found, clock)
}

/**
 * Drops files that only look changed: the snapshot has the form git stores (LF, an LFS pointer) and the file now
 * was read raw, because its time stamp moved.
 */
async function settle($: EngineInterface, repo: Repo, snap: Snapshot, changes: Change[], clock: Clock): Promise<Change[]> {
  const isRaw = new Set(snap.meta.raw)
  const unsure = changes.filter(c => c.kind === 'changed' && c.mode.startsWith('100') && !isRaw.has(c.path))
  if (unsure.length === 0) return changes
  const { env } = await noFilters($, repo, clock)
  const lfs = await lfsContent($, repo, unsure.map(c => c.oid), clock)
  const [converted, stored] = await Promise.all([hashes($, repo, env, unsure.map(c => c.path), false, clock), hashes($, repo, env, unsure.map(c => lfs.get(c.oid)?.path ?? c.path), true, clock)])
  const same = new Set(unsure.filter((c, i) => converted[i] === c.oid || (lfs.has(c.oid) && stored[i] === c.now)).map(c => c.path))
  return changes.filter(c => !same.has(c.path))
}

/** Files the snapshot holds that are on disk but that git doesn't list now (ignored since): they need saving and comparing too. */
async function unlisted($: EngineInterface, repo: Repo, changes: readonly Change[]): Promise<string[]> {
  const gone = changes.filter(c => c.kind === 'deleted' && c.mode !== GITLINK)
  const stats = await Promise.all(gone.map(c => $.fs.stat(`${repo.top}/${c.path}`).catch(() => undefined)))
  return gone.filter((_, i) => stats[i] !== undefined && (stats[i]?.isLink || stats[i]?.kind === 'file')).map(c => c.path)
}

/** What changed between the snapshot and now. */
export async function compare($: EngineInterface, repo: Repo, snap: Snapshot, clock: Clock): Promise<Comparison> {
  await ensureSide($, repo, clock)
  const init = { clock, forced: snap.meta.raw }
  let now = await buildTree($, repo, init)
  let changes = await diffTrees($, repo, snap, now.tree, clock)
  const extras = await unlisted($, repo, changes)
  if (extras.length > 0) {
    now = await buildTree($, repo, { ...init, extras })
    changes = await diffTrees($, repo, snap, now.tree, clock)
  }
  return { changes, tree: now.tree, ignored: extras, unread: await unread($, repo, snap, now.skipped, clock) }
}

/** Files the snapshot holds whose present content is too big or locked, so they can't be compared or saved. */
async function unread($: EngineInterface, repo: Repo, snap: Snapshot, skipped: readonly Skipped[], clock: Clock): Promise<Skipped[]> {
  const were = new Set(snap.meta.skipped.map(s => s.path))
  const now = skipped.filter(s => !were.has(s.path) && !s.path.endsWith('/'))
  if (now.length === 0) return []
  const held = new Set(split0(await must($, [...sideArgs(repo), 'ls-tree', '-r', '-z', '--name-only', '--full-tree', snap.tree, '--', ...now.slice(0, 200).map(s => s.path)], { cwd: repo.top, clock })))
  return now.filter(s => held.has(s.path))
}

export type Applied = { saved: Snapshot; restored: string[]; removed: string[]; added: string[]; left: Skipped[]; /** files that came back readable by their owner only, their own bits being unknown */ closed: string[] }

const inside = (path: string, only: string | undefined) => only === undefined || path === only || path.startsWith(`${only}/`)

/**
 * Puts the snapshot's files back. Files made since stay unless `isExact`. The index, HEAD and branches are not touched.
 */
export async function apply($: EngineInterface, repo: Repo, snap: Snapshot, init: { clock: Clock; isExact: boolean; only?: string }): Promise<Applied> {
  const { clock } = init
  const first = await compare($, repo, snap, clock)
  const extras = await unlistedNow($, repo, snap, first)
  const saved = await take($, repo, { clock, forced: snap.meta.raw, extras, why: `before /undo-files ${snap.n} apply` })
  if (!saved) throw new Error('the present state could not be saved, so nothing was changed')
  const unsaved = new Set(saved.meta.skipped.map(s => s.path))
  const changes = (await diffTrees($, repo, snap, saved.tree, clock)).filter(c => inside(c.path, init.only))
  const added = changes.filter(c => c.kind === 'added')
  const left: Skipped[] = first.unread.filter(s => inside(s.path, init.only)).map(s => ({ path: s.path, why: `${s.why}, so its present content can't be saved first` }))
  const wanted: Change[] = []
  const isSaved = new Set(added.map(c => c.path))
  for (const c of changes) {
    if (c.kind === 'added') continue
    if (c.mode === GITLINK) left.push({ path: c.path, why: 'a submodule: check out the commit you want inside it' })
    else if (unsaved.has(c.path)) continue // already named in `left`
    else {
      const block = await blockedBy($, repo, c.path, isSaved)
      if (block) left.push({ path: c.path, why: block })
      else wanted.push(c)
    }
  }
  const refused = wanted.length > 0 ? await write($, repo, snap, wanted, clock) : []
  left.push(...refused)

  const removed: string[] = []
  if (init.isExact)
    for (const c of added) {
      if (c.mode === GITLINK) continue
      const link = await linkAbove($, repo, c.path)
      if (link !== undefined) {
        left.push({ path: c.path, why: `${link} is a link to another place` })
        continue
      }
      const isGone = await $.fs.remove(`${repo.top}/${c.path}`).then(() => true, () => false)
      if (isGone) removed.push(c.path)
      else left.push({ path: c.path, why: 'could not be removed' })
      // Folders that are empty now go too; remove refuses one that isn't.
      for (let d = c.path; isGone && d.includes('/'); ) {
        d = d.slice(0, d.lastIndexOf('/'))
        if (!(await $.fs.remove(`${repo.top}/${d}`).then(() => true, () => false))) break
      }
    }

  // Look again rather than trust exit codes: a file another program holds open stays as it was.
  const after = new Set((await compare($, repo, snap, clock)).changes.map(c => c.path))
  const failed = wanted.filter(c => after.has(c.path) && !refused.some(p => p.path === c.path))
  left.push(...failed.map(c => ({ path: c.path, why: 'could not be written (is a program using it?)' })))
  const restored = wanted.filter(c => !after.has(c.path)).map(c => c.path)
  const closed = snap.meta.isModeUnknown ? restored.filter(p => !snap.meta.raw.includes(p) || snap.meta.modes[p] === '600') : []
  return { saved, restored, removed, added: added.map(c => c.path).filter(p => !removed.includes(p)), left, closed }
}

/** Ignored files on disk that the restore would overwrite. */
async function unlistedNow($: EngineInterface, repo: Repo, snap: Snapshot, seen: Comparison): Promise<string[]> {
  const named = [...snap.meta.ignored, ...seen.changes.filter(c => c.kind === 'changed').map(c => c.path)]
  const stats = await Promise.all(named.map(p => $.fs.stat(`${repo.top}/${p}`).catch(() => undefined)))
  return [...new Set(named.filter((_, i) => stats[i] !== undefined && (stats[i]?.isLink || stats[i]?.kind === 'file')))]
}

/** A folder where the file should go, or a file git didn't save where a folder should go. */
async function blockedBy($: EngineInterface, repo: Repo, path: string, isSaved: ReadonlySet<string>): Promise<string | undefined> {
  const here = await $.fs.stat(`${repo.top}/${path}`).catch(() => undefined)
  if (here?.kind === 'dir' && !here.isLink) return 'a folder stands in its place now'
  const parts = path.split('/')
  for (let i = 1; i < parts.length; i++) {
    const dir = parts.slice(0, i).join('/')
    const s = await $.fs.stat(`${repo.top}/${dir}`).catch(() => undefined)
    if (s === undefined) return undefined
    // git on Windows follows a junction, so there a link is never cleared away.
    if (((s.isLink || s.kind !== 'dir') && !isSaved.has(dir)) || (s.isLink && isWindowsPath(repo.top))) return `${dir} is ${s.isLink ? 'a link' : 'a file'} now`
  }
  return undefined
}

/**
 * Writes these files from the snapshot. Links and files as git has them are checked out by git. A raw or LFS file is
 * first laid out in the side repository, which only its owner can open, given its permission bits there, and then
 * moved into place: it is never on show with wider permissions, or half written.
 */
async function write($: EngineInterface, repo: Repo, snap: Snapshot, wanted: Change[], clock: Clock): Promise<Skipped[]> {
  const index = await scratch($, repo, 'index')
  const out = await scratch($, repo, 'out')
  const filters = await noFilters($, repo, clock)
  const env = { ...besideEnv(repo, index), ...filters.env }
  const cwd = repo.top
  const isRaw = new Set(snap.meta.raw)
  const lfs = await lfsContent($, repo, wanted.filter(c => !isRaw.has(c.path) && c.mode.startsWith('100')).map(c => c.oid), clock)
  const refused: Skipped[] = []
  for (const c of wanted) {
    const at = isRaw.has(c.path) ? undefined : lfs.get(c.oid)
    if (!at || (await $.fs.stat(at.path).catch(() => undefined))?.size === at.size) continue
    lfs.delete(c.oid)
    refused.push({ path: c.path, why: 'only its LFS pointer: the content is not on this machine, `git lfs pull` fetches it' })
  }
  const staged = wanted.filter(c => isRaw.has(c.path) || lfs.has(c.oid))
  const plain = wanted.filter(c => !staged.includes(c))
  try {
    // Where the folder is gone, or a link or file stands in the way, git first puts an empty file there: it clears the way safely.
    const stats = await Promise.all(staged.map(c => $.fs.stat(`${repo.top}/${c.path}`).catch(() => undefined)))
    // A file seen through a linked folder is another place's file: here it is missing.
    const beyond = await Promise.all(staged.map(c => linkAbove($, repo, c.path)))
    const missing = staged.filter((_, i) => stats[i] === undefined || stats[i]?.isLink || beyond[i] !== undefined)
    const empty = missing.length > 0 ? (await must($, ['hash-object', '-w', '--stdin'], { cwd, env, stdin: '', clock })).trim() : ''
    const direct = [...plain.map(c => ({ ...c })), ...missing.map(c => ({ ...c, oid: empty }))]
    if (direct.length > 0) {
      await must($, ['update-index', '--add', '-z', '--index-info'], { cwd, env, stdin: nul(direct.map(c => `${c.mode} ${c.oid}\t${c.path}`)), clock })
      await git($, ['checkout-index', '-f', '-z', '--stdin'], { cwd, env, stdin: nul(direct.map(c => c.path)), clock, ...(snap.meta.isModeUnknown ? { isPrivate: true } : {}) })
      await $.fs.remove(index).catch(() => undefined)
    }
    const raw = staged.map((c, i) => ({ c, i })).filter(({ c }) => isRaw.has(c.path))
    if (raw.length > 0) {
      // Under plain numbers no attribute matches, so git writes the bytes as stored.
      const plainEnv = { GIT_INDEX_FILE: index, GIT_ATTR_NOSYSTEM: '1' }
      const side = ['--git-dir', repo.side, '--work-tree', repo.side, '-c', 'core.bare=false', '-c', 'core.autocrlf=false', '-c', 'core.attributesFile=/dev/null']
      await must($, [...side, 'update-index', '--add', '-z', '--index-info'], { cwd: repo.side, env: plainEnv, stdin: nul(raw.map(({ c, i }) => `${c.mode} ${c.oid}\t${i}`)), clock })
      await must($, [...side, 'checkout-index', '-f', '-a', `--prefix=${out.slice(repo.side.length + 1)}/`], { cwd: repo.side, env: plainEnv, clock })
    }
    if (lfs.size > 0) await $.fs.write(`${out}/made`, '') // makes the folder when there was nothing raw
    for (const [i, c] of staged.entries()) if (!isRaw.has(c.path)) await $.fs.copy(lfs.get(c.oid)?.path as string, `${out}/${i}`)
    if (!isWindowsPath(repo.top)) {
      const byMode = new Map<string, string[]>()
      for (const [i, c] of staged.entries()) {
        const x = c.mode === '100755'
        const mode = (Number.parseInt(snap.meta.modes[c.path] ?? (snap.meta.isModeUnknown && !isRaw.has(c.path) ? '600' : x ? '755' : '644'), 8) | (x ? 0o100 : 0)).toString(8)
        byMode.set(mode, [...(byMode.get(mode) ?? []), String(i)])
      }
      for (const [mode, names] of byMode) await $.process.run(['chmod', mode, ...names], { cwd: out })
    }
    for (const [i, c] of staged.entries()) {
      // Looked at again at the last moment: moving a file through a link would overwrite one outside the project.
      const link = await linkAbove($, repo, c.path)
      if (link !== undefined) refused.push({ path: c.path, why: `${link} is a link to another place` })
      else await $.fs.rename(`${out}/${i}`, `${repo.top}/${c.path}`).catch(() => undefined)
    }
    return refused
  } finally {
    await $.fs.remove(index).catch(() => undefined)
    for (const name of ['made', ...staged.keys()]) await $.fs.remove(`${out}/${name}`).catch(() => undefined)
    await $.fs.remove(out).catch(() => undefined)
  }
}
