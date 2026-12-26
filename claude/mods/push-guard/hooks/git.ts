import type { EngineInterface } from 'claude-code'

import type { Base } from './rules.ts'

// Runs git where the command being checked would run it.

/** Where the command runs: the session's directory, the user's home, and whether paths are Windows ones. */
export type Where = { cwd: string; home?: string; windows: boolean }

const slashes = (p: string) => p.replace(/\\/g, '/')
const isAbs = (p: string) => p.startsWith('/') || /^[A-Za-z]:/.test(p)

/** `~/x`, Git Bash `/c/x` and relative paths as absolute ones git can be started in; undefined if it can't be told. */
function resolveDir(p: string, w: Where): string | undefined {
  let s = slashes(p)
  if (s === '~' || s.startsWith('~/')) {
    if (!w.home) return undefined
    s = slashes(w.home).replace(/\/+$/, '') + s.slice(1)
  }
  if (w.windows) {
    const m = /^\/(?:cygdrive\/|mnt\/)?([a-zA-Z])(?:\/(.*))?$/.exec(s)
    if (m) s = `${(m[1] as string).toUpperCase()}:/${m[2] ?? ''}`
  }
  if (!isAbs(s)) s = `${slashes(w.cwd).replace(/\/+$/, '')}/${s}`
  return s
}

/** The base with its directory and `-C` / `--git-dir` / `--work-tree` paths made absolute, or marked unknown. */
export function locate(base: Base, w: Where): Base {
  if (base.cwdUnknown) return base
  const unknown: Base = { replay: base.replay, cwdUnknown: true }
  const cwd = base.cwd !== undefined ? resolveDir(base.cwd, w) : undefined
  if (base.cwd !== undefined && cwd === undefined) return unknown
  const replay: string[] = []
  for (let i = 0; i < base.replay.length; i++) {
    const a = base.replay[i] as string
    const eq = /^(--git-dir|--work-tree)=(.*)$/.exec(a)
    const value = eq ? (eq[2] as string) : i > 0 && ['-C', '--git-dir', '--work-tree'].includes(base.replay[i - 1] as string) ? a : undefined
    // Relative paths stay relative: git reads them against the directory it runs in.
    const fix = value !== undefined && (value.startsWith('~') || /^\/[a-zA-Z](\/|$)/.test(value)) ? resolveDir(value, w) : value
    if (value !== undefined && fix === undefined) return unknown
    replay.push(eq ? `${eq[1]}=${fix}` : value !== undefined ? (fix as string) : a)
  }
  return { ...(cwd !== undefined ? { cwd } : {}), replay }
}

export type Git = { ok: boolean; out: string; err: string; cut: boolean }

/** Config for every git call: no fsmonitor or hooks, no signature checks, external diff or pager, plain a/ b/ prefixes. */
function safeConfig(w: Where): string[] {
  const none = w.windows ? 'NUL' : '/dev/null'
  return ['-c', 'core.fsmonitor=', '-c', `core.hooksPath=${none}`, '-c', 'log.showSignature=false', '-c', 'diff.external=', '-c', 'core.pager=cat', '-c', 'diff.mnemonicPrefix=false', '-c', 'diff.noprefix=false']
}

export async function run($: EngineInterface, argv: string[], cwd: string | undefined): Promise<Git> {
  try {
    const r = await $.process.run(argv, { ...(cwd !== undefined ? { cwd } : {}), timeoutMs: 20_000 })
    return { ok: r.exitCode === 0, out: r.stdout, err: r.stderr.trim().slice(0, 200), cut: r.isStdoutTruncated }
  } catch (err) {
    return { ok: false, out: '', err: String(err).slice(0, 200), cut: false }
  }
}

export function git($: EngineInterface, w: Where, base: Base, args: string[]): Promise<Git> {
  return run($, ['git', ...safeConfig(w), ...base.replay, ...args], base.cwd)
}

export async function whereOf($: EngineInterface): Promise<Where> {
  const cwd = await $.session.cwd()
  const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE')) || undefined
  return { cwd, ...(home ? { home } : {}), windows: /^[A-Za-z]:/.test(cwd) }
}
