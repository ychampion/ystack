// Which files a shell command names, so they can be compared before and after it runs.

const DELETES = /^(?:sudo\s+)?(?:git\s+(?:-C\s+\S+\s+)?rm|rm|rmdir|unlink|del|erase|rd|ri|rimraf|bunx\s+rimraf|npx\s+rimraf|Remove-Item)\b/i
const NAMED = /[\w@./\\:~+-]*[\w-]\.(?:[cm]?[jt]sx?|py|rs|go|java|kt|rb|php|cs|swift|vue|svelte|sh|ps1|ya?ml|toml|jsonc?|css|html|md)\b/g

/** `staged`: what `git rm` takes out of the index too, so only HEAD still knows it. */
export type Named = { dir: string; deletes: string[]; staged: string[]; files: string[] }

const slash = (p: string): string => p.replace(/\\/g, '/')
export const isAbs = (p: string): boolean => p.startsWith('/') || /^[A-Za-z]:/.test(p)

/** `//host/share` or `\\host\share`: looking at one signs in to that host, before anyone allowed the call. */
export const isNetwork = (p: string): boolean => /^[\\/]{2}/.test(p)

/** Git's arguments with nothing a repo's own .git/config names being run, and no lock taken. */
export const safeGit = (dir: string, args: readonly string[]): string[] => [
  'git', '--no-optional-locks', '-c', 'core.fsmonitor=', '-c', `core.hooksPath=${/^[A-Za-z]:/.test(dir) ? 'NUL' : '/dev/null'}`, '-c', 'core.quotepath=off', ...args,
]

/** An absolute path with forward slashes; Git Bash's `/c/x` becomes `C:/x` where the folder is a Windows one. */
export function absolute(path: string, dir: string): string {
  let p = slash(path)
  const drive = /^[A-Za-z]:/.test(dir) ? /^\/([a-zA-Z])\/(.*)$/.exec(p) : null
  if (drive) p = `${drive[1]!.toUpperCase()}:/${drive[2]}`
  if (!isAbs(p)) p = `${slash(dir).replace(/\/+$/, '')}/${p}`
  const out: string[] = []
  for (const part of p.split('/')) {
    if (part === '..') out.pop()
    else if (part !== '.' && !(part === '' && out.length > 0)) out.push(part)
  }
  return out.join('/')
}

const words = (s: string): string[] => [...s.matchAll(/"([^"]*)"|'([^']*)'|([^\s"']+)/g)].map(m => m[1] ?? m[2] ?? m[3] ?? '')

/** The folder the command works in, what it would delete, and the files it names. */
export function named(command: string, cwd: string): Named {
  let dir = slash(cwd)
  const deletes: string[] = []
  const staged: string[] = []
  for (const part of command.slice(0, 20_000).split(/&&|\|\||[;\n|]/)) {
    const s = part.trim()
    const cd = /^(?:cd|pushd|Set-Location)\s+("[^"]+"|'[^']+'|\S+)/i.exec(s)
    const to = cd?.[1]?.replace(/^["']|["']$/g, '')
    if (isNetwork(to ?? dir)) return { dir, deletes: [], staged: [], files: [] }
    if (to) dir = absolute(to, dir)
    if (!DELETES.test(s)) continue
    const args = words(s.replace(DELETES, '')).filter(w => !w.startsWith('-') && !isNetwork(w) && !/[$`<>]/.test(w) && !/^(2>|\/dev)/.test(w))
    // The resolved path is what gets looked at, so that is what must be local.
    const paths = args.map(a => absolute(a, dir)).filter(p => !isNetwork(p))
    ;(/\bgit\b/i.test(DELETES.exec(s)![0]) ? staged : deletes).push(...paths)
  }
  const files = [...new Set((command.slice(0, 20_000).match(NAMED) ?? []).filter(f => !/^https?:/.test(f) && !isNetwork(f)).map(f => absolute(f, dir)).filter(f => !isNetwork(f)))]
  return { dir, deletes, staged, files: files.slice(0, 12) }
}

/** Whether a path is one of the arguments, lies in one, or matches one with wildcards. */
export function covers(args: readonly string[], path: string): boolean {
  return args.some(a => {
    if (!/[*?[]/.test(a)) return path === a || path.startsWith(`${a}/`)
    const re = a.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.')
    return new RegExp(`^${re}(/|$)`).test(path)
  })
}
/** The folder of a path before any wildcard. */
export const fixedPart = (path: string): string => (/[*?[]/.test(path) ? path.replace(/[*?[].*$/, '').replace(/\/[^/]*$/, '') || '/' : path)
