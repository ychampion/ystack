// Reads a command: can it change files at all, and does it destroy some? A miss only means one snapshot
// too few or too many, so anything unknown counts as changing files.

import { gitCall, invocations, segments, type Invocation, type Shell } from './parse.ts'

/** What a destructive command goes for: the folder it runs in, the paths it names, and whether ignored files are at risk. */
export type Threat = { cwd?: string; paths: string[]; ignored: 'named' | 'all' | 'none' }
export type Reading = { isChanging: boolean; threats: Threat[] }

const READS = new Set(
  ('ls dir cat bat head tail less more wc grep egrep fgrep rg ag fd tree file stat du df pwd whoami date uname hostname which where type command echo printf true false test [ ' +
    'cut tr uniq column nl od xxd hexdump strings diff cmp comm jq yq basename dirname realpath readlink env printenv sleep wait kill ps top free uptime id groups locale ' +
    'curl ping nslookup dig gh md5sum sha1sum sha256sum cksum seq expr read export set unset local return exit break continue shift for case esac done fi in select function ' +
    'get-content get-childitem get-item get-location get-process get-date get-command select-string select-object where-object sort-object measure-object format-table format-list ' +
    'test-path resolve-path write-output write-host out-null out-string gc gci gi gl gps sls ft fl start-sleep get-filehash convertfrom-json convertto-json compare-object').split(' '),
)
const GIT_READS = new Set(
  ('status log diff show blame grep rev-parse rev-list ls-files ls-tree ls-remote cat-file describe remote config branch tag reflog shortlog fetch push commit add for-each-ref merge-base ' +
    'name-rev show-ref show-branch check-ignore check-attr count-objects fsck var version help hash-object write-tree commit-tree update-ref symbolic-ref notes bundle archive format-patch range-diff cherry whatchanged diff-tree diff-index diff-files').split(' '),
)

const REMOVERS = new Set(['rm', 'rmdir', 'unlink', 'shred', 'truncate', 'del', 'erase', 'rd', 'ri', 'remove-item', 'clear-content', 'clc', 'mv', 'move', 'mi', 'move-item', 'rename-item', 'ren', 'rni', 'rimraf', 'trash'])
const LAUNCHED = /(^|[\s/\\])(rm|rmdir|unlink|shred|mv|remove-item|del)(\.exe)?$/i

const plain = (args: readonly string[]) => {
  const cut = args.indexOf('--')
  return cut < 0 ? args.filter(a => !a.startsWith('-')) : [...args.slice(0, cut).filter(a => !a.startsWith('-')), ...args.slice(cut + 1)]
}

/** `> file`, `>> file`: not `2>&1` and not the null device. */
function writesFile(words: readonly string[]): boolean {
  return words.some((w, i) => {
    const m = /^(?:\d*|&|\*)>>?\|?(.*)$/.exec(w)
    if (!m) return false
    const to = m[1] || words[i + 1] || ''
    return !/^(&\d?|\/dev\/(null|stdout|stderr|tty)|nul|\$null)$/i.test(to) && !to.startsWith('&')
  })
}

function gitThreat(v: Invocation): { isChanging: boolean; threat?: Threat } {
  const g = gitCall(v.args)
  if (!g) return { isChanging: false }
  const ci = g.replay.lastIndexOf('-C')
  const dir = ci >= 0 ? (g.replay[ci + 1] as string) : undefined
  const cwd = dir === undefined ? v.cwd : v.cwd !== undefined && !/^([\\/~]|[A-Za-z]:)/.test(dir) ? `${v.cwd}/${dir}` : dir
  const at = cwd !== undefined ? { cwd } : {}
  const flags = g.rest.filter(a => a.startsWith('-'))
  const words = plain(g.rest)
  const short = (c: string) => flags.some(f => /^-[a-zA-Z]+$/.test(f) && f.includes(c))
  switch (g.sub) {
    case 'clean': {
      if (short('n') || flags.includes('--dry-run')) return { isChanging: false }
      return { isChanging: true, threat: { ...at, paths: words, ignored: short('x') || short('X') ? 'all' : 'none' } }
    }
    case 'reset':
      return { isChanging: true, ...(flags.some(f => f === '--hard' || f === '--merge' || f === '--keep') ? { threat: { ...at, paths: [], ignored: 'none' } } : {}) }
    case 'checkout':
    case 'switch':
    case 'restore':
    case 'stash':
    case 'rm':
    case 'mv':
      if (g.sub === 'stash' && ['list', 'show'].includes(words[0] ?? '')) return { isChanging: false }
      return { isChanging: true, threat: { ...at, paths: [], ignored: 'none' } }
    case 'worktree':
      if (words[0] === 'remove' && words[1]) return { isChanging: true, threat: { ...at, paths: [words[1]], ignored: 'named' } }
      return { isChanging: false }
  }
  return { isChanging: !GIT_READS.has(g.sub) }
}

export function readCommand(command: string, shell: Shell): Reading {
  const threats: Threat[] = []
  let isChanging = segments(command, shell).some(writesFile)
  for (const v of invocations(command, shell)) {
    const at = v.cwd !== undefined ? { cwd: v.cwd } : {}
    if (v.prog === 'git') {
      const g = gitThreat(v)
      isChanging ||= g.isChanging
      if (g.threat) threats.push(g.threat)
    } else if (REMOVERS.has(v.prog)) {
      isChanging = true
      threats.push({ ...at, paths: plain(v.args).filter(p => !/[$`]/.test(p)).flatMap(p => (shell === 'powershell' ? p.split(',') : [p])), ignored: 'named' })
    } else if (v.prog === 'find' || v.prog === 'xargs' || v.prog === 'fd') {
      const isDeleting = v.args.includes('-delete') || v.args.some(a => LAUNCHED.test(a))
      isChanging ||= isDeleting || v.prog === 'xargs' || v.args.some(a => a.startsWith('-exec'))
      // The first words of a find are the folders it walks.
      const stop = v.args.findIndex(a => a.startsWith('-') || a === '(' || a === '!')
      if (isDeleting) threats.push({ ...at, paths: v.prog === 'find' ? v.args.slice(0, stop < 0 ? undefined : stop) : [], ignored: v.prog === 'find' ? 'named' : 'none' })
    } else if (v.prog === 'rsync' && v.args.some(a => a.startsWith('--delete'))) {
      isChanging = true
      threats.push({ ...at, paths: plain(v.args).slice(-1), ignored: 'named' })
    } else if (v.prog === 'sed') isChanging ||= v.args.some(a => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))
    else if (v.prog === 'awk' || v.prog === 'sort') isChanging ||= v.args.includes('-o') || v.args.includes('inplace')
    else if (!READS.has(v.prog)) isChanging = true
  }
  return { isChanging: isChanging || threats.length > 0, threats }
}
