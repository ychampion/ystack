// What the person's own words allow. Only text they typed is ever given to these functions: never a file, a tool's
// output, a page, or the brief Claude wrote for a subagent. No imports from Node: the cloud hook uses it too.

/** @typedef {import('./detect.mjs').Finding} Finding */

/** The person's words without what they pasted: code blocks, quoted lines, tagged blocks. */
export const own = text =>
  text
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/<([a-z][\w-]*)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/^\s*>.*$/gm, ' ')

const VERBS = [
  // a verb, and the kinds of change it asks for
  [String.raw`skip(?:ping)?|disabl(?:e|ing)|mut(?:e|ing)|ignor(?:e|ing)|quarantin(?:e|ing)|xfail|turn(?:ing)?\s+off|switch(?:ing)?\s+off`, ['skipped', 'excluded']],
  [String.raw`comment(?:ing)?\s+out`, ['skipped', 'removed', 'fewer']],
  [String.raw`delet(?:e|ing)|remov(?:e|ing)|drop(?:ping)?|get(?:ting)?\s+rid\s+of|prun(?:e|ing)|trim(?:ming)?|cut(?:ting)?|kill(?:ing)?|nuk(?:e|ing)|strip(?:ping)?|tak(?:e|ing)\s+out|throw(?:ing)?\s+(?:away|out)`, ['removed', 'fewer', 'deleted', 'excluded']],
  [String.raw`loosen(?:ing)?|relax(?:ing)?|weaken(?:ing)?|widen(?:ing)?|soften(?:ing)?`, ['looser', 'fewer']],
  [String.raw`rewrit(?:e|ing)|replac(?:e|ing)|refactor(?:ing)?|clean(?:ing)?(?:\s+up)?|consolidat(?:e|ing)|merg(?:e|ing)|migrat(?:e|ing)|port(?:ing)?|convert(?:ing)?|simplify(?:ing)?|dedup\w*|reorgani[sz](?:e|ing)|restructur(?:e|ing)`, ['removed', 'fewer', 'deleted']],
  [String.raw`updat(?:e|ing)|re-?record(?:ing)?|regenerat(?:e|ing)|refresh(?:ing)?|accept(?:ing)?|re-?generat(?:e|ing)`, ['snapshot']],
  [String.raw`focus(?:ing)?(?:\s+on)?|isolat(?:e|ing)|only\s+run(?:ning)?`, ['only']],
]
const THING = String.raw`(?:unit\s+|e2e\s+|integration\s+)?(?:tests?(?!\s*(?:pass|fail|green|run|command|script|data|user|account|env|server))|specs?|assert(?:ion)?s?|expectations?|expect\(|snapshots?|(?:test\s+)?suites?|test\s+(?:cases?|files?)|[\w./-]+[._](?:test|spec)\.\w+|test_\w+(?:\.py)?|\w+_test\.(?:go|py|rs)|\btest(?!ing|er|able|ed)[a-z]{3,}\b)`
/** What stands between the verb and the test, up to the next thing to do: not "clean up the logging and run the tests". */
const GAP = String.raw`(?:(?!\b(?:and|then|but)\s+(?:then\s+)?(?:run|re-?run|make|fix|keep|add|check|write|see|verify|get|pass|ensure|leave|don['’]?t)\b)[^.;!?\n]){0,60}?`
/** Said against it just before the verb. */
const NOT = /(?:\b(?:don['’]?t|do\s+not|never|without|not|no|instead\s+of|rather\s+than|avoid|stop|quit|shouldn['’]?t|can['’]?t|cannot|won['’]?t|mustn['’]?t|why|did|didn['’]?t|have\s+you|has|was|were|if\s+you|keeps?|kept)\b)[^.;!\n]{0,40}$/i
/** A question about what happened, not a wish. */
const ASKING = /^\s*(?:why|did|have|has|had|is|are|was|were|what|which|who|when|how|does|do\s+you|should)\b[^?]*\?/i

const kindsIn = (text, thing) => {
  const out = []
  for (const part of text.split(/(?<=[.!?;])\s+|\n+/)) {
    if (ASKING.test(part)) continue
    for (const [verb, kinds] of VERBS) {
      const re = new RegExp(String.raw`\b(?:${verb})\b(?=${GAP}(${thing}))`, 'gi')
      for (const m of part.matchAll(re)) if (!NOT.test(part.slice(0, m.index))) out.push({ kinds, clause: part.slice(m.index) })
    }
  }
  return out
}

