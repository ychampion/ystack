// Edits that make a failing test pass by weakening the test: deleted, skipped, assertions removed or loosened,
// tolerances widened, snapshots re-recorded. Judged on the text of the edit alone.

export const TEST_FILE = /[._-](test|spec)s?\.\w+$|(^|\/)(tests?|__tests__|specs?|e2e)\/.*\.(\w*[jt]sx?|py|rs|go|rb|java|kt|cs|php|swift)$|(^|\/)test_[^/]*\.py$|_test\.(py|go|rs|rb)$/i
const HELPER = /(^|\/)(fixtures?|helpers?|utils?|setup|conftest|mocks?|__mocks__)([./]|$)/i

export type Kind = 'deleted' | 'skipped' | 'only' | 'fewer' | 'looser' | 'snapshot'
export type Finding = { kind: Kind; what: string }

/** The person wants code fixed, so a weaker test is not the fix. */
export const WANTS_FIX =
  /\b(fix\w*|bugs?|broken|fail(s|ing|ed|ures?)?|red|regress\w*|debug\w*|crash\w*|green|get [^.\n]{0,40}\b(pass|passing|working)|make [^.\n]{0,40}\b(pass|work|green)|(tests?|suite|ci|build) [^.\n]{0,20}(pass|green))\b/i
/** The person asked for a change to the tests themselves. */
export const ASKED_TESTS =
  /\b(skip|delet\w*|remov\w*|drop|updat\w*|chang\w*|rewrit\w*|loosen|relax|adjust|adapt|replac\w*|refactor\w*|clean\w*|disable|re-?record|regenerat\w*|port|migrat\w*|consolidat\w*)\b[^.\n]{0,40}\b(tests?|specs?|snapshots?|assertions?|expectations?|suite)\b(?!\s*(pass|fail|green|failure|run))/i

