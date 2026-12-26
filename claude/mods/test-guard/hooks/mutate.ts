// Small changes to the lines a turn wrote, to see whether its new tests notice: an operator turned round, a
// constant moved, a return emptied. JavaScript, TypeScript and Python.

export type Mutant = { line: number; before: string; after: string }

const SWAPS: readonly [RegExp, (m: string) => string][] = [
  [/===|!==|(?<![=!<>])==(?!=)|!=(?!=)/g, m => ({ '===': '!==', '!==': '===', '==': '!=', '!=': '==' })[m]!],
  [/(?<=[\w)\]] )(?:<=|>=|<|>)(?= [\w(\-"'])/g, m => ({ '<': '<=', '<=': '<', '>': '>=', '>=': '>' })[m]!],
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

/** Every mutant of the given lines (1-based), at most two a line. */
export function mutants(text: string, lines: ReadonlySet<number>): Mutant[] {
  const out: Mutant[] = []
  for (const [i, line] of text.split('\n').entries()) {
    if (!lines.has(i + 1) || SKIP_LINE.test(line)) continue
    const plain = code(line)
    const here: Mutant[] = []
    for (const [re, to] of SWAPS)
      for (const m of plain.matchAll(re)) here.push({ line: i + 1, before: line, after: line.slice(0, m.index) + to(m[0]) + line.slice(m.index + m[0].length) })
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
