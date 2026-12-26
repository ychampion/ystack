// Running git for snapshots. Nothing here writes to the project's own branches, index, HEAD, stash, reflogs
// or object store: new objects and refs go to a side repository in <git folder>/ystack-undo, which borrows the
// project's objects. So `git log --all` doesn't show snapshots and `git push --mirror` can't send them.

import type { EngineInterface } from 'claude-code'

export type Repo = { top: string; gitDir: string; common: string; side: string; objects: string; format: string }
export type Out = { ok: boolean; out: string; err: string; isCut: boolean }

export class TooSlow extends Error {}

/** One time budget shared by all the git calls of a snapshot. */
export type Clock = { left: () => Promise<number> }

export async function budget($: EngineInterface, ms: number): Promise<Clock> {
  const end = (await $.clock.now()) + ms
  return { left: async () => end - (await $.clock.now()) }
}

const SAFE = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.safecrlf=false', '-c', 'core.splitIndex=false', '-c', 'core.quotePath=false', '-c', 'core.longpaths=true', '-c', 'core.fsyncObjectFiles=false', '-c', 'core.fsync=none', '-c', 'core.looseCompression=1', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false']

/** `isPrivate`: files git writes are readable by their owner only from the start. */
export type RunInit = { isPrivate?: boolean; cwd: string; env?: Record<string, string>; stdin?: string; clock: Clock }

export async function git($: EngineInterface, args: readonly string[], init: RunInit): Promise<Out> {
  const left = await init.clock.left()
  if (left <= 0) throw new TooSlow()
  try {
    // No network either: in a partial clone a missing object would start a fetch.
    const env = { GIT_OPTIONAL_LOCKS: '0', GIT_LITERAL_PATHSPECS: '1', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none', LC_ALL: 'C', ...init.env }
    const argv = ['git', ...SAFE, ...args]
    const r = await $.process.run(init.isPrivate ? ['sh', '-c', 'umask 077; exec "$@"', 'sh', ...argv] : argv, { cwd: init.cwd, env, timeoutMs: Math.max(1, Math.ceil(left)), ...(init.stdin !== undefined ? { stdin: init.stdin } : {}) })
    return { ok: r.exitCode === 0, out: r.stdout, err: r.stderr.trim().slice(0, 300), isCut: r.isStdoutTruncated }
  } catch (err) {
    if ((await init.clock.left()) <= 0) throw new TooSlow()
    return { ok: false, out: '', err: String(err).slice(0, 300), isCut: false }
  }
}

export async function must($: EngineInterface, args: readonly string[], init: RunInit): Promise<string> {
  const r = await git($, args, init)
  if (!r.ok) throw new Error(`git ${args.find(a => !a.startsWith('-')) ?? ''} failed: ${r.err}`)
  if (r.isCut) throw new Error(`git ${args[0]} printed more than can be read`)
  return r.out
}

/** Which repository a folder is in; undefined outside git and in a bare one. */
export async function repoAt($: EngineInterface, dir: string, clock: Clock): Promise<Repo | undefined> {
  const r = await git($, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir', '--git-path', 'objects', '--show-object-format'], { cwd: dir, clock })
  const [top, gitDir, common, objects, format] = r.ok ? r.out.trim().split(/\r?\n/) : []
  if (!top || !gitDir || !common || !objects) return undefined
  return { top, gitDir, common, side: `${common}/ystack-undo`, objects, format: format || 'sha1' }
}

/**
 * The side repository, made on first use. It holds copies of untracked files, keys among them, so only its owner
 * may open it (0700, files 0600). Windows has no such bits: it takes the permissions of the .git folder around it.
 * A half-made one is made again: `git init` is safe to repeat.
 */
export async function ensureSide($: EngineInterface, repo: Repo, clock: Clock): Promise<void> {
  const link = `${repo.side}/objects/info/alternates`
  if ((await $.fs.read(link).catch(() => undefined)) === `${repo.objects}\n`) return
  await must($, ['init', '-q', '--bare', '--shared=0600', '--template=', ...(repo.format === 'sha1' ? [] : [`--object-format=${repo.format}`]), repo.side], { cwd: repo.top, clock })
  await $.fs.write(link, `${repo.objects}\n`)
}

/** git on the side repository: its refs, its objects. */
export const sideArgs = (repo: Repo) => ['--git-dir', repo.side]

/** git on the project, writing new objects to the side repository and using our own copy of the index. */
export const besideEnv = (repo: Repo, index: string): Record<string, string> => ({ GIT_INDEX_FILE: index, GIT_OBJECT_DIRECTORY: `${repo.side}/objects` })

export const nul = (paths: readonly string[]) => paths.map(p => `${p}\0`).join('')
export const split0 = (s: string) => s.split('\0').filter(Boolean)
