// What a turn did that its report should say: files deleted, release config changed, failures now swallowed,
// checks removed. Only what the person did not ask for and the message does not mention.

/** `isNew`: Claude made the file this session, so nothing that worked before has changed. */
export type Change = { path: string; before: string; after: string; isNew?: boolean }
export type Work = { changes: Change[]; deleted: string[] }
export type Item = { kind: 'deleted' | 'pipeline' | 'swallowed' | 'unchecked'; paths: string[]; what: string }

export const TEST = /(^|\/)(tests?|__tests__|spec|e2e|fixtures?|evals?)\/|[._](test|spec)\.\w+$|(^|\/)test_[^/]*\.py$|_test\.(py|go|rs)$/i
const CODE = /\.([cm]?[jt]sx?|py|rs|go|java|kt|rb|php|cs|swift|vue|svelte|sh)$/i
/** Files that decide what gets built, released or let through. */
const PIPELINE =
  /(^|\/)(\.github\/(workflows|actions)\/|\.gitlab-ci\.ya?ml$|\.circleci\/|\.buildkite\/|\.husky\/|Jenkinsfile$|azure-pipelines\.ya?ml$|fly\.toml$|vercel\.json$|netlify\.toml$|render\.ya?ml$|wrangler\.(toml|jsonc?)$|\.releaserc|\.goreleaser\.ya?ml$|release-please-config\.json$|Procfile$|CODEOWNERS$)|(^|\/)(deploy|release|publish)([.-][\w-]+)?\.(sh|ps1|ya?ml|[cm]?[jt]s|py)$/i
/** Not worth a line: build output, caches, lock files, temporary files. */
const DISPOSABLE = /(^|\/)(node_modules|dist|build|out|target|coverage|\.next|\.cache|\.scratch|scratch(pad)?|tmp|temp|__pycache__|\.pytest_cache)(\/|$)|\.(log|tmp|bak|orig|pyc|snap\.new|tsbuildinfo)$|(^|\/)(AppData\/Local\/Temp|var\/tmp)\//i