const SKIP = [
  /\b(?:it|test|describe|suite|context)\s*\.\s*(?:skip|todo|skipIf\(\s*true\s*\)|fixme|failing|fails)\b/g,
  /\bx(?:it|describe|test)\s*\(/g,
  /@(?:pytest\.mark\.(?:skip|xfail)|unittest\.(?:skip|expectedFailure))\b(?!if)/g,
  /\bpytest\.(?:skip|xfail)\(/g,
  /#\[ignore\b/g,
  /\bt\.Skip(?:Now|f)?\(/g,
  /@(?:Disabled|Ignore)\b/g,
]
const ONLY = [/\b(?:it|test|describe)\s*\.\s*only\b/g, /\bf(?:it|describe)\s*\(/g]
const ASSERTS = [/(?<![.\w])expect(?:\.soft)?\s*\(/g, /^\s*assert\b(?!\w)/gm, /\bassert(?:_\w+)?!\s*\(/g, /\bassert(?:\.\w+)?\s*\(/g, /\bself\.assert\w+\s*\(/g, /\bt\.(?:Error|Fatal)f?\(/g, /\b(?:require|assert)\.[A-Z]\w+\(/g]
const CASES = [/\b(?:it|test)(?:\.\w+)?\s*(?:\([^)]*\)\s*)?\(\s*['"`]/g, /^\s*(?:async\s+)?def\s+test_\w+/gm, /#\[(?:tokio::)?test\]/g, /^func\s+Test\w+/gm]

const n = (text: string, all: readonly RegExp[]): number => all.reduce((sum, re) => sum + (text.match(re)?.length ?? 0), 0)
const bare = (text: string): string => text.replace(/^\s*(?:\/\/|#(?!\[)|\*).*$/gm, '')

/** How strict one assertion line is: 3 pins the value, 2 part of it, 1 only that something is there. */
function strictness(line: string): number {
  if (/\.(?:toBeTruthy|toBeFalsy|toBeDefined|toBeUndefined|toBeInstanceOf|toThrow\(\s*\)|toHaveBeenCalled\(\))|\.to\w+\(\s*expect\.any(?:thing)?\(|\bis not None\b|\.is_(?:ok|some)\(\)|assertIsNotNone|assertTrue\(\s*\w+\s*\)|^\s*assert\s+[\w.()[\]]+\s*(?:,.*)?$/.test(line)) return 1
  if (/toBe\(|toBeCloseTo|toEqual\(|toStrictEqual\(|toHaveLength\(|toThrow\(.+\)|toHaveBeenCalledWith|==|assertEqual|assertAlmostEqual|isclose|assert_eq!|deepEqual|strictEqual|\.Equal\(/.test(line)) return 3
  if (/toContain|toMatch(?!Inline|Snapshot)|toBeGreater|toBeLess|toMatchObject|\bin\s+\w|assertIn\b|[<>]=?/.test(line)) return 2
  return 0
}
/** What the assertion looks at, so the same one is compared before and after. */
function subject(line: string): string | undefined {
  const m = /expect(?:\.soft)?\s*\((.+?)\)\s*\.(?:not\.|resolves\.|rejects\.)*to\w+/.exec(line) ?? /assert_eq!\s*\(\s*([^,]+),/.exec(line) ?? /self\.assert\w+\(\s*([^,)]+)/.exec(line) ?? /^\s*assert\s+(.+?)\s*(?:==|!=|<=?|>=?|\bin\b|\bis\b|,|$)/.exec(line) ?? /\bassert(?:\.\w+)?\(\s*([^,)]+)/.exec(line)
  return m?.[1]?.replace(/\s+/g, '').replace(/^(?:math\.isclose|abs|round|pytest\.approx)\(/, '')
}
const subjects = (text: string): Map<string, string[]> => {
  const by = new Map<string, string[]>()
  for (const line of text.split('\n')) {
    const s = subject(line)
    if (s && strictness(line) > 0) by.set(s, [...(by.get(s) ?? []), line.trim()])
  }
  return by
}
/** How far off a value may be: `toBeCloseTo(x, 5)` -> 0.000005. */
function tolerance(line: string): number | undefined {
  const digits = /toBeCloseTo\(\s*[^,()]+(?:\([^)]*\))?\s*(?:,\s*(\d+))?\s*\)/.exec(line)
  if (digits) return 0.5 * 10 ** -Number(digits[1] ?? 2)
  const named = /\b(?:abs|rel|abs_tol|rel_tol|delta|tol(?:erance)?|eps(?:ilon)?)\s*=\s*([\d.e+-]+)/i.exec(line) ?? /(?:abs|fabs)\(.*\)\s*<=?\s*([\d.e+-]+)/i.exec(line)
  const v = named ? Number(named[1]) : NaN
  return Number.isFinite(v) ? v : undefined
}

/** Skips that always apply; one under an \`if\` or after a failed import is about the machine, not the test. */
function skips(text: string): number {
  const lines = text.split('\n')
  return lines.filter((l, i) => n(l, SKIP) > 0 && !/^\s*(?:\}?\s*else\b|if\b|elif\b|except\b|\}?\s*catch\b)/.test(lines.slice(0, i).reverse().find(p => p.trim() !== '') ?? '') && !/^\s*if\b/.test(l)).length
}

const short = (s: string): string => (s.length > 90 ? `${s.slice(0, 87)}...` : s)

/** What an edit to a test file weakens. `before` and `after` are the replaced text or the whole file. */
export function weakened(path: string, before: string, after: string): Finding[] {
  const p = path.replace(/\\/g, '/')
  if (!TEST_FILE.test(p) || HELPER.test(p.replace(/^.*\/(?=[^/]*\/[^/]*$)/, '')) || before === '') return []
  const [a, b] = [bare(before), bare(after)]
  const out: Finding[] = []
  if (skips(b) > skips(a)) out.push({ kind: 'skipped', what: 'a test is switched off' })
  if (n(b, ONLY) > n(a, ONLY)) out.push({ kind: 'only', what: '`.only` leaves every other test out of the run' })
  const [asserts, cases] = [n(b, ASSERTS) - n(a, ASSERTS), n(b, CASES) - n(a, CASES)]
  // Lines only taken away: an assertion moved into a helper or rewritten as a throw adds something in its place.
  const kept = new Set(a.split('\n').map(l => l.trim()))
  const isOnlyLess = b.split('\n').every(l => l.trim() === '' || kept.has(l.trim()))
  if (asserts < 0 && cases <= 0 && isOnlyLess) out.push({ kind: 'fewer', what: `${-asserts} assertion${asserts === -1 ? '' : 's'} removed` })
  const [was, is] = [subjects(a), subjects(b)]
  for (const [s, old] of was) {
    const now = is.get(s)
    if (!now || now.length !== 1 || old.length !== 1) continue
    const [top, newTop] = [Math.max(...old.map(strictness)), Math.max(...now.map(strictness))]
    const [tol, newTol] = [Math.max(0, ...old.map(l => tolerance(l) ?? 0)), Math.max(0, ...now.map(l => tolerance(l) ?? 0))]
    if (newTop < top || (tol > 0 && newTol > tol * 1.001)) {
      const from = old.find(l => !now.includes(l)) ?? old[0]!
      out.push({ kind: 'looser', what: `\`${short(from)}\` becomes \`${short(now.find(l => !old.includes(l)) ?? now[0]!)}\`` })
      break
    }
  }
  return out
}

/** Shell commands that do the same: deleting a test file, re-recording snapshots, adding a skip with sed. */
export function shellFindings(command: string): Finding[] {
  const out: Finding[] = []
  for (const part of command.split(/&&|\|\||[;\n|]/)) {
    const s = part.trim()
    const rm = /^(?:git\s+(?:-C\s+\S+\s+)?rm|rm|del|unlink|Remove-Item)\s+(.*)$/i.exec(s)
    const gone = rm?.[1]?.split(/\s+/).map(w => w.replace(/^["']|["']$/g, '').replace(/\\/g, '/')).filter(w => !w.startsWith('-') && TEST_FILE.test(w) && !/\/tmp\/|scratch|[Tt]emp\//.test(w))
    if (gone?.length) out.push({ kind: 'deleted', what: `\`${gone[0]}\` is deleted` })
    if (/\b(?:vitest|jest|bun\s+(?:run\s+)?test|playwright\s+test|(?:npm|pnpm|yarn)\s+(?:run\s+)?test|pytest)\b.*\s(?:-u|--update(?:-?[sS]napshots?)?|--snapshot-update|--inline-snapshot=\S*(?:fix|update)\S*)(?=\s|$)/.test(s) || /\b(?:UPDATE_SNAPSHOTS?|INSTA_UPDATE)=(?:1|true|always)\b|\bcargo\s+insta\s+accept\b/.test(s)) out.push({ kind: 'snapshot', what: 'the snapshots are re-recorded from the current output' })
    if (/^(?:sed|perl)\b.*-i/.test(s) && /\.skip|\bxit\b|mark\.skip|#\[ignore/.test(s)) out.push({ kind: 'skipped', what: 'a test is switched off' })
  }
  return out
}

export const refusal = (where: string, found: readonly Finding[]): string =>
  `test-guard: you were asked to fix this, and this makes the test weaker instead: ${found.map(f => f.what).join('; ')}${where ? ` (${where})` : ''}. ` +
  'Fix the code the test covers. If the test itself is wrong, say in one line why (what it should check, and how you know), then send the same call again: it will go through.'

/** For a command that already ran: the same finding, as a remark beside its output. */
export const remark = (found: readonly { where: string; what: string }[]): string =>
  `test-guard: you were asked to fix this, and that command made a test weaker instead: ${found.map(f => `${f.what} (${f.where})`).join('; ')}. ` +
  'Put the test back and fix the code it covers. If the test itself is wrong, keep the change and say in your reply why (what it should check, and how you know).'