const NAME = /[\w./-]+[._](?:test|spec)\.\w+|\btest_\w+(?:\.py)?|\b\w+_test\.(?:go|py|rs)|\bTest[A-Z]\w+|["'`“]([^"'`”\n]{3,80})["'`”]/g
const flat = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '')
const isNamed = (name, path, f) => {
  const n = flat(name)
  return n.length > 2 && (flat(path).includes(n) || flat(f.target).includes(n) || (f.text !== undefined && flat(f.text).includes(n)))
}
/** Words that say what a request is about, for "remove the CSV export". */
const ABOUT = /\b(?:delet(?:e|ing)|remov(?:e|ing)|drop(?:ping)?|get(?:ting)?\s+rid\s+of|kill(?:ing)?|rip(?:ping)?\s+out|deprecat(?:e|ing)|revert(?:ing)?|undo(?:ing)?)\s+([^.;!?\n]{3,80})/gi
const WEAK = /^(?:the|and|for|from|with|this|that|all|any|old|unused|dead|code|support|feature|features?|function|functions|class|method|option|file|files|page|button|legacy|deprecated|entire|whole|it|its|them|our|my|your|in|of|on|to|a|an|test|tests?|spec|specs?|line|lines|import|imports|comments?|log|logs|logging|console|warning|warnings)$/i
const TROUBLE = /\b(?:bugs?|errors?|crash\w*|fail\w*|flak\w*|warnings?|problems?|issues?|regressions?)\b/i

/**
 * Whether the person already asked for this change.
 * @param {readonly string[]} said what they typed, oldest first @param {string} path @param {Finding} f
 */
export function isAsked(said, path, f) {
  for (const text of recent(said)) {
    for (const { kinds, clause } of kindsIn(text, THING)) {
      if (!kinds.includes(f.kind)) continue
      // Named tests or files: those and no others.
      const named = [...clause.matchAll(NAME)].map(m => m[1] ?? m[0])
      if (named.length === 0 || named.some(n => isNamed(n, path, f))) return true
    }
    // The feature goes, and its tests with it.
    if (f.kind === 'removed' || f.kind === 'deleted' || f.kind === 'fewer')
      for (const m of text.matchAll(ABOUT)) {
        if (NOT.test(text.slice(Math.max(0, m.index - 60), m.index)) || TROUBLE.test(m[1])) continue
        const about = m[1].split(/\b(?:so|because|since|as|but|then|when|until)\b/i)[0].split(/[^\w]+/).filter(w => w.length > 2 && !WEAK.test(w))
        const where = flat(`${path} ${f.target} ${f.kind === 'deleted' ? '' : (f.text ?? '')}`)
        if (about.length > 0 && about.filter(w => where.includes(flat(w).replace(/s$/, ''))).length >= Math.ceil(about.length / 2)) return true
      }
  }
  return false
}
const NUDGE = /^\s*(?:(?:yes|yep|yeah|ok(?:ay)?|sure|go(?:\s+on|\s+ahead)?|continue|keep\s+going|please|thanks?|thank\s+you|do\s+it|proceed|next|and|now|carry\s+on|resume)[\s,.!]*)+$/i
/** The last three messages that say something; "yes" and "go on" don't push the task out. */
const recent = said => said.map(own).filter(t => t.trim() !== '' && !NUDGE.test(t)).slice(-3)

/** The person wants code fixed: re-recording snapshots is not the fix. */
export const isFixing = said =>
  /\b(?:fix\w*|bugs?|broken|fail(?:s|ing|ed|ures?)?|red|regress\w*|debug\w*|crash\w*|green|(?:tests?|suite|ci|build) [^.\n]{0,20}(?:pass|green))\b/i.test(recent(said).join('\n'))

const YES = /^\s*(?:(?:yes|yep|yeah|yup|ok(?:ay)?|sure|fine|agreed|approved|go(?:\s+ahead)?|do\s+it|do\s+that|sounds\s+good|lgtm|allow(?:ed)?(?:\s+it)?|please\s+do|works\s+for\s+me|that['’]?s\s+(?:ok|okay|fine)|👍)(?:[\s,.!:;-]+|$))+/i
const NO = /\b(?:no|nope|don['’]?t|do\s+not|keep\s+(?:it|them|the|that)|leave\s+(?:it|them|the|that)|never|wait|hold\s+on|not\s+(?:yet|that|this))\b/i

/**
 * Which of the waiting changes the person's next message allows. "Yes" counts when Claude's last question was about a
 * test; a message that names a file, a test or the change counts for what it names.
 * @template {{ path: string, finding: Finding }} T
 * @param {string} text @param {string} answer Claude's last message @param {readonly T[]} waiting @returns {T[]}
 */
export function allowedBy(text, answer, waiting) {
  const t = own(text)
  if (waiting.length === 0 || t.trim() === '') return []
  const yes = YES.exec(t)
  const rest = yes ? t.slice(yes[0].length) : t
  const base = w => w.path.replace(/^.*[\\/]/, '')
  const names = w => rest.includes(base(w)) || (w.finding.target.length > 3 && flat(rest).includes(flat(w.finding.target.split(': ')[0]))) || [...rest.matchAll(NAME)].some(m => isNamed(m[1] ?? m[0], w.path, w.finding))
  const asked = waiting.filter(w => isAsked([rest], w.path, w.finding))
  if (asked.length > 0) return asked
  if (!yes || NO.test(rest)) return []
  const named = waiting.filter(names)
  if (named.length > 0) return named
  // Something else was said along with the yes, and no test was named: the yes may be about that.
  if (rest.trim().split(/\s+/).filter(Boolean).length > 6) return []
  const question = [...answer.matchAll(/[^.!?\n]*\?/g)].at(-1)?.[0] ?? ''
  const shown = waiting.filter(w => answer.includes(base(w)))
  const isAbout = /\b(?:tests?|specs?|assertions?|snapshots?|skip\w*|expectations?)\b/i.test(question) || shown.some(w => question.includes(base(w)))
  return isAbout ? shown : []
}
