// What git doesn't tell us about a file's content: filters, LFS and permission bits.

import type { EngineInterface } from 'claude-code'

import { git, must, sideArgs, split0, type Clock, type Repo } from './git.ts'

export const isWindowsPath = (p: string) => /^[A-Za-z]:/.test(p)

/** One line per path for `hash-object --stdin-paths`, which reads a leading quote as C quoting. */
export const quoted = (p: string) => (/^"|[\n\r]/.test(p) ? `"${p.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r')}"` : p)
const lines = (paths: readonly string[]) => paths.map(p => `${quoted(p)}\n`).join('')

export type Filters = { env: Record<string, string>; names: string[] }

/**
 * Filters are commands a repository's config names, and git runs them whenever it reads or writes a matching file.
 * A snapshot must not run code from a project, so every driver is emptied for our calls. Through the environment,
 * because a driver's name may hold characters `-c` can't carry.
 */
export async function noFilters($: EngineInterface, repo: Repo, clock: Clock): Promise<Filters> {
  const r = await git($, ['config', '--null', '--name-only', '--get-regexp', '^filter\\..*\\.(clean|smudge|process|required)$'], { cwd: repo.top, clock })
  // Exit 1 and nothing said: no filters. Anything else must not go on with them live.
  if (!r.ok && (r.out !== '' || r.err !== '')) throw new Error(`git config failed: ${r.err}`)
  const names = [...new Set(split0(r.out).map(k => k.slice('filter.'.length, k.lastIndexOf('.'))))]
  const pairs = names.flatMap(n => [[`filter.${n}.clean`, ''], [`filter.${n}.smudge`, ''], [`filter.${n}.process`, ''], [`filter.${n}.required`, 'false']] as const)
  const env: Record<string, string> = { GIT_CONFIG_COUNT: String(pairs.length) }
  pairs.forEach(([k, v], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = k
    env[`GIT_CONFIG_VALUE_${i}`] = v
  })
  return { env, names }
}

/**
 * Tracked files a filter other than LFS applies to. git holds only their filtered form, so they are always stored
 * raw. (An LFS file's real content is in the project's LFS store already.)
 */
export async function filtered($: EngineInterface, repo: Repo, f: Filters, env: Record<string, string>, clock: Clock): Promise<string[]> {
  if (f.names.every(n => n === 'lfs')) return []
  const args = ['ls-files', '-z', '--full-name', '--', '.', ':(exclude,attr:!filter)', ':(exclude,attr:-filter)', ':(exclude,attr:filter=lfs)']
  return split0(await must($, args, { cwd: repo.top, env: { ...env, GIT_LITERAL_PATHSPECS: '0' }, clock }))
}

const MANY = 5000

/**
 * Files not everyone may read, which must not come back readable; undefined when that can't be told.
 * None on Windows, which has no such bits.
 */
export async function privateFiles($: EngineInterface, repo: Repo, clock: Clock): Promise<string[] | undefined> {
  if (isWindowsPath(repo.top)) return []
  const left = await clock.left()
  const argv = ['find', '.', '(', '-name', '.git', '-o', '-name', 'node_modules', ')', '-prune', '-o', '-type', 'f', '!', '-perm', '-004', '-print0']
  const r = await $.process.run(argv, { cwd: repo.top, timeoutMs: Math.max(1, Math.ceil(left)) }).catch(() => undefined)
  const found = split0(r?.stdout ?? '').map(p => p.slice(2))
  // An exit code other than 0 means folders it could not look into.
  return r === undefined || r.exitCode !== 0 || r.isStdoutTruncated || found.length > MANY ? undefined : found
}

/** The permission bits of these files, as octal text, where not the usual ones; undefined when they can't be read. */
export async function modesOf($: EngineInterface, repo: Repo, files: readonly string[], clock: Clock): Promise<Record<string, string> | undefined> {
  if (isWindowsPath(repo.top) || files.length === 0) return {}
  const stdin = files.map(f => `./${f}\0`).join('')
  for (const how of [['-c', '%a'], ['-f', '%Lp']]) {
    const r = await $.process.run(['xargs', '-0', 'stat', ...how, '--'], { cwd: repo.top, stdin, timeoutMs: Math.max(1, Math.ceil(await clock.left())) }).catch(() => undefined)
    const got = r?.exitCode === 0 ? r.stdout.trim().split('\n') : []
    if (got.length !== files.length || !got.every(m => /^[0-7]{1,5}$/.test(m))) continue
    return Object.fromEntries(files.map((f, i) => [f, (Number.parseInt(got[i] as string, 8) & 0o777).toString(8)] as const).filter(([, m]) => m !== '644' && m !== '755'))
  }
  return undefined
}

export type Lfs = { path: string; size: number }

/** Which of these blobs are LFS pointers, and where the project's LFS store holds the content. */
export async function lfsContent($: EngineInterface, repo: Repo, oids: readonly string[], clock: Clock): Promise<Map<string, Lfs>> {
  const found = new Map<string, Lfs>()
  if (oids.length === 0) return found
  const stdin = (list: readonly string[]) => list.map(o => `${o}\n`).join('')
  const sizes = await must($, [...sideArgs(repo), 'cat-file', '--batch-check'], { cwd: repo.top, stdin: stdin([...new Set(oids)]), clock })
  const small = sizes.split('\n').flatMap(l => (/^([0-9a-f]+) blob (\d+)$/.exec(l) && Number(l.split(' ')[2]) < 1024 ? [l.split(' ')[0] as string] : []))
  if (small.length === 0) return found
  const text = await must($, [...sideArgs(repo), 'cat-file', '--batch'], { cwd: repo.top, stdin: stdin(small), clock })
  const pointer = /([0-9a-f]{40,64}) blob \d+\nversion https:\/\/git-lfs\.github\.com\/spec\/v1\n(?:ext-[^\n]*\n)*oid sha256:([0-9a-f]{64})\nsize (\d+)/g
  for (const m of text.matchAll(pointer)) {
    const id = m[2] as string
    found.set(m[1] as string, { path: `${repo.common}/lfs/objects/${id.slice(0, 2)}/${id.slice(2, 4)}/${id}`, size: Number(m[3]) })
  }
  return found
}

/** git's names for these files' bytes, `undefined` where one can't be read. `isRaw`: without line ending conversion. */
export async function hashes($: EngineInterface, repo: Repo, env: Record<string, string>, files: readonly string[], isRaw: boolean, clock: Clock, isStored = false): Promise<(string | undefined)[]> {
  const out: (string | undefined)[] = []
  // It stops at the first file it can't open (one a running program holds): note that one and go on after it.
  for (let tries = 0; out.length < files.length; tries++) {
    const r = await git($, ['hash-object', ...(isStored ? ['-w'] : []), ...(isRaw ? ['--no-filters'] : []), '--stdin-paths'], { cwd: repo.top, env, stdin: lines(files.slice(out.length)), clock })
    out.push(...r.out.split(/\r?\n/).filter(Boolean))
    if (r.ok) break
    if (tries >= 20) throw new Error(r.err || 'git hash-object failed')
    out.push(undefined)
  }
  return out
}
