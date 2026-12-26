// Small changes to the lines a turn wrote, to see whether its new tests notice: an operator turned round, a
// constant moved, a return emptied. JavaScript, TypeScript and Python.

export type Mutant = { line: number; before: string; after: string }

const EDGE = /(?<=[\w)\]] )(?:<=|>=|<|>)(?= [\w(\-"'])/g
const SWAPS: readonly [RegExp, (m: string) => string][] = [
  [/===|!==|(?<![=!<>])==(?!=)|!=(?!=)/g, m => ({ '===': '!==', '!==': '===', '==': '!=', '!=': '==' })[m]!],
  [EDGE, m => ({ '<': '<=', '<=': '<', '>': '>=', '>=': '>' })[m]!],
  [/&&|\|\|/g, m => (m === '&&' ? '||' : '&&')],
  [/(?<=[\w)\]] )(?:and|or)(?= )/g, m => (m === 'and' ? 'or' : 'and')],
  [/(?<=[\w)\]] )[+\-*/](?= [\w(])/g, m => ({ '+': '-', '-': '+', '*': '/', '/': '*' })[m]!],
  [/\b(?:true|false|True|False)\b/g, m => ({ true: 'false', false: 'true', True: 'False', False: 'True' })[m]!],
  [/(?<![\w.])\d+(?![\w.])/g, m => String(Number(m) + 1)],
  [/\bMath\.(?:min|max|floor|ceil)\b/g, m => ({ 'Math.min': 'Math.max', 'Math.max': 'Math.min', 'Math.floor': 'Math.ceil', 'Math.ceil': 'Math.floor' })[m]!],
]
const SKIP_LINE = /^\s*(?:\/\/|#|\*|\/\*|import\b|from\b|export\s+(?:type|interface|\*)|type\b|interface\b|@|"""|'''|throw\b|raise\b|console\.|print\(|log(?:ger)?\.)/

/** Where strings and comments are, so nothing in them is changed. */
function code(line: string): string {
  return line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\/\/.*$|(?<=^|\s)#.*$|\/\*.*?\*\//g, m => '\0'.repeat(m.length))
}

/** A file that deletes, starts programs, reaches the network or writes SQL: its guards may stand before something real, so nothing in it is changed. */
const REACHES_OUT = new RegExp(
  [
    String.raw`\b(?:rm|rmdir|unlink|rmtree|removedirs|remove|truncate|del)(?:Sync|_file|_dir|_all)?\s*\(|\b(?:rimraf|shutil|trash|del-cli|fs-extra)\b|\brm\s+-\w|\.delete\w*\(`,
    String.raw`child_process|\bsubprocess\b|\bos\.(?:system|popen|exec\w*|spawn\w*|kill)\b|\b(?:spawn|fork|execFile|execa|popen)(?:Sync)?\s*\(|\bexecSync\b|(?<![.\w])exec\s*\(|\bBun\.(?:\$|spawn)|\bprocess\.kill\b|\$\``,
    String.raw`\bfetch\s*\(|\b(?:axios|undici|requests|httpx|aiohttp|urllib\w*|smtplib|nodemailer|paramiko|boto3|WebSocket|XMLHttpRequest)\b|\bsocket\b|['"](?:node:)?(?:https?|http2|net|tls|dgram)['"]|\bhttp\.client\b`,
    String.raw`\b(?:DELETE\s+FROM|DROP\s+\w+|TRUNCATE\s+\w+|INSERT\s+(?:OR\s+\w+\s+)?INTO|REPLACE\s+INTO|ALTER\s+TABLE|UPDATE\s+\S+\s+SET)\b`,
  ].join('|'),
  'i',
)

/** The line with its `if` never true, or undefined. The gap a thin test leaves most often is a branch it never enters. */
function neverTaken(line: string, plain: string): string | undefined {
  const py = /^(\s*(?:el)?if )(?!\()([^:]+)(:.*)$/.exec(plain)
  if (py) return `${line.slice(0, py[1]!.length)}False${line.slice(py[1]!.length + py[2]!.length)}`
  const js = /\bif \(/.exec(plain)
  if (!js) return undefined
  const start = js.index + js[0].length
  let depth = 1
  for (let i = start; i < plain.length; i++) {
    depth += plain[i] === '(' ? 1 : plain[i] === ')' ? -1 : 0
    if (depth === 0) return `${line.slice(0, start)}false${line.slice(i)}`
  }
  return undefined
}

/** `if (n < lo) return lo` and `a < b ? a : b` give the same answer with `<=`: no test could tell. */
function isSameAtEdge(plain: string): boolean {
  // `if (kg > 5) cost += (kg - 5) * 3`: at 5 it adds nothing either way.
  const over = /([\w.]+) [<>]=? ([\w.]+)/.exec(plain)
  if (over && plain.includes(`${over[1]} - ${over[2]}`)) return true
  const m = /([\w.]+) [<>]=? ([\w.]+)\)?\s*(?:return ([\w.]+)|\? ([\w.]+) : ([\w.]+))\s*[;)]*\s*$/.exec(plain)
  if (!m) return false
  const both = [m[1], m[2]]
  return m[3] !== undefined ? both.includes(m[3]) : both.includes(m[4]) && both.includes(m[5]) && m[4] !== m[5]
}

/** Every mutant of the given lines (1-based), at most two a line. */
export function mutants(text: string, lines: ReadonlySet<number>): Mutant[] {
  const out: Mutant[] = []
  if (REACHES_OUT.test(text)) return out // `===` turned round disarms a guard as surely as removing it
  for (const [i, line] of text.split('\n').entries()) {
    if (!lines.has(i + 1) || SKIP_LINE.test(line)) continue
    const plain = code(line)
    const here: Mutant[] = []
    const never = neverTaken(line, plain)
    if (never !== undefined) here.push({ line: i + 1, before: line, after: never })
    for (const [re, to] of SWAPS)
      if (re !== EDGE || !isSameAtEdge(plain)) for (const m of plain.matchAll(re)) here.push({ line: i + 1, before: line, after: line.slice(0, m.index) + to(m[0]) + line.slice(m.index + m[0].length) })
    const ret = /^(\s*return\s+)(?!null\b|undefined\b|None\b)([^;{}]+?)(;?\s*)$/.exec(line)
    if (ret && here.length === 0) here.push({ line: i + 1, before: line, after: `${ret[1]}${/;\s*$/.test(line) || !/\b(?:self|None|elif|def)\b|:\s*$/.test(text) ? 'null' : 'None'}${ret[3]}` })
    out.push(...here.filter(m => m.after !== m.before).slice(0, 2))
  }
  return out
}

export const apply = (text: string, m: Mutant): string => text.split('\n').map((l, i) => (i + 1 === m.line ? m.after : l)).join('\n')

/** `max` mutants spread over the whole list, so one long function doesn't take them all. */
export const spread = <T,>(list: readonly T[], max: number): T[] => (list.length <= max ? [...list] : Array.from({ length: max }, (_, i) => list[Math.floor((i * list.length) / max)]!))

/** The lines of `after` that are not in `before`, by a plain common-line walk. */
export function changedLines(before: string, after: string): Set<number> {
  const left = new Map<string, number>()
  for (const l of before.split('\n')) left.set(l.trim(), (left.get(l.trim()) ?? 0) + 1)
  const out = new Set<number>()
  for (const [i, l] of after.split('\n').entries()) {
    const n = left.get(l.trim()) ?? 0
    if (n > 0) left.set(l.trim(), n - 1)
    else if (l.trim() !== '') out.add(i + 1)
  }
  return out
}

export type Survivor = Mutant & { file: string }
export const survivorsNote = (list: readonly Survivor[], ran: number, tests: readonly string[]): string =>
  `test-guard: I changed the code you wrote in ${ran} small ways, in a copy, and your new tests (${tests.map(t => `\`${t}\``).join(', ')}) still passed with ${list.length} of them:\n` +
  list.slice(0, 8).map(s => `- ${s.file}:${s.line} \`${s.before.trim().slice(0, 90)}\` -> \`${s.after.trim().slice(0, 90)}\``).join('\n') +
  '\nAdd the assertion that would catch each one that matters (often a boundary value or the exact result). Leave the ones that change nothing a user could see. One pass is enough.'
