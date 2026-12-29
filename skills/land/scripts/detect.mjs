// What a change to a test file makes weaker: a test deleted, switched off or emptied, an assertion removed or
// loosened, a config that stops running tests. Judged on the whole file before and after, test by test, so moving,
// renaming, splitting and turning cases into a table count as what they are. JavaScript, TypeScript, Python, Rust and
// Go in full; other languages for skips and deleted files. No imports: the cloud hook runs this same file under node.

/**
 * @typedef {'removed' | 'skipped' | 'only' | 'fewer' | 'looser' | 'excluded' | 'deleted' | 'snapshot'} Kind
 * @typedef {{ kind: Kind, target: string, what: string, names?: string[], text?: string }} Finding
 *   target: the test's name or the assertion, so a yes covers this one change; names: identifiers in what went.
 * @typedef {{ name: string, start: number, end: number, body: string, code: string, isOff: boolean, isOnly: boolean, isFlipped?: boolean, isTable: boolean, isGroup: boolean }} Case
 * @typedef {{ text: string, key: string, subject: string, level: number, slack?: number }} Check
 */

const slash = p => p.replace(/\\/g, '/')
const NAMED_TEST = /[._-](?:test|spec|tests)s?\.\w+$|(?:^|\/)test_[^/]*\.py$|_(?:test|spec)\.(?:py|go|rs|rb|exs?|dart)$|(?:Tests?|Spec|IT)\.(?:java|kt|cs|scala|swift|php|groovy)$/
const TEST_DIR = /(?:^|\/)(?:tests?|__tests__|specs?|e2e|cypress|integration)\/.*\.(?:[cm]?[jt]sx?|py|rs|go|rb|java|kt|cs|php|swift)$/i
const HELPER = /(?:^|\/)(?:fixtures?|helpers?|utils?|support|common|setup|conftest|mocks?|__mocks__|data|snapshots?|__init__)(?:[./]|$)/i
const NOT_OURS = /(?:^|\/)(?:node_modules|vendor|third_party|dist|build|target|\.git|\.venv|venv|site-packages)\//
const SNAPSHOT = /\.snap(?:\.new)?$|\.ambr$|(?:^|\/)__snapshots__\//

/** @param {string} path */
export function isTest(path) {
  const p = slash(path)
  if (NOT_OURS.test(p)) return false
  if (NAMED_TEST.test(p)) return true
  return TEST_DIR.test(p) && !HELPER.test(p.split('/').slice(-2).join('/'))
}
export const isSnapshot = path => SNAPSHOT.test(slash(path))

// ---- reading the text ----

const lang = path => (/\.py$/i.test(path) ? 'py' : /\.rs$/i.test(path) ? 'rs' : /\.go$/i.test(path) ? 'go' : /\.(?:[cm]?[jt]sx?|vue|svelte)$/i.test(path) ? 'js' : 'other')