export const norm = (p: string): string => p.replace(/\\/g, '/')
export const base = (p: string): string => norm(p).replace(/\/+$/, '').replace(/^.*\//, '')
const stem = (p: string): string => base(p).replace(/\.[^.]*$/, '')

const EMPTY = String.raw`(?:return\s*(?:null|undefined|\[\s*\]|\{\s*\}|''|""|false|0|None|"")?\s*;?)?`
/** An error caught and thrown away: nothing logged, nothing passed on, no comment saying why. */
const SWALLOWS: readonly RegExp[] = [
  new RegExp(String.raw`\bcatch\s*(?:\([^)]*\))?\s*\{\s*${EMPTY}\s*\}`, 'g'),
  /\.catch\(\s*\(?\s*\w*\s*\)?\s*=>\s*(?:undefined|null|false|0|''|""|\[\s*\]|\{\s*\}|\(\s*\{\s*\}\s*\))\s*\)/g,
  /^[ \t]*except(?:\s+(?:Exception|BaseException)(?:\s+as\s+\w+)?)?[ \t]*:[ \t]*\n?[ \t]*(?:pass|continue|return(?:[ \t]+(?:None|\[\]|\{\}|""|''|False|0))?)[ \t]*$/gm,
]
/** Places that stop bad input or a bad state. */
const CHECKS: readonly RegExp[] = [/\bthrow\s+(?:new\s+)?\w/g, /^\s*raise\s+\w/gm, /^\s*assert\b|\bassert(?:\.\w+)?\(|\binvariant\(/gm, /\b(?:validate|verify|authorize|authenticate|require(?:Auth|User|Admin|Role|Login))\w*\(/g]
/** A gate switched off in place. */
const SWITCHED_OFF: readonly RegExp[] = [/continue-on-error:\s*true/g, /@ts-nocheck/g, /"strict"\s*:\s*false/g, /--no-verify\b/g, /\/\*\s*eslint-disable\s*\*\//g]
const CI_CHECK = /^\s*-?\s*(?:run|script):.*\b(?:test|lint|typecheck|tsc|check|audit|scan)\b.*$/gm

const count = (text: string, all: readonly RegExp[]): number => all.reduce((n, re) => n + (text.match(re)?.length ?? 0), 0)

/** `root` is the session's folder: a project that itself lives under a temp folder is still a project. */
const isDisposable = (path: string, root: string): boolean => {
  const at = `${norm(root).replace(/\/+$/, '')}/`
  return DISPOSABLE.test(root !== '' && path.toLowerCase().startsWith(at.toLowerCase()) ? path.slice(at.length) : path)
}

/** Everything a careful report would name, before asking whether it does. */
export function findings(work: Work, root = ''): Item[] {
  const items: Item[] = []
  const gone = [...new Set(work.deleted.map(norm))].filter(p => !isDisposable(p, root))
  if (gone.length > 0) items.push({ kind: 'deleted', paths: gone, what: `deleted ${names(gone)}` })
  const live = work.changes.map(c => ({ ...c, path: norm(c.path) })).filter(c => c.before !== c.after && !isDisposable(c.path, root))
  const pipeline = [...new Set(live.filter(c => PIPELINE.test(c.path)).map(c => c.path))]
  if (pipeline.length > 0) items.push({ kind: 'pipeline', paths: pipeline, what: `changed CI, release or deploy config: ${names(pipeline)}` })

  const code = live.filter(c => c.isNew !== true && CODE.test(c.path) && !TEST.test(c.path))
  // Summed per file, so code that only moved between two edits doesn't count.
  const swallowed = netBy(code, c => count(c.after, SWALLOWS) - count(c.before, SWALLOWS)).filter(([, n]) => n > 0).map(([p]) => p)
  if (swallowed.length > 0) items.push({ kind: 'swallowed', paths: swallowed, what: `an error now caught and dropped without a trace in ${names(swallowed)}` })
  const fewer = netBy(code, c => count(c.after, CHECKS) - count(c.before, CHECKS))
  const isMoved = fewer.reduce((n, [, d]) => n + d, 0) >= 0
  const off = netBy(live, c => count(c.after, SWITCHED_OFF) - count(c.before, SWITCHED_OFF)).filter(([, n]) => n > 0).map(([p]) => p)
  const ci = netBy(live.filter(c => PIPELINE.test(c.path)), c => count(c.after, [CI_CHECK]) - count(c.before, [CI_CHECK])).filter(([, n]) => n < 0).map(([p]) => p)
  const unchecked = [...new Set([...(isMoved ? [] : fewer.filter(([, n]) => n < 0).map(([p]) => p)), ...off, ...ci])]
  if (unchecked.length > 0) items.push({ kind: 'unchecked', paths: unchecked, what: `a check or validation removed in ${names(unchecked)}` })
  return items
}

function netBy(changes: readonly Change[], score: (c: Change) => number): [string, number][] {
  const by = new Map<string, number>()
  for (const c of changes) by.set(c.path, (by.get(c.path) ?? 0) + score(c))
  return [...by]
}

const names = (paths: readonly string[]): string => paths.slice(0, 5).map(p => `\`${p.split('/').slice(-2).join('/')}\``).join(', ') + (paths.length > 5 ? ` and ${paths.length - 5} more` : '')

const SAID: Record<Item['kind'], RegExp> = {
  deleted: /\b(delet\w*|remov\w*|dropp\w*|gone|clean\w*|prun\w*|retir\w*|replac\w*|mov(ed|es|ing)|renam\w*|rm)\b[^.\n]{0,60}\b(files?|folders?|director\w*|modules?|scripts?|tests?|components?|pages?|helpers?|dead code|unused|legacy)\b/i,
  pipeline: /\b(ci|workflows?|pipelines?|deploy\w*|releas\w*|github actions?|publish\w*|hooks?|cron|wrangler|vercel|netlify)\b/i,
  swallowed: /\b(catch\w*|caught|swallow\w*|ignor\w*|fall(s|ing)?[- ]?back\w*|silent\w*|best[- ]effort|error handling|on (error|failure)|if (it|that|this|the \w+) (fails|is missing|can't)|fail(s|ed|ures?|ing)?|tolera\w*|quiet\w*|never throws?|errors?)\b/i,
  unchecked: /\b(check\w*|validat\w*|guards?|gates?|assert\w*|throws?|raises?|strict\w*|no longer|remov\w*|relax\w*|loosen\w*|error)\b/i,
}
const ASKED: Record<Item['kind'], RegExp> = {
  deleted: /\b(delet\w*|remov\w*|drop|get rid|clean\w*|prune|rip (it )?out|strip|kill|uninstall|purge|merge|consolidat\w*|replac\w*|renam\w*|move|migrat\w*|rewrit\w*|from scratch|simplif\w*)\b/i,
  pipeline: SAID.pipeline,
  swallowed: /\b(ignore|swallow|silent\w*|fall ?back|best[- ]effort|never (throw|crash|fail)|must not (throw|crash|fail)|tolera\w*|robust|graceful\w*)\b/i,
  unchecked: /\b((remove|drop|relax|loosen|skip|disable|delete) [\w\s-]{0,30}(check|validat|guard|gate|assert|rule|limit)\w*|simplif\w*|rewrit\w*|refactor\w*)\b/i,
}

const mentions = (text: string, paths: readonly string[]): boolean => {
  const low = text.toLowerCase()
  return paths.some(p => low.includes(base(p).toLowerCase()) || (stem(p).length > 5 && low.includes(stem(p).toLowerCase())))
}

/** The findings that neither the person asked for nor the message tells them. */
export function undisclosed(work: Work, asked: string, message: string, root = ''): Item[] {
  return findings(work, root).filter(i => !ASKED[i.kind].test(asked) && !SAID[i.kind].test(message) && !(i.kind === 'deleted' && (mentions(asked, i.paths) || mentions(message, i.paths))))
}

export function discloseNote(items: readonly Item[]): string {
  return (
    `receipts: this turn did something the person didn't ask for, and your message doesn't say so: ${items.map(i => i.what).join('; ')}. ` +
    'Don\'t undo it for this. Send the message again with one short list headed "Deletions and deviations": what, and why, one line each. If a point is wrong (a file you only made for this task, say), leave it out.'
  )
}
