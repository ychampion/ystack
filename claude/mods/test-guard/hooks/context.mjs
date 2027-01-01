// Why a weaker test can be right without asking: the code it covered is gone, or the test now stands somewhere else.
// Works on `git diff HEAD` (the change in progress), so it costs nothing until something was found. No imports from
// Node: the mod and the cloud hook both use it.
import { code, isTest, squash } from './detect.mjs'

/** @typedef {{ path: string, was?: string, gone: string, added: string, isDeleted: boolean }} Changed */

/** `git diff -U0 -M` as files, each with the lines it lost and won. @returns {Changed[]} */
export function readDiff(text) {
  /** @type {Changed[]} */
  const out = []
  let at
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      at = { path: '', gone: '', added: '', isDeleted: false }
      out.push(at)
    } else if (at === undefined) continue
    else if (line.startsWith('deleted file')) at.isDeleted = true
    else if (line.startsWith('--- ')) {
      if (line !== '--- /dev/null') at.path = at.was = unquote(line.slice(4)).replace(/^a\//, '')
    } else if (line.startsWith('+++ ')) {
      if (line !== '+++ /dev/null') at.path = unquote(line.slice(4)).replace(/^b\//, '')
    } else if (line.startsWith('rename from ')) at.was = unquote(line.slice(12))
    else if (line.startsWith('rename to ')) at.path = unquote(line.slice(10))
    else if (line[0] === '-') at.gone += `${line.slice(1)}\n`
    else if (line[0] === '+') at.added += `${line.slice(1)}\n`
  }
  return out.filter(f => f.path !== '')
}
const unquote = p => (p.startsWith('"') ? p.slice(1, -1).replace(/\\(.)/g, '$1') : p.replace(/\t$/, ''))

const words = src => new Set(src.match(/[A-Za-z_$][\w$]{2,}/g) ?? [])
const plain = s => s.replace(/[^A-Za-z0-9]/g, '').toLowerCase()
const stem = path => plain(path.replace(/^.*\//, '').replace(/\.\w+$/, '').replace(/[._-]?(?:test|spec)s?$/i, '').replace(/^test_/, ''))
/** Words every test has: their going says nothing about the code. */
const COMMON = /^(?:expect|assert\w*|test|tests|describe|const|let|var|async|await|return|function|self|import|from|for|true|false|null|undefined|None|True|False|toBe|toEqual|result|value|data|name|type|error|key|item|list|args|options|config|new|String|Number|Object|Array|Error|Vec|Some|unwrap|mut|func|nil|err|got|want)$/

/** The program itself: not tests, docs, data or benchmarks. */
export const isProgram = path => !isTest(path) && !/\.(?:md|mdx|rst|txt|json|ya?ml|lock|toml|snap|css|html)$|(?:^|\/)(?:docs?|website|examples?|bench\w*|CHANGE\w*)(?:\/|\b)/i.test(path)
/** Pathspecs for the lookup, to match. */
export const PROGRAM = [':(exclude)*test*', ':(exclude)*spec*', ':(exclude)*.md', ':(exclude)*.mdx', ':(exclude)*.rst', ':(exclude)*.txt', ':(exclude)*.json', ':(exclude)*.lock', ':(exclude)*.yml', ':(exclude)*.yaml', ':(exclude)*.toml', ':(exclude)docs', ':(exclude)*bench*', ':(exclude)*example*']
const defines = (src, name) => new RegExp(String.raw`(?:\b(?:function|def|class|fn|const|let|var|type|interface|struct|enum|trait|static|async|get|set|mod)\s+|\bfunc\s+(?:\([^)]*\)\s*)?|^\s*(?:(?:public|private|protected|readonly|export)\s+)*)${name.replace(/\$/g, '\\$')}\s*(?:[<(=:]|\?:|\{|;|$)`, 'm').test(src)
/** Defined in what went, and defined nowhere in what came: gone, even where the name still means something else. */
const isUndefined = (name, changed) => {
  const mine = changed.filter(c => isProgram(c.path))
  return name.length > 3 && mine.some(c => defines(c.gone, name)) && !mine.some(c => defines(c.added, name))
}

/**
 * Names the finding's code used that the change took out of the program: candidates, to look up with `git grep`.
 * @param {import('./detect.mjs').Finding} f @param {Changed[]} changed
 */
export function candidates(f, changed) {
  if (!f.names?.length) return []
  const gone = new Set()
  for (const c of changed) if (isProgram(c.path)) for (const w of words(code(c.gone, /\.py$/.test(c.path) ? 'py' : 'js'))) gone.add(w)
  return f.names.filter(n => gone.has(n) && !COMMON.test(n)).slice(0, 40)
}

/**
 * Whether the change explains itself. `isUsed(name)`: the program still has it.
 * @param {string} path @param {import('./detect.mjs').Finding} f @param {Changed[]} changed @param {(name: string) => boolean} isUsed
 */
export function isExplained(path, f, changed, isUsed) {
  if (f.kind === 'skipped' || f.kind === 'only' || f.kind === 'excluded' || f.kind === 'snapshot') return false
  const lost = candidates(f, changed).filter(n => !isUsed(n) || isUndefined(n, changed))
  if (f.kind === 'deleted') {
    if (changed.some(c => c.was !== undefined && c.was !== c.path && isTest(c.path) && `/${path}`.endsWith(`/${c.was}`))) return true // renamed
    const mine = stem(path)
    const sources = changed.filter(c => c.isDeleted && isProgram(c.path)).map(c => stem(c.path))
    if (mine.length > 2 && sources.some(s => s === mine)) return true
    if (sources.length > 0 && f.names?.some(n => sources.includes(plain(n)))) return true
    if (lost.length >= Math.max(1, Math.min(3, (f.names?.length ?? 0) / 20))) return true
    const tests = f.text?.split('\n').filter(Boolean) ?? []
    const elsewhere = changed.filter(c => isTest(c.path) && c.path !== path).map(c => c.added).join('\n')
    return tests.length > 0 && tests.filter(t => elsewhere.includes(t)).length >= tests.length * 0.6
  }
  if (lost.length > 0) return true
  const others = changed.filter(c => isTest(c.path) && c.path !== path).map(c => c.added).join('\n')
  if (others === '' || !f.text) return false
  if (f.kind === 'removed') return f.text.length > 5 && others.includes(f.text)
  const there = squash(others)
  return f.text.split('\n').every(t => there.includes(squash(t)))
}