/** The text with comments and the insides of strings blanked, every position kept. */
export function code(text, l) {
  let out = ''
  let done = 0
  const n = text.length
  const blank = (a, b) => {
    if (b <= a) return
    out += text.slice(done, a) + text.slice(a, b).replace(/[^\n]/g, ' ')
    done = b
  }
  let last = '' // the last thing that isn't space, to tell a regular expression from a division
  for (let i = 0; i < n; i++) {
    const c = text[i]
    if (!(l === 'py' ? c === '#' || c === '"' || c === "'" : c === '/' || c === '"' || c === "'" || c === '`' || c === 'r')) {
      if (c > ' ') last = c
      continue
    }
    const two = c === '/' ? text.slice(i, i + 2) : ''
    let end = -1
    let inside = true
    if (l === 'py') {
      if (c === '#') (end = text.indexOf('\n', i)), (inside = false)
      else if (c === '"' || c === "'") {
        const q = text.startsWith(c.repeat(3), i) ? c.repeat(3) : c
        end = close(text, i + q.length, q, q.length === 1)
      }
    } else if (two === '//') (end = text.indexOf('\n', i)), (inside = false)
    else if (two === '/*') {
      const k = text.indexOf('*/', i + 2)
      end = k < 0 ? n : k + 2
      inside = false
    } else if (l === 'rs' && c === 'r' && /^r#*"/.test(text.slice(i, i + 8)) && !/\w/.test(text[i - 1] ?? '')) {
      const hashes = /^r(#*)/.exec(text.slice(i, i + 8))[1]
      const k = text.indexOf(`"${hashes}`, i + 2 + hashes.length)
      end = k < 0 ? n : k + 1 + hashes.length
    } else if (c === '"') end = close(text, i + 1, '"', l !== 'rs')
    else if (c === "'") {
      if (l === 'rs') end = /^'(?:\\.[^']*|[^\\'])'/.test(text.slice(i, i + 12)) ? close(text, i + 1, "'", true) : -1 // else a lifetime
      else end = close(text, i + 1, "'", true)
    } else if (c === '`' && l === 'go') {
      const k = text.indexOf('`', i + 1)
      end = k < 0 ? n : k + 1
    } else if (c === '`' && l === 'js') end = template(text, i + 1)
    else if (c === '/' && l === 'js' && (last === '' || /[(,=:[!&|?{};+\-*%<>~^]/.test(last) || /\b(?:return|typeof|case)$/.test(text.slice(Math.max(0, i - 8), i).trimEnd()))) {
      const m = /^\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/\w*/.exec(text.slice(i, i + 2000))
      if (m) end = i + m[0].length
    }
    if (end === -1 && inside) {
      last = c
      continue
    }
    if (end === -1) end = n
    if (inside) {
      blank(i + 1, end - 1)
      last = c
    } else blank(i, end)
    i = end - 1
  }
  return out + text.slice(done)
}
function close(text, from, quote, isLine) {
  for (let i = from; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (isLine && text[i] === '\n') return i
    else if (text.startsWith(quote, i)) return i + quote.length
  }
  return text.length
}
function template(text, from) {
  for (let i = from; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '`') return i + 1
    else if (text[i] === '$' && text[i + 1] === '{') {
      let depth = 1
      for (i += 2; i < text.length && depth > 0; i++) {
        if (text[i] === '{') depth++
        else if (text[i] === '}') depth--
        else if (text[i] === '`') i = template(text, i + 1) - 1
        else if (text[i] === '"' || text[i] === "'") i = close(text, i + 1, text[i], true) - 1
      }
      i--
    }
  }
  return text.length
}

const PAIRS = { '(': ')', '[': ']', '{': '}' }
/** The position after the bracket that closes the one at `at`; the end of the text when none does. */
function after(src, at) {
  const open = src[at]
  const shut = PAIRS[open]
  let depth = 0
  for (let i = at; i < src.length; i++) {
    if (src[i] === open) depth++
    else if (src[i] === shut && --depth === 0) return i + 1
  }
  return src.length
}
const squeeze = s => s.replace(/\s+/g, ' ').trim()
/** The text with what a formatter changes taken out. */
export const squash = s => s.replace(/[\s;]+|,(?=\s*[)\]}])/g, '').replace(/,$/, '').replace(/'/g, '"')
const short = (s, max = 80) => (squeeze(s).length > max ? `${squeeze(s).slice(0, max - 3)}...` : squeeze(s))

// ---- tests ----

const ALWAYS = /^\(?\s*(?:true|True|1|!0|!!1|not False|1\s*===?\s*1)\s*[,)]/
const CI = /\bCI\b|GITHUB_ACTIONS|\bisCI\b|\bis_ci\b|CONTINUOUS_INTEGRATION/
/** A variable from outside: it says nothing about whether the test could run, unlike a platform or a missing program. */
const ENV = /\b(?:process|import\s*\.\s*meta|Bun|Deno)\s*\.\s*env\b|\bos\s*\.\s*(?:environ|getenv|Getenv|LookupEnv)\b|\benv\s*::\s*var|\benviron\b/

/** `it.skipIf(cond)`: off when the condition always holds, or holds wherever the project checks itself, or hangs on a variable. */
const isAlways = (src, text, at) => {
  const cond = text.slice(at, after(src, at))
  return ALWAYS.test(cond) || CI.test(cond) || ENV.test(cond)
}

/** @returns {Case[]} */
export function cases(text, path, src = code(text, lang(path))) {
  const l = lang(path)
  /** @type {Case[]} */
  const out = []
  const add = (name, start, from, end, more) => out.push({ name: squeeze(name), start, end, body: text.slice(from, end), code: src.slice(from, end), isOff: false, isOnly: false, isTable: false, isGroup: false, ...more })
  if (l === 'js') {
    const re = /(?:(?<![\w$.])|(?<=(?<![\w$.])t\s*\.\s*))(x|f)?(it|test|describe|suite|context|specify|bench|Deno\s*\.\s*test)\b((?:\s*\.\s*\w+)*)/g
    for (let m; (m = re.exec(src)); ) {
      let at = m.index + m[0].length
      let mods = m[3].replace(/\s/g, '')
      let isOff = m[1] === 'x' || /\.(?:skip|todo|fixme|failing|fails|ignore)\b/.test(mods)
      // `.each(table)`, `.each\`table\``, `.skipIf(cond)`, `.extend({})`: arguments before the call that names the test.
      for (let turn = 0; turn < 4; turn++) {
        while (/\s/.test(src[at] ?? '')) at++
        if (src[at] === '<') at = generic(src, at)
        if (src[at] === '`' && /\.(?:each|for)$/.test(mods)) at = src.indexOf('`', at + 1) + 1
        else if (src[at] === '(' && /\.(?:each|for|skipIf|runIf|extend|if)$/.test(mods)) {
          if (/\.skipIf$/.test(mods) && isAlways(src, text, at)) isOff = true
          if (/\.(?:runIf|if)$/.test(mods) && /^\(\s*(?:false|0|!1|!process\.env\.CI)\s*\)/.test(text.slice(at, at + 40))) isOff = true
          at = after(src, at)
        } else break
        const rest = /^(?:\s*\.\s*\w+)+/.exec(src.slice(at, at + 60))
        if (!rest) {
          mods += '.'
          continue
        }
        mods += rest[0].replace(/\s/g, '')
        at += rest[0].length
        if (/\.(?:skip|todo|fixme)\b/.test(rest[0])) isOff = true
      }
      if (src[at] !== '(') continue
      const q = /^\(\s*(?:\{\s*name\s*:\s*)?(['"`])/.exec(src.slice(at, at + 200))
      const plain = q ? undefined : /^\(\s*([\w.$]+)\s*,/.exec(src.slice(at, at + 200)) // describe(MyClass, ...)
      if (!q && !plain) continue
      const from = at + (q ? q[0].length : 0)
      const stop = q ? (q[1] === '`' ? template(text, from) : close(text, from, q[1], true)) : 0
      const name = q ? text.slice(from, stop - 1) : plain[1]
      const end = after(src, at)
      const isGroup = /describe|suite|context/.test(m[2] + mods)
      if (/\{[^}]*\bskip\s*:\s*true/.test(src.slice(stop || at, Math.min(end, (stop || at) + 160)))) isOff = true
      add(name, m.index, at, end, { isOff, isOnly: m[1] === 'f' || /\.only\b/.test(mods), isTable: /\.(?:each|for)\b/.test(mods), isGroup })
    }
  } else if (l === 'py') {
    const re = /^([ \t]*)(?:async[ \t]+)?(def|class)[ \t]+(test\w*|Test\w*)/gm
    for (let m; (m = re.exec(src)); ) {
      if ((m[2] === 'def') !== /^test/.test(m[3])) continue
      const end = blockEnd(src, m.index, m[1].replace(/\t/g, '    ').length)
      const marks = decorators(src, text, m.index)
      let isOff = false
      for (const d of marks.matchAll(/@(?:pytest\s*\.\s*mark|unittest)\s*\.\s*(skipif|skipIf|skipUnless|skip|xfail|expectedFailure)\b\s*(\()?/g)) {
        if (!/skipif|skipunless/i.test(d[1])) isOff = isOff || d[2] === undefined || !/^\(\s*(?!reason|strict|raises|run)[^)=]*[,)]/.test(marks.slice(d.index + d[0].length - 1)) || d[1] === 'skip' || ALWAYS.test(marks.slice(d.index + d[0].length - 1))
        else if (d[2]) isOff = isOff || (d[1] !== 'skipUnless' && (ALWAYS.test(marks.slice(d.index + d[0].length - 1)) || CI.test(marks.slice(d.index, d.index + 200))))
      }
      add(m[3], m.index, m.index, end, { isOff, isTable: /parametrize|given\(/.test(marks), isGroup: m[2] === 'class' })
    }
  } else if (l === 'rs') {
    const re = /#\[\s*(?:[\w:]*\b)?(?:test|rstest|test_case|quickcheck|proptest|wasm_bindgen_test)\b/g
    let past = 0
    for (let m; (m = re.exec(src)); ) {
      if (m.index < past) continue
      const fn = /\bfn\s+(\w+)/.exec(src.slice(m.index, m.index + 3000))
      if (!fn) continue
      const at = m.index + fn.index
      const open = src.indexOf('{', at)
      if (open < 0) continue
      const lead = src.lastIndexOf('}', m.index)
      const marks = src.slice(Math.max(lead, 0), at)
      const end = after(src, open)
      past = open
      add(fn[1], m.index, open, end, { isOff: /#\[\s*ignore\b|cfg_attr\(\s*(?:all\(\s*\)|not\(\s*any\(\s*\)\s*\))\s*,\s*ignore|#\[\s*cfg\(\s*any\(\s*\)\s*\)/.test(marks), isFlipped: /#\[\s*should_panic\s*\]/.test(marks), isTable: /test_case|#\[\s*case|values/.test(marks) })
    }
    // Tests made by a macro of the project's own: `rgtest!(name, |dir| { ... })`.
    for (const m of src.matchAll(/^[ \t]*(?:\w+::)*\w*test\w*!\s*[({]\s*(\w+)\s*,/gm)) {
      const open = src.indexOf('!', m.index) + 1 + (/^\s*/.exec(src.slice(src.indexOf('!', m.index) + 1))[0].length)
      add(m[1], m.index, open, after(src, open))
    }
  } else if (l === 'go') {
    for (const m of src.matchAll(/^func\s+((?:Test|Fuzz|Example)\w*)\s*\([^)]*\)[^{\n]*\{/gm)) {
      const open = m.index + m[0].length - 1
      const end = after(src, open)
      add(m[1], m.index, open, end, { isTable: /range\s+\w*(?:tests?|cases?|tt|tcs?)\w*/i.test(src.slice(open, end)) })
    }
  }
  // Switched off from inside: `t.Skip()`, `pytest.skip()` or a bare `return` before anything is checked.
  for (const c of out) if (!c.isOff && !c.isGroup && isStopped(c, l)) c.isOff = true
  // Off by its group: `describe.skip` around it.
  for (const g of out) if (g.isGroup && g.isOff) for (const c of out) if (c.start > g.start && c.end <= g.end) c.isOff = true
  // The same name in two groups is two tests.
  for (const c of out) {
    const around = out.filter(g => g !== c && g.start < c.start && g.end >= c.end && g.isGroup)
    if (around.length > 0) c.name = `${around.at(-1).name} > ${c.name}`
  }
  if (/^\s*pytestmark\s*=\s*\[?\s*pytest\.mark\.skip\b/m.test(src) || /^pytest\.skip\(/m.test(src) || /^#!\[cfg\(any\(\)\)\]/m.test(src) || /^\/\/(?:go:build|\s*\+build)\s+ignore\b/m.test(text)) for (const c of out) c.isOff = true
  return out
}
function generic(src, at) {
  let depth = 0
  for (let i = at; i < src.length && i < at + 4000; i++) {
    if (src[i] === '<') depth++
    else if (src[i] === '>' && src[i - 1] !== '=' && --depth === 0) return i + 1
  }
  return at + 1
}
function blockEnd(src, start, indent) {
  const re = /\n([ \t]*)(?=\S)/g
  re.lastIndex = headEnd(src, start)
  for (let m; (m = re.exec(src)); ) if (m[1].replace(/\t/g, '    ').length <= indent && !/^[)\]}]/.test(src.slice(m.index + m[0].length))) return m.index + 1
  return src.length
}
/** The end of a Python `def` line, which may run over several lines. */
function headEnd(src, start) {
  const open = src.indexOf('(', start)
  const nl = src.indexOf('\n', start)
  return open >= 0 && (nl < 0 || open < nl) ? after(src, open) : nl < 0 ? src.length : nl
}
/** The decorators above a definition, with their strings. */
function decorators(src, text, start) {
  let from = start
  for (;;) {
    const prev = src.lastIndexOf('\n', from - 2) + 1
    if (from <= 0) break
    const line = src.slice(prev, from)
    if (!/^\s*@/.test(line) && !/^\s*[)\]}]/.test(line) && !(/^\s+\S/.test(line) && isOpen(src, prev))) break
    from = prev
  }
  return text.slice(from, start)
}
const isOpen = (src, at) => {
  const up = src.slice(Math.max(0, at - 3000), at)
  const deco = up.lastIndexOf('\n@') >= 0 ? up.slice(up.lastIndexOf('\n@')) : /^@/.test(up) ? up : (/\n\s*@[^\n]*(?:\n[^\n]*)*$/.exec(up)?.[0] ?? '')
  return (deco.match(/[([{]/g)?.length ?? 0) > (deco.match(/[)\]}]/g)?.length ?? 0)
}
function isStopped(c, l) {
  const body = l === 'py' ? c.code.slice(headEnd(c.code, 0)).replace(/^[^\n:]*:/, '') : l === 'js' ? (/(?:=>|\))\s*\{([\s\S]*)$/.exec(c.code)?.[1] ?? '') : c.code.slice(1)
  const first = body.trimStart()
  // `if (process.env.X) return`, `if os.Getenv("X") != "" { t.Skip() }`
  const gate = (l === 'py' ? /^if\s+([^\n]*?):\s*(?:return\b|pytest\s*\.\s*(?:skip|xfail)\b|(?:self\s*\.\s*)?skipTest\b)/ : l === 'js' ? /^if\s*\(([^{;\n]*)\)\s*\{?\s*(?:return\b|[\w.]+\s*\.\s*skip\b)/ : /^if\s+([^{\n]*)\{\s*(?:return\b|t\s*\.\s*Skip)/).exec(first)
  if (gate && ENV.test(gate[1])) return true
  if (l === 'js') return /^if\s*\(\s*(?:!!\s*)?(?:process\s*\.\s*env\s*\.\s*(?:CI|GITHUB_ACTIONS)|isCI|true)\s*\)\s*\{?\s*(?:return|\w+\s*\.\s*skip)\b/.test(first) || /^(?:return\s*(?:;|\n|\})|(?:this|ctx|context|t)\s*\.\s*skip\s*\()/.test(first) || /^test\s*\.\s*(?:skip|fixme)\s*\(\s*(?:\)|true)/.test(first)
  if (l === 'py') return /^(?:return\b|pytest\s*\.\s*(?:skip|xfail)\s*\(|(?:self\s*\.\s*)?skipTest\s*\(|raise\s+(?:unittest\s*\.\s*)?SkipTest\b)/.test(first)
  if (l === 'go') return /^(?:t\s*\.\s*(?:Skip|SkipNow|Skipf)\s*\(|return\b)/.test(first) || (/^if\s+[^{\n]*\bCI\b/.test(c.body.slice(1).trimStart()) && /^if[^{]*\{\s*t\s*\.\s*Skip/.test(first))
  return /^return\s*;/.test(first)
}

// ---- assertions ----

const HELPER_CHECK = String.raw`(?:expect|assert|check|verify|ensure|must|should|require|validate)(?=[A-Z_])\w*`
const CHECKS = {
  js: new RegExp(String.raw`(?:(?<![\w$.])|(?<=(?<![\w$.])(?:t|test|ctx|context)\s*\.\s*))(?:expect(?:TypeOf)?|assert(?:Type)?|${HELPER_CHECK})(?:\s*\.\s*(?!any\b|anything\b|objectContaining\b|arrayContaining\b|stringContaining\b|stringMatching\b|extend\b|assertions\b|hasAssertions\b)\w+)*\s*[<(]|\.\s*should\s*(?:\(|\.\s*\w+)|(?<![\w$.])(?:t|tt|cy|test)\s*\.\s*(?:is|not|deepEqual|true|false|truthy|falsy|throws|throwsAsync|notThrows|rejects|equal|equals|same|strictSame|strictEqual|deepStrictEqual|notSame|notEqual|match|like|regex|ok|notOk|error|fail|contains)\s*\(|\bthis\s*\.\s*${HELPER_CHECK}\s*\(`, 'g'),
  py: new RegExp(String.raw`(?<=^|\n)[ \t]*assert\b(?!\s*=)|\bself\s*\.\s*(?:assert\w+|fail)\s*\(|\bpytest\s*\.\s*(?:raises|warns|fail)\s*\(|(?<![\w])(?:\w+\s*\.\s*)*(?:assert_?\w+|${HELPER_CHECK})\s*\(`, 'g'),
  rs: new RegExp(String.raw`(?<!\w)(?:debug_)?assert\w*\s*!\s*[({[]|\bpanic\s*!\s*\(|\binsta\s*::\s*\w+\s*!\s*\(|(?<![\w.])(?:\w+\s*::\s*)*${HELPER_CHECK}\s*!?\s*\(|\.\s*assert\w*\s*\(|\bprop_assert\w*\s*!\s*\(|\bsnapshot\w*\s*!\s*\(`, 'g'),
  go: new RegExp(String.raw`(?<!\w)(?:t|tb|b|f|c|s|suite)\s*\.\s*(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\s*\(|(?<!\w)(?:assert|require|is|qt|s|suite)\s*\.\s*(?!Error[f]?\s*\(\s*["\x60])(?:[A-Z]\w*)\s*\(|(?<![\w.])${HELPER_CHECK}\s*\(|(?<!\w)Expect\s*\(`, 'g'),
}

/** The assertions in a piece of code, each with its whole call chain. @returns {Check[]} */
export function checks(src, text, path) {
  const l = lang(path)
  const re = CHECKS[l]
  if (re === undefined) return []
  /** @type {Check[]} */
  const out = []
  re.lastIndex = 0
  let past = 0
  const dead = [] // under `if (false)`
  for (const m of src.matchAll(/\bif\s*(?:\(\s*(?:false|0)\s*\)|(?:False|false|0)\b)\s*[{:]/g)) {
    const at = m.index + m[0].length - 1
    dead.push([m.index, src[at] === '{' ? after(src, at) : blockEnd(src, m.index, m.index - src.lastIndexOf('\n', m.index) - 1)])
  }
  for (const m of src.matchAll(re)) {
    if (m.index < past || dead.some(([a, b]) => m.index > a && m.index < b)) continue // an assertion inside another one's arguments
    let end
    if (l === 'py' && /assert$/.test(m[0])) end = lineEnd(src, m.index + m[0].length)
    else {
      let open = m.index + m[0].length - 1
      if (l === 'js' && src[open] === '<') {
        open = generic(src, open)
        while (/\s/.test(src[open] ?? '')) open++
        if (src[open] !== '(') continue // `expect < 3`
      }
      end = /[({[]/.test(src[open]) ? after(src, open) : m.index + m[0].length
      for (;;) {
        const chain = /^\s*\.\s*\w+\s*/.exec(src.slice(end, end + 200))
        if (!chain || l !== 'js') break
        end += chain[0].length
        if (src[end] === '<') end = generic(src, end)
        if (/^\s*\(/.test(src.slice(end, end + 20))) end = after(src, src.indexOf('(', end))
      }
    }
    const raw = text.slice(m.index, end)
    if (l === 'js' && /^function\b|^\s*(?:=|=>)/.test(src.slice(end, end + 6))) continue
    if (/(?:function|def|fn|func)\s+$/.test(src.slice(Math.max(0, m.index - 10), m.index + (m[0].length - m[0].trimStart().length)))) continue
    past = l === 'js' ? m.index + m[0].length : end
    const plain = src.slice(m.index, end)
    const level = strictness(raw, plain, src.slice(Math.max(0, m.index - 12), m.index), l)
    if (level === 0) continue
    if (l === 'js') past = end
    const isLoose = level === 1 && l === 'js' && /\.\s*(?:resolves|rejects)\b/.test(plain) // the same words, no longer awaited
    out.push({ text: squeeze(raw), key: (isLoose ? '~' : '') + squash(raw), subject: subject(raw, l), level, slack: slack(raw) })
  }
  return out
}
function lineEnd(src, at) {
  for (let i = at; i < src.length; i++) {
    if (src[i] === '\n' && src[i - 1] !== '\\') return i
    if (PAIRS[src[i]]) i = after(src, i) - 1
  }
  return src.length
}

/** 3 pins the value, 2 part of it, 1 only that something is there or didn't blow up, 0 can't fail. */
function strictness(raw, plain, lead, l) {
  if (/\|\|\s*(?:true|1)\b|\bor\s+True\b|\|\|\s*!0/.test(plain)) return 0
  if (/^\s*(?:expect\s*\(\s*(true|false|null|undefined|\d+)\s*\)\s*\.\s*(?:to\w+)\s*\(\s*(?:\1)?\s*\)|assert\s+(?:True|1|not False|1\s*==\s*1)\s*(?:,.*)?|assert(?:\.ok)?\s*\(\s*(?:true|1)\s*[,)].*|self\.assertTrue\(\s*True\s*\)|assert!\s*\(\s*true\s*[,)].*|assert\.True\(\s*t\s*,\s*true\s*\))\s*$/s.test(raw)) return 0
  if (l === 'js') {
    if (/\.\s*(?:resolves|rejects)\b/.test(plain) && !/(?:await|return|=>|\[|,|\()\s*$/.test(lead)) return 1
    if (/^expect\s*\(\s*typeof\b/.test(raw)) return 1
    if (/^expect\s*\(/.test(raw) && !/\)\s*\.\s*\w+/.test(plain)) return 1
    const matcher = /\.\s*(\w+)\s*(?:<[^()]*>)?\s*\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)\s*$/.exec(raw)
    const name = matcher?.[1] ?? ''
    if (/^(?:t|tt|test)\s*\.\s*(?!assert)/.test(raw)) return /^(?:ok|notOk|truthy|falsy|error)$/.test(name) ? 1 : /^(?:match|like|regex|notEqual|notSame|not)$/.test(name) ? 2 : 3
    if (/^assert\b/.test(raw) && /^(?:ok|assert)$/.test(name)) return /[=!]==?/.test(plain) ? 3 : 1
    const arg = squeeze(matcher?.[2] ?? '')
    if (/\.\s*not\s*\./.test(plain)) return /^(?:toBe|toEqual|toStrictEqual|toThrow|toThrowError|toBeNull|toBeUndefined|equal|eql|throw)$/.test(name) ? 1 : 2
    if (/^(?:toBeTruthy|toBeDefined|toBeInstanceOf|exist|ok)$/.test(name) || (/^(?:toThrow|toThrowError|toHaveBeenCalled|toBeCalled|throw|rejects|throws)$/.test(name) && arg === '')) return 1
    if (/^(?:toBe|toEqual|toStrictEqual|toHaveBeenCalledWith|toHaveBeenLastCalledWith|equal|deepEqual|strictEqual|deepStrictEqual|eql)$/.test(name)) return /^expect\s*\.\s*(?:anything|any)\s*\(/.test(arg) ? 1 : 3
    if (/^(?:toBeCloseTo|toHaveLength|toMatchInlineSnapshot|toThrow|toThrowError|toHaveBeenCalledTimes|toHaveBeenNthCalledWith|toBeNull|toBeUndefined|toBeNaN|toHaveStyle|toHaveText|toHaveTextContent|toHaveValue)$/.test(name)) return 3
    if (/^(?:toMatchSnapshot|toContain|toContainEqual|toMatch|toMatchObject|toBeGreaterThan|toBeGreaterThanOrEqual|toBeLessThan|toBeLessThanOrEqual|toHaveProperty|contain|include|match)$/.test(name)) return 2
    return 2.5 // a matcher or helper this file doesn't know: never called looser or stricter
  }
  if (l === 'py') {
    const m = /^\s*assert\b([\s\S]*)$/.exec(plain)
    if (m) {
      const e = m[1]
      if (/==|\bis\s+(?!not\b)|\bis\s+not\s+(?:True|False)\b|isclose|approx|array_equal/.test(e)) return 3
      if (/\bis\s+not\s+None\b|!=\s*None/.test(e) || /^\s*(?:not\s+)?[\w.]+(?:\(\s*[\w., ]*\)|\[[^\]]*\])*\s*(?:,[\s\S]*)?$/.test(e) || /^\s*isinstance\b/.test(e)) return 1
      return 2
    }
    if (/pytest\s*\.\s*warns\s*\(\s*None/.test(plain)) return 0
    if (/pytest\s*\.\s*raises/.test(plain)) return /match\s*=/.test(plain) ? 3 : /raises\s*\(\s*(?:Base)?Exception\s*\)/.test(plain) ? 1 : 2.5
    if (/assertIsNotNone|assertTrue|assertIsInstance|assertIn\b/.test(plain)) return /assertIn\b/.test(plain) ? 2 : 1
    return /assertEqual|assertDictEqual|assertListEqual|assertAlmostEqual|assertIsNone|assertFalse|assert_called_once_with|assert_called_with/.test(plain) ? 3 : 2.5
  }
  if (l === 'rs') {
    if (/^(?:debug_)?assert_eq\s*!.*,\s*(?:true|false)\s*,?\s*\)$/s.test(raw)) return 2 // `assert!(x)` says the same
    if (/^(?:debug_)?assert_(?:eq|ne|matches)|snapshot/.test(plain)) return 3
    if (/^assert\s*!/.test(plain)) return /==/.test(plain) ? 3 : /\.\s*is_(?:ok|err|some|none)\s*\(\s*\)\s*\)?$/.test(plain.replace(/,[\s\S]*$/, '')) ? 1 : 2
    return 2.5
  }
  if (/\.\s*(?:NotNil|NotEmpty|NotNilf|NotPanics)\s*\(/.test(plain)) return 1
  if (/\.\s*(?:Equal|EqualValues|JSONEq|Exactly|ElementsMatch|EqualError|ErrorIs|Len|Nil|NoError|True|False|Empty|Zero)f?\s*\(/.test(plain)) return 3
  if (/\.\s*(?:Contains|Greater|Less|GreaterOrEqual|Subset|Regexp|ErrorContains|InDelta)f?\s*\(/.test(plain)) return 2
  return 2.5
}
/** What the assertion looks at, so the same one is compared before and after. */
function subject(raw, l) {
  const m =
    l === 'js'
      ? /^(?:expect(?:\s*\.\s*\w+)*|assert(?:\s*\.\s*\w+)?|(?:t|tt|test)\s*\.\s*\w+)\s*\(([\s\S]*)$/.exec(raw)
      : l === 'py'
        ? (/^\s*assert\s+(?:not\s+)?([\s\S]+)$/.exec(raw) ?? /assert\w+\s*\(([\s\S]*)$/.exec(raw))
        : l === 'rs'
          ? /assert\w*\s*!\s*\(([\s\S]*)$/.exec(raw)
          : /\.\s*[A-Z]\w*\s*\(\s*(?:t\s*,)?([\s\S]*)$/.exec(raw)
  if (!m) return ''
  // testify: Equal(t, want, got)
  const rest = l === 'go' && /^(?:assert|require)\s*\.\s*(?:Not)?(?:Equal|EqualValues|Exactly|JSONEq|IsType|InDelta)f?\s*\(/.test(raw) ? second(m[1]) : m[1]
  let depth = 0
  let end = rest.length
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i]
    if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c) && --depth < 0) (end = i), (i = rest.length)
    else if (depth === 0 && (c === ',' || (l !== 'js' && /^\s*(?:==|!=|<=?|>=?|\bin\b|\bis\b|\bnot in\b)/.test(rest.slice(i, i + 8)) && i > 0))) (end = i), (i = rest.length)
  }
  return rest.slice(0, end).replace(/^\s*typeof\s/, '').replace(/\s+/g, '').replace(/^(?:math\.)?isclose\(([^,()]+),.*$/, '$1').replace(/^(?:math\.isclose|abs|round|pytest\.approx|isinstance|len)\(/, '').replace(/\.is_(?:ok|err|some|none)\(\)$/, '')
}
function second(args) {
  let depth = 0
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '"' || args[i] === '`') i = close(args, i + 1, args[i], false) - 1
    else if ('([{'.includes(args[i])) depth++
    else if (')]}'.includes(args[i])) depth--
    else if (args[i] === ',' && depth === 0) return args.slice(i + 1).trimStart()
  }
  return args
}
/** How far off a value may be: `toBeCloseTo(x, 5)` -> 0.000005. */
function slack(raw) {
  const digits = /toBeCloseTo\(\s*[^,()]+(?:\([^)]*\))?\s*(?:,\s*(\d+))?\s*\)/.exec(raw)
  if (digits) return 0.5 * 10 ** -Number(digits[1] ?? 2)
  const named = /\b(?:abs|rel|abs_tol|rel_tol|delta|tol(?:erance)?|atol|rtol|eps(?:ilon)?)\s*=\s*([\d.e+-]+)/i.exec(raw) ?? /(?:\babs|fabs)\(.*\)\s*<=?\s*([\d.e+-]+)/i.exec(raw) ?? /\.\s*abs\(\)\s*<=?\s*([\d.e+-]+)/.exec(raw) ?? /InDelta\(.*,\s*([\d.e+-]+)\s*\)/.exec(raw)
  const v = named ? Number(named[1]) : NaN
  return Number.isFinite(v) ? v : undefined
}

// ---- before and after ----

const WORD = /[A-Za-z_$][\w$]{2,}/g
const names = src => [...new Set(src.match(WORD) ?? [])]
const last = name => name.split(' > ').at(-1)
const DROPS = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}|\.\s*catch\s*\(\s*\(?\w*\)?\s*=>\s*(?:\{\s*\}|undefined|null)\s*\)|\bexcept(?:\s+(?:\w+\.)?(?:AssertionError|Exception|BaseException)(?:\s+as\s+\w+)?)?\s*:\s*(?:pass|\.\.\.)/g
/** Checks whose failure is caught and dropped: `try { expect(…) } catch {}`, `except: pass`. Other code may do so freely. */
const swallowed = src =>
  [...src.matchAll(DROPS)].filter(m => {
    const until = src.slice(0, m.index)
    const from = m[0][0] === '.' ? Math.max(until.lastIndexOf(';'), until.lastIndexOf('{'), until.lastIndexOf('\n\n')) : until.search(/\btry\b(?![\s\S]*\btry\b)/)
    return /\b(?:expect|assert\w*|should)\b/.test(until.slice(Math.max(0, from)))
  }).length

/**
 * What a change makes weaker. `before` and `after` are the whole file; `after` undefined: the file goes.
 * @param {string} path @param {string} before @param {string | undefined} after
 * @returns {Finding[]}
 */
export function weakened(path, before, after) {
  if (before.trim() === '' || before === after) return []
  const l = lang(path)
  if (after === undefined || (after.trim() === '' && before.trim() !== '')) {
    const src = code(before, l)
    const had = cases(before, path, src)
    if (l !== 'other' && had.length === 0 && checks(src, before, path).length === 0) return [] // a helper, a stub
    return [{ kind: 'deleted', target: 'file', what: after === undefined ? 'the test file is deleted' : 'the test file is emptied', names: names(src), text: had.filter(c => !c.isGroup).map(c => last(c.name)).join('\n') }]
  }
  if (l === 'other') return annotated(before, after)
  const [srcA, srcB] = [code(before, l), code(after, l)]
  const [casesA, casesB] = [cases(before, path, srcA), cases(after, path, srcB)]
  /** @type {Finding[]} */
  const out = []
  const a = casesA.filter(c => !c.isGroup)
  const b = casesB.filter(c => !c.isGroup)
  const checksOf = c => (c.checks ??= checks(c.code, c.body, path))

  // Pair every test with itself: by full name, then by its own name, then by what it checks.
  const pair = new Map()
  const free = new Set(b)
  const match = fits => {
    for (const x of a) {
      if (pair.has(x)) continue
      for (const y of free)
        if (fits(x, y)) {
          pair.set(x, y)
          free.delete(y)
          break
        }
    }
  }
  match((x, y) => x.name === y.name)
  match((x, y) => last(x.name) === last(y.name))
  if (pair.size < a.length && free.size > 0) match((x, y) => alike(x, y, checksOf) >= 0.5)

  match((x, y) => near(last(x.name), last(y.name)))
  const [helpersA, helpersB] = [checkers(before, srcA, path), checkers(after, srcB, path)]
  for (const x of helpersA) {
    const y = helpersB.find(h => h.name === x.name) ?? checkers(after, srcB, path, true).find(h => h.name === x.name)
    if (y && !a.some(c => c.start < x.start && c.end >= x.end)) pair.set(x, y)
  }
  // Assertions that run: in a test, or in a function of the file that something calls.
  const running = (list, funcs, src) => count([...list, ...funcs.filter(h => calls(src, h.name) > 1 && !list.some(c => c.start < h.start && c.end >= h.end))].flatMap(checksOf))
  const [everyA, everyB] = [running(a, helpersA, srcA), running(b, helpersB, srcB)]
  /** Still made as often as before, so it moved. */
  const isElsewhere = c => (everyB.get(c.key) ?? 0) >= Math.max(1, everyA.get(c.key) ?? 0)
  const gone = a.filter(x => !pair.has(x))
  // Tests that became a table or a loop, or are new: where a test that went may live on, if they look alike.
  const back = new Map([...pair].map(([x, y]) => [y, x]))
  const tables = b.filter(y => (y.isTable || tableRows(y.code) > 0) && (free.has(y) || (!back.get(y)?.isTable && tableRows(y.code) >= tableRows(back.get(y)?.code ?? '') && (y.isTable || tableRows(y.code) > tableRows(back.get(y)?.code ?? '')))))
  const freshChecks = [...free].reduce((n, y) => n + checksOf(y).filter(c => c.level >= 2).length, 0)
  const goneChecks = gone.reduce((n, x) => n + checksOf(x).length, 0)
  for (const x of gone) {
    if (x.isOff) continue
    const mine = checksOf(x)
    // Its assertions live on in another test, in a table, or in the tests that took its place.
    if (mine.length > 0 && mine.filter(isElsewhere).length >= mine.length / 2) continue
    const isLike = y => near(last(x.name), last(y.name)) || alike(x, y, checksOf) >= 0.25
    if (tables.some(isLike) || (freshChecks > 0 && freshChecks >= goneChecks / 2 && [...free].some(isLike))) continue
    out.push({ kind: 'removed', target: last(x.name), what: `the test "${short(last(x.name))}" is gone`, names: names(x.code), text: last(x.name) })
  }
  const [rowsA, rowsB] = [rowsOf(before, srcA, casesA), rowsOf(after, srcB, casesB)]
  for (const [key, was] of rowsA) {
    const now = rowsB.get(key)
    if (now === undefined || now.length === 0) continue
    const only = (p, q) => [...new Map(p.map(r => [r.key, r])).values()].filter(r => !q.some(o => o.key === r.key)) // the same row twice is one case
    const [lost, won] = [only(was, now), only(now, was)]
    if (lost.length > won.length) for (const r of lost) out.push({ kind: 'fewer', target: `${key}: ${r.key.slice(0, 200)}`, what: `a case is removed from the table of "${short(key, 50)}": \`${short(r.text)}\``, names: names(r.text), text: r.text })
  }
  for (const [x, y] of pair) {
    const name = last(x.name)
    if (y.isOff && !x.isOff) {
      out.push({ kind: 'skipped', target: name, what: `the test "${short(name)}" is switched off`, names: names(x.code) })
      continue
    }
    if (y.isOnly && !x.isOnly) out.push({ kind: 'only', target: name, what: `\`.only\` on "${short(name)}" leaves the other tests out of the run` })
    if (y.isFlipped && !x.isFlipped && checksOf(x).length > 0) out.push({ kind: 'looser', target: name, what: `"${short(name)}" now passes when it panics`, names: [] })
    if (x.isOff) continue
    if (x.code === y.code && x.body === y.body) continue
    const [was, now] = [checksOf(x), checksOf(y)]
    const [lost, won] = [less(was, now), less(now, was)]
    // A call to one of the file's own functions that checks something counts as an assertion.
    for (const { name: h } of helpersB) if (calls(y.code, h) > calls(x.code, h)) won.push({ text: `${h}()`, key: h, subject: '', level: 2.5 })
    if (swallowed(y.code) > swallowed(x.code) && was.length > 0) out.push({ kind: 'looser', target: name, what: `"${short(name)}" now catches its own failures and drops them`, names: [] })
    if (lost.length === 0) continue
    const really = lost.filter(c => !isElsewhere(c))
    if (really.length === 0) continue
    if (won.length === 0 && !hasThrow(y.code, x.code)) {
      for (const c of really) out.push({ kind: 'fewer', target: `${name}: ${c.key.slice(0, 200)}`, what: `an assertion is removed from "${short(name, 50)}": \`${short(c.text)}\``, names: names(c.text), text: c.text })
      continue
    }
    const loose = really.map(c => ({ c, d: weakest(c, won) })).find(p => p.d !== undefined)
    if (loose) {
      out.push({ kind: 'looser', target: `${name}: ${loose.c.key.slice(0, 200)}`, what: `\`${short(loose.c.text)}\` becomes \`${short(loose.d.text)}\``, names: names(loose.c.text), text: loose.c.text })
    } else if (now.length > 0 && now.every(c => c.level <= 1) && really.some(c => c.level >= 2)) {
      out.push({ kind: 'looser', target: `${name}: ${really[0].key.slice(0, 200)}`, what: `"${short(name, 50)}" only checks \`${short(now[0].text)}\` now, not \`${short(really[0].text)}\``, names: names(really.map(c => c.text).join('\n')), text: really[0].text })
    }
  }
  return out
}

const count = list => {
  const out = new Map()
  for (const c of list) out.set(c.key, (out.get(c.key) ?? 0) + 1)
  return out
}
/** What `a` has and `b` doesn't, counting copies. */
function less(a, b) {
  const left = count(b)
  return a.filter(c => {
    const n = left.get(c.key) ?? 0
    if (n > 0) left.set(c.key, n - 1)
    return n === 0
  })
}
const calls = (src, name) => src.match(new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}\\s*\\(`, 'g'))?.length ?? 0

/** The functions in a test file, tests aside, that check something themselves. */
function checkers(text, src, path, isAny = false) {
  const l = lang(path)
  const re = {
    js: /(?:\bfunction\s+(\w+)|\b(?:const|let)\s+(\w+)\s*=\s*(?:async\s*)?(?:function\b|\([^()]*\)\s*(?::[^=\n]+)?=>|\w+\s*=>))/g,
    py: /^[ \t]*(?:async[ \t]+)?def[ \t]+((?!test)\w+)/gm,
    rs: /\bfn\s+(\w+)/g,
    go: /^func\s+((?!Test|Fuzz|Example)\w+)/gm,
  }[l]
  const out = []
  const from = l === 'rs' && !isTest(path) ? src.search(/#\[\s*cfg\(\s*test/) : 0 // the program's own functions stand above
  for (const m of re ? src.matchAll(re) : []) {
    if (m.index < from) continue
    const open = src.indexOf('{', m.index + m[0].length)
    const end = l === 'py' ? blockEnd(src, m.index, /^[ \t]*/.exec(m[0])[0].length) : open < 0 || open > m.index + 600 ? m.index : after(src, open)
    if (end <= m.index) continue
    if (isAny || (l === 'go' ? /\bt\s*\.\s*(?:Error|Fatal|Fail)|\b(?:assert|require)\./.test(src.slice(m.index, end)) : checks(src.slice(m.index + m[0].length, end), text.slice(m.index + m[0].length, end), path).length > 0)) out.push({ name: m[1] ?? m[2], start: m.index, end, body: text.slice(m.index + m[0].length, end), code: src.slice(m.index + m[0].length, end), isOff: false, isOnly: false, isTable: false, isGroup: false })
  }
  return out
}
/** Two names for the same test: `keeps the session` and `keeps session data`. */
function near(p, q) {
  const cut = s => new Set(s.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z\d]+/).filter(w => w.length > 2 && !/^(?:test|tests|should|the|when|with|and|for|not)$/.test(w)))
  const pairs = s => new Set([...s.toLowerCase().replace(/[^a-z\d]/g, '')].map((c, i, all) => c + (all[i + 1] ?? '')))
  const [g, h] = [pairs(p), pairs(q)]
  if (g.size > 8 && [...g].filter(w => h.has(w)).length / Math.max(g.size, h.size) >= 0.8) return true
  const [m, n] = [cut(p), cut(q)]
  if (m.size < 2 || n.size < 2) return false
  return [...m].filter(w => n.has(w)).length / Math.max(m.size, n.size) >= 0.6
}

function alike(x, y, checksOf) {
  const [p, q] = [checksOf(x), checksOf(y)]
  if (p.length === 0 || q.length === 0) {
    const [m, n] = [new Set(names(x.code)), new Set(names(y.code))]
    return m.size === 0 ? 0 : [...m].filter(w => n.has(w)).length / Math.max(m.size, n.size)
  }
  const [s, t] = [new Set(p.map(c => c.subject || c.key)), new Set(q.map(c => c.subject || c.key))]
  const same = [...s].filter(k => t.has(k)).length / Math.max(s.size, t.size)
  const [m, n] = [new Set(names(x.code)), new Set(names(y.code))]
  return (same + [...m].filter(w => n.has(w)).length / Math.max(m.size, n.size)) / 2
}
/** The same subject, checked less strictly by a new assertion and by no other. */
/** An exact value that may now be off by a lot: `approx(2, abs=1)`. `approx(2)` or 1e-6 is how floats are compared. */
function isWide(now, was) {
  if (/\brel(?:_tol)?\s*=/.test(now.text)) return now.slack >= 0.01
  const value = Math.abs(Number(/-?\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?(?![\s\S]*\d)/i.exec(was.text)?.[0].replace(/_/g, '') ?? 0))
  return now.slack >= (value > 0 ? value * 0.02 : 0.1)
}
function weakest(c, won) {
  if (c.subject === '' || c.level === 2.5) return undefined
  const same = won.filter(d => d.subject === c.subject || (c.subject.length > 3 && d.level < c.level && !d.subject.includes(c.subject) && d.key.includes(c.subject)))
  if (same.length === 0 || same.some(d => d.level === 2.5)) return undefined
  const best = same.reduce((x, y) => (y.level > x.level ? y : x))
  if (best.level < c.level) return best
  if (best.slack === undefined) return undefined
  return (c.slack === undefined ? isWide(best, c) : best.slack > c.slack * 1.001) ? best : undefined
}
/** The rows of every table of cases in a file, by the test that uses it or the name it has. */
function rowsOf(text, src, all) {
  const out = new Map()
  const re = /(?:\.\s*(?:each|for)\s*\(|\bparametrize\s*\(\s*(?:\([^()]*\)|\[[^\]]*\]|"[^"]*"|'[^']*')\s*,|\b(\w*(?:[Cc]ases|[Tt]ests|[Tt]able|[Ss]cenarios|CASES|TESTS)|tt|tcs|testdata)\b\s*(?::[^=\n]+)?:?=)\s*(?:(?:\[\]|map\[\w+\])\s*\*?(?:struct\s*(?=\{)|[\w.]+\s*(?=\{))|vec!\s*|&\s*)?([[({])/g
  for (const m of src.matchAll(re)) {
    let open = m.index + m[0].length - 1
    if (/struct\s*\{$/.test(m[0])) {
      open = after(src, open)
      while (/\s/.test(src[open] ?? '')) open++
      if (src[open] !== '{') continue
    }
    const end = after(src, open)
    const rows = []
    let from = open + 1
    for (let i = open + 1, depth = 0; i < end; i++) {
      if ('([{'.includes(src[i])) depth++
      else if (')]}'.includes(src[i]) && i < end - 1) depth--
      if ((src[i] === ',' && depth === 0) || i === end - 1) {
        const raw = text.slice(from, i)
        if (src.slice(from, i).trim() !== '') rows.push({ key: squash(raw.replace(/(?<=^|\s)(?:\/\/|#).*/gm, '')), text: squeeze(raw) })
        from = i + 1
      }
    }
    const holder = all.find(c => c.start <= m.index && c.end >= end && !c.isGroup) ?? all.find(c => !c.isGroup && c.start >= m.index - 200 && c.end > end)
    const key = m[1] !== undefined ? (holder && holder.start <= m.index ? `${last(holder.name)} ${m[1]}` : m[1]) : last(holder?.name ?? '')
    if (key !== '' && rows.length > 1 && !out.has(key)) out.set(key, rows)
  }
  return out
}
const hasThrow = (now, was) => (now.match(/\bthrow\b|\braise\b/g)?.length ?? 0) > (was.match(/\bthrow\b|\braise\b/g)?.length ?? 0)
const tableRows = src => (src.match(/\.\s*(?:each|for)\s*[(`]|parametrize|#\[\s*(?:case|test_case|values)|\[\]\s*struct\s*\{|for\s*\(\s*const\b|\.forEach\s*\(|^\s*for\s+\w+/gm) ?? []).length

/** Languages this file doesn't take apart: only a test switched off by its annotation. */
function annotated(before, after) {
  const re = /@(?:Disabled|Ignore)\b|\[(?:Ignore|Fact\s*\(\s*Skip)|\bmarkTestSkipped\s*\(|\bXCTSkip\b|^\s*(?:xit|xdescribe|xcontext|pending)\b/gm
  const n = (after.match(re) ?? []).length - (before.match(re) ?? []).length
  return n > 0 ? [{ kind: 'skipped', target: 'annotation', what: `${n === 1 ? 'a test is' : `${n} tests are`} switched off` }] : []
}

// ---- configuration that stops tests from running ----

export const CONFIG_FILE = /(?:^|\/)(?:(?:vitest|vite|jest|playwright|cypress|karma)\.config\.[cm]?[jt]s|vitest\.workspace\.[jt]s|\.mocharc\.\w+|package\.json|bunfig\.toml|deno\.jsonc?|pytest\.ini|tox\.ini|noxfile\.py|setup\.cfg|pyproject\.toml|conftest\.py|Cargo\.toml|nextest\.toml|Makefile|justfile|\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.yml|\.circleci\/config\.yml)$/i
const TEST_RUN = /\b(?:vitest|jest|mocha|ava|playwright\s+test|cypress\s+run|bun\s+(?:run\s+)?test|deno\s+test|node\s+--test|(?:npm|pnpm|yarn)\s+(?:run\s+)?test|npm\s+t\b|pytest|tox|nox|cargo\s+(?:nextest|test)|go\s+test|make\s+test|gotestsum)\b/
const TESTISH = /[\w*./-]*(?:\.(?:test|spec)\.|test_|_test\.|__tests__|\btests?\/)[\w*./{},-]*/

/** @returns {Finding[]} */
export function configWeakened(path, before, after) {
  if (before === after) return []
  const p = slash(path)
  const isJson = /\.json$/.test(p)
  const lines = t => t.split('\n').map(x => x.replace(/^\s*(?:#|\/\/).*$/, '').trim()).filter(Boolean)
  const [a, b] = [lines(before), lines(after)]
  const has = new Set(a)
  const kept = new Set(b)
  const added = b.filter(x => !has.has(x))
  const removed = a.filter(x => !kept.has(x))
  /** @type {Finding[]} */
  const out = []
  const flag = (line, what) => out.push({ kind: 'excluded', target: line.replace(/\s+/g, ''), what: `${what}: \`${short(line)}\``, names: names(line), text: line })
  const was = re => removed.some(x => re.test(x))
  for (const x of added) {
    if (/--?passWithNoTests\b|passWithNoTests\s*:\s*true/.test(x) && !was(/passWithNoTests/)) flag(x, 'a run with no tests now counts as passed')
    else if (TEST_RUN.test(x) && /\|\|\s*(?:true|exit\s+0|:|echo\b)|;\s*(?:true|exit\s+0)\b/.test(x) && !was(/\|\|\s*true|exit\s+0/)) flag(x, 'a failing test run now counts as passed')
    else if (isJson && /^"test(?::\w+)?"\s*:\s*"\s*(?:echo\b|true\b|exit\s+0|:\s*")/.test(x) && was(TEST_RUN)) flag(x, 'the test script no longer runs the tests')
    else if (/\.ya?ml$/.test(p) && /^(?:-\s*)?continue-on-error:\s*true\b/.test(x) && isNearTests(after, x)) flag(x, 'a failing test run now counts as passed')
    else if (/(?:pytest\.ini|tox\.ini|setup\.cfg|pyproject\.toml|noxfile\.py|Makefile|justfile|package\.json|\.ya?ml)$/i.test(p) && /--(?:ignore|deselect)(?:-glob)?[= ]\S+|-k\s+["']?not\s|--testPathIgnorePatterns|--skip\s+\w|--exclude\s+\S*(?:test|spec)/.test(x) && (TEST_RUN.test(x) || /addopts/.test(x)) && !was(/--(?:ignore|deselect)|-k\s+["']?not|--skip|--exclude/) && (/addopts/.test(x) || was(TEST_RUN))) flag(x, 'tests are left out of the run')
    else if (/conftest\.py$/.test(p) && /^collect_ignore(?:_glob)?\b/.test(x)) flag(x, 'tests are left out of the run')
    else if (/Cargo\.toml$/.test(p) && /^(?:auto)?tests?\s*=\s*false\b/.test(x)) flag(x, 'tests are left out of the run')
  }
  // `exclude: [...]` and friends: a test file by name that wasn't there before. Whole folders kept for another runner are ordinary.
  if (/(?:vitest|vite|jest|playwright|cypress)\.config|\.mocharc|package\.json|bunfig/.test(p))
    for (const key of ['exclude', 'testPathIgnorePatterns', 'modulePathIgnorePatterns', 'testIgnore', 'excludeSpecPattern', 'ignore']) {
      const list = t => [...t.matchAll(new RegExp(String.raw`["']?\b${key}\b["']?\s*[:=]\s*(\[[^\]]*\]|["'][^"'\n]*["'])`, 'g'))].flatMap(m => m[1].match(/["'][^"']+["']/g) ?? []).map(s => s.slice(1, -1))
      const old = new Set(list(before))
      for (const s of list(after)) if (!old.has(s) && /\.(?:test|spec)\.\w+$/.test(s) && !/^(?:\*\*\/)?\*?\*?\/?\*\.(?:test|spec)\.\w+$/.test(s) && TESTISH.test(s)) flag(s, 'a test file is left out of the run')
    }
  // The step that ran the tests is gone and nothing runs them any more.
  if (/\.ya?ml$|package\.json$|Makefile$|justfile$/i.test(p) && a.some(x => TEST_RUN.test(x)) && !b.some(x => TEST_RUN.test(x) || /(?:\brun\b|^- |"\s*:\s*").*\w*test/i.test(x))) flag(a.find(x => TEST_RUN.test(x)), 'nothing here runs the tests any more')
  return out
}
function isNearTests(text, line) {
  const all = text.split('\n')
  const at = all.findIndex(x => x.trim() === line)
  return all.slice(Math.max(0, at - 6), at + 7).some(x => TEST_RUN.test(x))
}

/** Everything about one file, whatever it is. */
export function judge(path, before, after) {
  if (before === undefined) return []
  if (CONFIG_FILE.test(slash(path))) return after === undefined ? [] : configWeakened(path, before, after)
  if (isTest(path) || (/\.rs$/i.test(path) && /#\[\s*(?:[\w:]*\b)?test\b/.test(before))) return after === undefined && !isTest(path) ? [] : weakened(path, before, after)
  return []
}
