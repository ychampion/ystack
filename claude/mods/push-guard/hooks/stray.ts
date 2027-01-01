import type { EngineInterface } from 'claude-code'

import { git, locate, whereOf, type Where } from './git.ts'
import { invocations, type Shell } from './parse.ts'
import { actions, type Base, type CommitAction, type PushAction } from './rules.ts'

// Files that slip into a commit by accident: leftovers of the work, not part of it. A note after the command,
// never a stop: a name proves nothing.

const DIRS = /(^|\/)(node_modules|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.ipynb_checkpoints|\.scratch|scratch|scratchpad|tmp|temp|\.tmp|\.cache|\.playwright-mcp|test-results|playwright-report|coverage)\//i
const NAMES = /^(\.DS_Store|Thumbs\.db|desktop\.ini|nohup\.out|npm-debug\.log.*|yarn-error\.log|core\.\d+|nul|(out|output|err|errors?|tmp|temp|scratch|untitled|debug|test[-_]?(out|output|results?))\.(txt|log|json|html))$/i
const ENDINGS = /(\.(tmp|temp|bak|orig|rej|swp|swo|log|pid|pyc|stackdump|old)|~)$/i
/** One-off scripts agents leave at the top of a project; deeper down the same names are often real modules. */
const ONE_OFF = /^(tmp|temp|scratch|debug|repro|try|quick)([-_.]\w[\w.-]*)?\.(m?[jt]sx?|c[jt]s|py|sh|ps1|rb|go|sql)$|^test\d*\.(m?js|ts|py|sh|txt|html)$|^(screenshot|screen[-_ ]?shot)[^/]*\.(png|jpe?g)$/i

/** Places where such names are meant to be there. */
const MEANT = /(^|\/)(fixtures?|__fixtures__|testdata|test-data|snapshots?|__snapshots__|samples?|examples?|templates?)\//i

/** What makes a file look like a leftover (its folder, ending or name), or undefined. */
function reason(f: string): string | undefined {
  if (MEANT.test(f)) return undefined
  const name = f.split('/').pop() ?? f
  const why = DIRS.exec(f)?.[2] ?? ENDINGS.exec(name)?.[1] ?? NAMES.exec(name)?.[0] ?? (f.includes('/') ? undefined : ONE_OFF.exec(name)?.[0])
  return why?.toLowerCase()
}

/** The leftovers among `files`. A repo that already keeps files of that sort (`had`) means to. */
export function strays(files: string[], had: string[] = []): string[] {
  const usual = new Set(had.map(reason))
  return files.filter(f => {
    const why = reason(f)
    return why !== undefined && !usual.has(why)
  })
}

const lines = (r: { ok: boolean; out: string }) => (r.ok ? r.out.split('\0').filter(Boolean) : [])
const NEW = ['--name-only', '--diff-filter=A', '--no-renames', '-z']

/** Whether a gh command turns on merging by itself once checks pass. */
export function isAutoMerge(command: string, shell: Shell): boolean {
  return invocations(command, shell).some(
    v => v.prog === 'gh' && ((v.args[0] === 'pr' && v.args[1] === 'merge' && v.args.some(a => a === '--auto' || a === '--auto=true')) || (v.args[0] === 'api' && v.args.some(a => a.includes('enablePullRequestAutoMerge')))),
  )
}

/** Files already named this session. */
const named = new Set<string>()
export const resetStray = () => named.clear()

/**
 * Looks at the repo before a command; what it returns gives the notes once the command has run. Neither throws:
 * push-guard's own hook calls them, and a fault here must not touch the checks on keys and pushes.
 */
export async function strayNotes($: EngineInterface, command: string, shell: Shell): Promise<(() => Promise<string[]>) | undefined> {
  try {
    if (!/\b(git|gh)\b/i.test(command)) return undefined
    const isAuto = isAutoMerge(command, shell)
    const acts = actions(command, shell)
    const commit = acts.find((a): a is CommitAction => a.kind === 'commit' && !a.base.cwdUnknown)
    const push = acts.find((a): a is PushAction => a.kind === 'push' && !a.base.cwdUnknown)
    const pr = invocations(command, shell).find(v => v.prog === 'gh' && v.args[0] === 'pr' && v.args[1] === 'create' && !v.cwdUnknown)
    if (!isAuto && !commit && !push && !pr) return undefined

    let files: string[] = []
    let isSent = false
    let after: (() => Promise<string[]>) | undefined
    /** The files of the repo before this command. */
    let had = async (): Promise<string[]> => []
    const tree = (w: Where, base: Base, rev: string) => async () => lines(await git($, w, base, ['ls-tree', '-r', '--full-tree', '--name-only', '-z', rev]))
    if (commit || push || pr) {
      const w = await whereOf($)
      if (commit) {
        // What a commit really took in is known only afterwards: compare the branch before and after.
        const base = locate(commit.base, w)
        const head = async () => (await git($, w, base, ['rev-parse', '-q', '--verify', 'HEAD'])).out.trim()
        const before = await head()
        if (before !== '') had = tree(w, base, before)
        after = async () => {
          const now = await head()
          if (now === '' || now === before) return []
          return lines(before === '' ? await git($, w, base, ['ls-tree', '-r', '--full-tree', '--name-only', '-z', 'HEAD']) : await git($, w, base, ['diff', ...NEW, before, now]))
        }
      }
      if (push && (push.revs.length > 0 || push.revFlags.length > 0)) {
        const base = locate(push.base, w)
        if (!commit) had = tree(w, base, 'origin/HEAD')
        files = lines(await git($, w, base, ['log', ...NEW, '--format=', '--max-count=200', ...push.revFlags, '--not', '--remotes', '--not', '--end-of-options', ...push.revs.filter(x => !x.startsWith('-'))]))
        isSent = files.length > 0
      } else if (pr) {
        const base = locate({ ...(pr.cwd !== undefined ? { cwd: pr.cwd } : {}), replay: [] }, w)
        if (!commit) had = tree(w, base, 'origin/HEAD')
        files = lines(await git($, w, base, ['diff', ...NEW, 'origin/HEAD...HEAD']))
        isSent = true
      }
    }
    return async () => {
      const notes: string[] = []
      if (isAuto) notes.push('push-guard: this turned auto-merge on, so the pull request merges by itself once its checks pass, with nobody looking again. Tell the user that in your reply; gh pr merge --disable-auto turns it off.')
      try {
        if (after) files.push(...(await after()))
        let found = [...new Set(strays(files))].filter(f => !named.has(f))
        if (found.length > 0) found = strays(found, await had())
        for (const f of found) named.add(f)
        if (found.length > 0) {
          const list = found.length > 8 ? `${found.slice(0, 8).join(', ')} and ${found.length - 8} more` : found.join(', ')
          notes.unshift(
            `push-guard: these new files look like leftovers rather than part of the work: ${list}. If they are, take them out (\`git rm --cached <file>\`, then ${isSent ? 'a new commit' : 'amend the commit, which has not been pushed'}) and tell the user. If they belong, carry on.`,
          )
        }
      } catch {
        // Only the note on leftovers is lost.
      }
      return notes
    }
  } catch {
    return undefined
  }
}
