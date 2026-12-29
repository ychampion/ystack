// What the person's own words allow. Only text they typed is ever given to these functions: never a file, a tool's
// output, a page, or the brief Claude wrote for a subagent. No imports from Node: the cloud hook uses it too.

/** @typedef {import('./detect.mjs').Finding} Finding */

/** The person's words without what they pasted: code blocks, quoted lines, tagged blocks. */
export const own = text =>
  text
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/<([a-z][\w-]*)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/^\s*>.*$/gm, ' ')

/** A verb, and the kinds of change it asks for. "Ignore" isn't one: it mostly means "leave it". */
const VERBS = [
  [/^(?:skip|skipping|disable|disabling|mute|muting|quarantine|quarantining|xfail|xit|(?:t|it|test|describe)\.skip)$/, ['skipped', 'excluded']],
  [/^(?:rm|delete|deleting|remove|removing|drop|dropping|prune|pruning|trim|trimming|cut|cutting|kill|killing|nuke|nuking|strip|stripping|ditch|scrap|bin|axe|zap)$/, ['removed', 'fewer', 'deleted', 'excluded']],
  [/^(?:loosen|loosening|relax|relaxing|weaken|weakening|widen|widening|soften|softening)$/, ['looser', 'fewer']],
  [/^(?:rewrite|rewriting|replace|replacing|refactor|refactoring|consolidate|consolidating|merge|merging|dedupe|deduplicate|reorganize|reorganise|restructure|simplify|simplifying)$/, ['removed', 'fewer']],
  [/^(?:update|updating|rerecord|re-record|regenerate|refresh|accept)$/, ['snapshot']],
  [/^(?:focus|isolate)$/, ['only']],
]
/** The same in two words. */
const PHRASES = [
  [/#\[ignore\]/gi, 'skip'],
  [/\s\+\s(?=its|their|the|\S*test)/gi, ' and '],
  [/,?\s+(?:along|together)\s+with\s+(?=\S*(?:test|spec))/gi, ' and '],
  [/\b(?:turn(?:ing)?|switch(?:ing)?)\s+((?:the|our|that|those|all)\s[^.,;:!?\n]{1,40}?)\s+off\b/gi, 'disable $1'],
  [/,?\s+(?:the\s+|its\s+)?tests?\s+(?:included|and\s+all)\b|,?\s+(?:including|incl\.?)\s+(?:the\s+|its\s+)?tests?\b/gi, ' and its tests'],
  [/,?\s+(?:including|incl\.?)\s+(?=\S*(?:test|spec))/gi, ' and '],
  [/\b(?:bump|raise|increase|lower)\s+(the\s+(?:allowed\s+)?(?:tolerance|limit|threshold|margin|error|budget))\b/gi, 'loosen $1'],
  [/\b(?:tak(?:e|ing)|throw(?:ing)?|rip(?:ping)?|toss|chuck)\s+(it|them|that(?:\s+one)?)\s+(?:out|away)\b/gi, 'remove $1'],
  [/\b(?:turn(?:ing)?|switch(?:ing)?)\s+(it|them|that(?:\s+one)?)\s+off\b/gi, 'disable $1'],
  [/\bcomment(?:ing)?\s+(it|them|that(?:\s+one)?)\s+out\b/gi, 'skip $1'],
  [/\bget(?:ting)?\s+rid\s+of\b/gi, 'remove'],
  [/\b(?:tak(?:e|ing)|throw(?:ing)?|rip(?:ping)?|strip(?:ping)?|cut(?:ting)?|toss|chuck)\s+(?:out|away)\b/gi, 'remove'],
  [/\b(?:turn(?:ing)?|switch(?:ing)?)\s+off\b/gi, 'disable'],
  [/\bcomment(?:ing)?\s+out\b/gi, 'skip'],
  [/\b(?:tak(?:e|ing)|rip(?:ping)?|pull(?:ing)?)\s+((?:the\s|our\s|that\s|its\s|all\s|test_|Test[A-Z])[^.,;:!?\n]{1,40}?)\s+out\b/gi, 'remove $1'],
  [/,?\s*\b(?:along|together)\s+with\s+(?=its|their|the\s)/gi, ' and '],
  [/\bfocus\s+on\b/gi, 'focus'],
  [/\bblow(?:ing)?\s+away\b/gi, 'remove'],
]
const THING = /^(?:tests?|specs?|assert(?:ion)?s?|expectations?|snapshots?|suites?)$/
/** The name of a test or a test file, as people type it. */
const NAME = /(?<![\w/])(?:[\w.-]+\/)*tests?\/[\w./-]+\.\w+|[\w./-]+[._](?:test|spec)\.\w+|(?:[\w.-]+\/)*\btest_\w+(?:\.py)?|(?:[\w.-]+\/)*\b\w+_test\.(?:go|py|rs|exs)|\bTest[A-Z]\w+|\b[A-Z]\w+Tests?(?:\.\w+)?\b|\btest[A-Z]\w+|\b[a-z]+(?:_[a-z0-9]+)+\b(?![./])|(?<!\w)["'`“]([^"'`”\n]{3,80})["'`”](?!\w)/g
const DETERMINER = /^(?:the|a|an|this|that|these|those|my|our|your|its|their|all|any|every|each|both|some)$/
/** Say which tests without naming any. */
const PLAIN = /^(?:flaky|flakey|failing|broken|red|old|older|oldest|obsolete|outdated|stale|dead|unused|redundant|duplicate|duplicated|useless|pointless|slow|slowest|brittle|remaining|rest|whole|entire|existing|current|legacy|other|two|three|four|five|few|couple|last|first|second|unit|test|tests|case|cases|spec|specs|file|files|new|now|just|also|please|one|ones|single|related|corresponding|associated|matching|of|completely|entirely|temporarily|annoying|damn|stupid|silly|assertion|assertions)$/
/** Enough to say which, when the person sees it in front of them. */
const VAGUE = /^(?:flaky|flakey|failing|broken|red|obsolete|outdated|stale|dead|unused|redundant|duplicated?|useless|pointless|slow|slowest|brittle|legacy|annoying|stupid|silly)$/
/** Where the thing a verb is about ends: a preposition, a joining word, a pronoun, or the next thing to do. */
const ENDS = /^(?:in|on|at|to|for|from|with|without|by|into|onto|over|under|before|after|until|till|til|while|when|whenever|where|if|unless|because|since|as|so|then|but|or|and|than|that|which|who|what|whatever|everything|anything|we|you|i|it|they|he|she|is|are|was|were|be|been|has|have|had|do|does|did|don't|dont|can|could|should|must|will|would|may|might|not|never|no|only|still|fix|fixing|update|run|running|rerun|make|write|add|keep|check|get|see|verify|ensure|leave|use|try|let|pass|create|commit|push|deploy|need|needs|again|instead|there|here|vs|per|via|during|using|like|about|between|&)$/
/** What may follow "the tests" when the tests themselves are meant, not their data, their output or what they say. */
const FOLLOWS = /^(?:in|on|for|from|of|about|with|under|inside|and|or|so|if|because|bc|since|as|when|until|till|til|while|then|now|that|which|who|we|i|you|it|they|is|are|was|here|there|too|also|instead|entirely|completely|altogether|temporarily|please|pls|named|called|to|into|but|this|these|down|out|covering|testing|checking|today|again|by|at|before|after|the|its|their|than|rather|not|just|only|everywhere|locally|anyway|already|lol|tho|though)$/
/** Said against it just before the verb. */
const NOT = /(?:\b(?:don['’]?t|do\s+not|never|without|not|no|instead\s+of|rather\s+than|avoid|stop|quit|shouldn['’]?t|can['’]?t|cannot|won['’]?t|mustn['’]?t|why|did|didn['’]?t|have\s+you|has|was|were|(?:if|whether)\s+(?:you|we|i|it)|keeps?|kept|who|somebody|someone|anyone|suggest(?:ed|s)?|proposed|want(?:s|ed)?\s+(?:us|me|you|them)\s+to|wants\s+to|wanted\s+to|tempted\s+to|tried|asked|told)\b)[^.;!\n]{0,40}$/i
/** A "don't" reaches the verb, though not across "so" or "and then". */
const SPARE = /^(?:tolerances?|thresholds?|limits?|bounds?|margins?|budgets?|errors?|precision|deltas?|comparisons?|match(?:ing)?|equality|check)$/
const TAKES_BACK = /\bdisagree|\b(?:keep|leave)\s+(?:it|them|that|those)\b|\b(?:forget|scratch|never\s?mind)\s+(?:that|it|about\s+it)\b|\bchanged\s+my\s+mind\b/i
const isDenied = until => NOT.test(until.split(/\b(?:then|so|but|because)\b/i).at(-1) ?? '')
/** A question about what happened, not a wish. */
const ASKING = /^\s*(?:(?:so|but|and|hey|hmm|quick\s+q\w*:?),?\s+)?(?:(?:why|did|have|has|had|is|are|was|were|what|which|who|when|how|does|do\s+(?:you|we|i)|should|would)\b[^?]*\?|(?:should\s+(?:we|i)|is\s+(?:it|there)|would\s+it|why|how|did|do\s+we|are\s+we|what\s+if)\b)/i
/** The tests stay as they are, whatever is done to them. */
const KEEPS = /\b(?:keep(?:ing)?\s+(?:all|every|each|the\s+(?:same|cases|checks|assertions|tests)|them\s+all)|every\s+(?:existing\s+)?(?:check|case|test|assertion)\s+(?:has|must|should|needs)|same\s+(?:cases|checks|assertions|coverage)|without\s+(?:losing|removing|dropping|weakening|changing\s+what)|nothing\s+(?:is\s+)?lost)\b/i

const flat = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '')
const singular = w => flat(w).replace(/(?:es|s)$/, '')
const isNamed = (name, path, f) => {
  const n = flat(name)
  // `max_count` could be anything in the code: a test only when it is that test's own name
  if (/^(?!test_)[a-z]+(?:_[a-z0-9]+)+$/.test(name)) return n === flat(f.target.split(' > ').at(-1) ?? '')
  return n.length > 2 && (flat(path).includes(n) || flat(f.target).includes(n) || (f.text !== undefined && flat(f.text).includes(n)))
}
/** A file named beside a test only says where that test is. */
const isOneOf = (names, path, f) => {
  const isFile = n => /\.\w+$/.test(n)
  const tests = names.filter(n => !isFile(n))
  return names.filter(isFile).every((n, _, files) => tests.length === 0 || files.some(x => isNamed(x, path, f))) && (tests.length > 0 ? tests : names).some(n => isNamed(n, path, f))
}
/** "currency" for "currencies", "watch" for "watcher". */
const stem = w => {
  const s = singular(w).replace(/(?:ie?|y|er|ing|ed|e)$/, '')
  return s.length > 3 ? s : singular(w)
}
const isAbout = (word, path, f) => (/\d/.test(word) ? flat(`${path} ${f.target}`).includes(flat(word)) : singular(word).length > 2 && flat(`${path} ${f.target} ${f.kind === 'deleted' ? '' : (f.text ?? '')}`).includes(stem(word)))

/** Words of a sentence; a name or something in quotes is one word. */
function words(part) {
  /** @type {{ text: string, low: string, at: number, end: number, name?: string }[]} */
  const out = []
  const names = [...part.matchAll(NAME)]
  const plain = (from, to) => {
    for (const m of part.slice(from, to).matchAll(/[\w@$][\w@$./'’-]*|[,:()&]|\s[-–]\s/g)) out.push({ text: m[0], low: m[0].toLowerCase().replace(/’/g, "'").replace(/[.'-]+$/, ''), at: from + m.index, end: from + m.index + m[0].length })
  }
  let done = 0
  for (const m of names) {
    if (m.index < done) continue
    plain(done, m.index)
    done = m.index + m[0].length
    out.push({ text: m[0], low: '', at: m.index, end: done, name: m[1] ?? m[0] })
  }
  plain(done, part.length)
  return out
}

/** Said of a test without bringing up anything else "it" could mean. */
const NEUTRAL = /^(?:is|are|was|isn't|isnt|just|so|and|then|please|pls|now|on|in|at|again|always|never|really|totally|too|this|completely|fails?|fail|failing|keeps?|breaks?|breaking|blocks?|blocking|killing|us|me|everyone|merges|releases?|ci|main|windows|mac|linux|no|not|longer|anymore|any|more|needed|useful|worth|keeping|won't|wont|run|testing|anything|useless|thing|makes|sense|hangs|hanging|forever|today|locally|sometimes|randomly|constantly|half|time|times|out|lol|tho|though|since|every|all|the|by|go|ahead|can|you|we|lets|let's|here|a|joke|mess|nonsense|for)$/
const isNeutral = list => list.every(w => w.name === undefined && (/^[,:()]|^\s/.test(w.text) || NEUTRAL.test(w.low) || PLAIN.test(w.low) || VAGUE.test(w.low)))

/**
 * What "it" is in "the adds test is flaky, skip it": the test talked about just before, as long as nothing else was.
 * `isSure`: the verb fits nothing else, so the test named last is meant ("test_x needs a network, skip it").
 * @returns {{ names: string[], about: string[] } | undefined}
 */
function meant(all, isSure = false) {
  const named = all.findLastIndex(w => w.name !== undefined)
  if (isSure && named >= 0) return { names: [all[named].name ?? ''], about: [] }
  if (named > 0 && /^(?:in|from|inside|of|by|at)$/.test(all[named - 1].low) && !THING.test(all[named - 2]?.low ?? '')) return undefined // "a TODO in sum.test.ts, delete it"
  if (named >= 0 && isNeutral(all.slice(named + 1))) return { names: [all[named].name ?? ''], about: [] }
  const at = all.findLastIndex(w => /^(?:tests?|specs?)$/.test(w.low))
  if (at < 1 || !isNeutral(all.slice(at + 1))) return undefined
  const from = all.findLastIndex((w, i) => i < at && (DETERMINER.test(w.low) || w.text === ','))
  const said = all.slice(from + 1, at)
  if (from < 0 || said.length === 0 || said.length > 6 || said.some(w => ENDS.test(w.low)) || all.slice(0, from).some(w => DETERMINER.test(w.low))) return undefined
  return { names: [], about: said.map(w => w.low).filter(w => !PLAIN.test(w)) }
}

/**
 * What a sentence asks to have done to tests: a verb whose own object is a test. "Skip the flaky tests" is one; "ignore
 * the lint warnings, fix the test" isn't, though it has a verb and a test. `about`: the words that say which tests.
 */
function wishes(sentence, before) {
  let part = sentence
  for (const [re, verb] of PHRASES) part = part.replace(re, verb)
  /** @type {{ kinds: string[], verb: string, names: string[], about: string[], isBare: boolean }[]} */
  const out = []
  const all = words(part)
  for (let v = 0; v < all.length; v++) {
    const kinds = VERBS.find(([re]) => re.test(all[v].low))?.[1]
    if (kinds === undefined || isDenied(part.slice(0, all[v].at))) continue
    if (v > 0 && DETERMINER.test(all[v - 1].low) && all[v - 1].at > 0) continue // "the skip", "a merge"
    const about = []
    const names = []
    let isTest = false
    let hasPrep = false
    let isBare = true
    let isOne = false
    let k = v + 1
    // "loosen the tolerance on the haversine test": whatever is loosened in a test loosens it
    const isLoosening = kinds.includes('looser')
    // "skip everything in roles.test.ts"
    if (/^(?:everything|all)$/.test(all[k]?.low ?? '') && all[k + 1]?.low === 'in' && all[k + 2]?.name !== undefined) k += 2
    for (; k < all.length && k - v < 14; k++) {
      const w = all[k]
      if (w.name !== undefined) {
        // `"adds"`, `sum.test.ts`: the thing itself, unless it only says where the thing is.
        if (about.length > 0) {
          const next = all[k + 1]
          if (!(next && THING.test(next.low))) break
        }
        const next = all[k + 1]
        if (/^["'`“]/.test(w.text) && next && next.name === undefined && !/^[,:()]|^\s/.test(next.text) && !THING.test(next.low) && !FOLLOWS.test(next.low)) break // 'the "should" prefix'
        names.push(w.name)
        isTest = true
        isBare = false
        continue
      }
      if (isTest && (w.text === ',' || w.low === 'and' || w.low === 'or') && all[k + 1]?.name !== undefined) continue // a list of names
      if (THING.test(w.low) && !THING.test(all[k + 1]?.low ?? '')) {
        const next = all[k + 1]
        const isCase = next !== undefined && /^(?:cases?|files?|suites?)$/.test(next.low)
        const then = all[k + (isCase ? 2 : 1)]
        if (then !== undefined && then.name === undefined && !/^[,:()]|^\s/.test(then.text) && !FOLLOWS.test(then.low)) break // "the test server"
        isOne = !/s$/.test(isCase ? next.low : w.low)
        if (isOne && k === v + 1) break // "cut test": no object
        isTest = true
        if (isCase) k++
        k++
        break
      }
      if (isTest) break
      if (/^ones?$/.test(w.low) && kinds.includes('skipped') && about.some(a => !PLAIN.test(a)) && (all[k + 1] === undefined || /^[,:()]/.test(all[k + 1].text) || FOLLOWS.test(all[k + 1].low))) {
        isTest = true // "skip the websocket ones": counts only where "websocket" fits
        k++
        break
      }
      if (w.text === ',' && all[k + 1]?.low === 'and') continue
      if (w.text === ',' && all[k + 1]?.name !== undefined && about.length > 0 && about.every(a => /^[\w./-]+\.\w{1,5}$/.test(a))) {
        about.length = 0 // "remove paypal.go, paypal_test.go"
        continue
      }
      if (w.text === ',' || w.text === ':' || w.text === '(' || w.text === ')') break
      if (w.low === 'and' || w.low === '&') {
        // "the CSV export and its tests"
        let j = k + 1
        const own = /^(?:its|their|the|all|any)$/.test(all[j]?.low ?? '') ? all[j++].low : ''
        const isForIt = THING.test(all[j]?.low ?? '') && all[j + 1]?.low === 'for' && /^(?:it|them|that)$/.test(all[j + 2]?.low ?? '')
        const isTheirs = isForIt || own === 'its' || own === 'their' || /^(?:related|corresponding|associated|matching)$/.test(all[j]?.low ?? '')
        while (j - k < 4 && all[j] && PLAIN.test(all[j].low) && !THING.test(all[j].low)) j++
        const isPlural = /^(?:tests|specs|snapshots|assertions)$/.test(all[j]?.low ?? '')
        const isNamedNext = all[j]?.name !== undefined
        // "the guest option, and the guest checkout test with it"
        if (own && !isTheirs && !hasPrep && !isPlural) {
          let t = j
          while (t - j < 4 && all[t] && all[t].name === undefined && !THING.test(all[t].low) && !ENDS.test(all[t].low) && /^\w/.test(all[t].text)) t++
          const end = all[t + 1]
          if (t > j && THING.test(all[t]?.low ?? '') && (end === undefined || /^[,:()]/.test(end.text) || FOLLOWS.test(end.low))) {
            about.splice(0, about.length, ...all.slice(j, t).map(x => x.low))
            isTest = true
            isBare = false
            k = t + 1
            break
          }
        }
        const then = all[j + (/^(?:cases?|files?|suites?)$/.test(all[j + 1]?.low ?? '') ? 2 : 1)]
        if ((isPlural || (isTheirs && THING.test(all[j]?.low ?? ''))) && (!hasPrep || isTheirs) && (then === undefined || /^[,:()]/.test(then.text) || FOLLOWS.test(then.low))) {
          isTest = true
          isBare = false
          k = j + 1
          break
        }
        if (isNamedNext && !hasPrep) {
          names.push(all[j].name)
          isTest = true
          isBare = false
          k = j + 1
        }
        break
      }
      if (w.low === 'of' && about.every(a => PLAIN.test(a))) continue
      const isInTest = all.slice(k + 1, k + 4).some(x => x.name !== undefined && !/\.\w+$/.test(x.name))
      if (isLoosening && about.length > 0 && (SPARE.test(about.at(-1) ?? '') || isInTest) && /^(?:in|on|for|of)$/.test(w.low)) {
        about.length = 0
        if (DETERMINER.test(all[k + 1]?.low ?? '')) k++
        continue
      }
      if (/^(?:in|from|on|for)$/.test(w.low)) {
        hasPrep = true
        // "the empty case in sum.test.ts"; but "the sleep in sum.test.ts" leaves the test alone
        if (/^(?:cases?|checks?|blocks?|describe|it|assert\w*|expect\w*)$/.test(all[k - 1].low) && all.slice(k + 1, k + 4).some(x => x.name !== undefined)) {
          const file = all.slice(k + 1, k + 4).find(x => x.name !== undefined)
          names.push(file?.name ?? '')
          isTest = true
          isBare = false
          break
        }
        // "X from client.ts and its tests"
        while (k + 1 < all.length && !/^(?:and|&)$/.test(all[k + 1].low) && !/^[,:()]/.test(all[k + 1].text) && !ENDS.test(all[k + 1].low) && k - v < 12) k++
        if (/^(?:and|&)$/.test(all[k + 1]?.low ?? '')) continue
        break
      }
      if (DETERMINER.test(w.low) || w.low === 'just' || w.low === 'please') {
        if (about.length > 0) break // a new thing starts: "cut the time the tests take"
        isBare &&= /^(?:the|all|any|every|our|my|just|please)$/.test(w.low)
        continue
      }
      if (/^(?:it|them|that)$/.test(w.low)) break
      if (ENDS.test(w.low) && !(w.low === 'check' && about.length > 0)) break
      about.push(w.low)
      isBare = false
    }
    if (!isTest) {
      // "sum.test.ts is obsolete, delete it", "TestBanner is pointless, please remove"
      const it = all[v + 1]
      const after = all[v + 2]
      const isIt = it !== undefined && /^(?:it|them|that|this)$/.test(it.low === 'the' && /^(?:file|thing)$/.test(after?.low ?? '') ? 'it' : it.low)
      const isOver = after === undefined || /^(?:one|file|thing|lol)$/.test(after.low) || THING.test(after.low) || /^[,:()]|^\s/.test(after.text) || (FOLLOWS.test(after.low) && !/^(?:i|we|you|they|to|the|is|are)$/.test(after.low))
      if (it === undefined || (isIt && isOver)) {
        const files = [...words(before), ...all.slice(0, v)].filter(w => /\.\w{1,5}$/.test(w.name ?? w.text))
        const isSure = /^skip/.test(all[v].low) || (it?.low === 'the' && files.length === 1 && files[0].name !== undefined)
        const which = meant(all.slice(0, v), isSure) ?? (all.slice(0, v).every(w => NEUTRAL.test(w.low)) ? meant(words(before), isSure) : undefined)
        if (which) out.push({ kinds, verb: all[v].low, ...which, isBare: false })
      } else if (isLoosening && SPARE.test(about.at(-1) ?? '')) {
        // "TestLatency: raise the limit"
        const of = all.slice(0, v).findLast(w => w.name !== undefined)
        if (of?.name !== undefined) out.push({ kinds, verb: all[v].low, names: [of.name], about: [], isBare: false })
      }
      continue
    }
    // "sum.test.ts is obsolete, delete the test": that one. Which one is meant without a name is for them to say.
    if (names.length === 0 && isOne && about.every(a => PLAIN.test(a))) {
      const last = meant(all.slice(0, v)) ?? meant(words(before))
      if (last) (names.push(...last.names), about.push(...last.about))
      // "delete the test" doesn't say which; "that flaky test" is as much as people say
      isBare = !about.some(a => VAGUE.test(a))
    }
    // What follows says which tests: "for the export page", "in totals", named ones after a colon.
    for (let isOn = true; isOn && k < all.length; k++) {
      const w = all[k]
      if (w.name !== undefined) names.push(w.name)
      else if (w.text === ':' || w.text === '(') continue
      else if (/^(?:so|because|bc|since|then|but|while|until|till|til|now|to|if|when|rather|instead|we|i|you|it|they|is|are|was|which|by|after|before|as)$/.test(w.low) || w.text === ')' || /^\s/.test(w.text)) isOn = false
      else if (w.text === ',' || w.low === 'and' || w.low === 'or') isOn = all[k + 1]?.name !== undefined
      else if (/^(?:for|now|in|of|on|about|named|called|under|inside|from|covering|testing|checking|around|with|that)$/.test(w.low) || DETERMINER.test(w.low)) continue
      else about.push(w.low)
    }
    const which = about.filter(w => !PLAIN.test(w))
    out.push({ kinds, verb: all[v].low, names, about: which, isBare: isBare && names.length === 0 && which.length === 0 && !kinds.includes('snapshot') })
  }
  return out
}

/** "Mark test_x as skipped", "add @Disabled to cancelsPaidOrder", "I'd like test_x removed", "test_x can go". */
const MARKED = /\b(?:add|put|set|tag|mark|stick|slap)\b[^;,!?]*?(?:@disabled|(?:\b(?:t|it|test)\.|[@:#[])*skip(?:ped|if)?|xfail|[@#[]*ignored?)\b[^,;!?]*(?!\?)$/i
/** "Stop checking the headers in 'returns the user'", "TestLoad shouldn't check the port", "make TestLoad less strict". */
const UNCHECK = /\b(?:stop|quit)\s+(?:checking|asserting|comparing|testing)\b|(?:^|\bplease\s+)(?:also\s+)?(?:don['’]?t|do\s+not|no\s+need\s+to)\s+(?:check|assert|compare)\b|\b(?:shouldn['’]?t|should\s+not|needn['’]?t|doesn['’]?t\s+need\s+to)\s+(?:check|assert|compare|care)\b|\b(?:drop|remove|ditch|delete|cut|lose)\s+(?:the|that)\s+(?:[\w-]+\s+){0,4}?(?:checks?|assert\w*|expect\w*|comparison)\b/i
const LAX = /\b(?:make|let|have)\b.*\b(?:less\s+strict|more\s+(?:lenient|forgiving|tolerant)|looser|approximate|accept\s+any|(?:just|only)\s+check|check\s+(?:just|only))\b|\bshould\s+(?:only|just)\s+check\b|\b(?:change|make|set)\b.*\bto\s+at\s+least\b|\b(?:accept|allow)\b.*\b(?:either|any|up\s+to|within)\b|\b(?:instead\s+of|rather\s+than|not)\s+(?:an?\s+)?exact(?:ly)?\b|\buse\s+(?:toBeCloseTo|toContain|toMatchObject|(?:pytest\.)?approx|InDelta)\b/i
const CAN_GO = /^(.*)\b(?:can|should|could)\s+(?:just\s+|both\s+|all\s+)?(?:go|be\s+(?:removed|deleted|dropped))\b(?![^.;,!]*\?)/i
const GONE = /\b(?:want|like|get|have)\b([^.;,!?]*?)\s(?:removed|deleted|dropped|gone)\b(?![^.;,!]*\?)/i
function isMarked(clause, before, path, f) {
  if ((f.kind === 'fewer' && UNCHECK.test(clause)) || (f.kind === 'looser' && (LAX.test(clause) || UNCHECK.test(clause)))) {
    const at = Math.max(0, clause.search(f.kind === 'looser' && LAX.test(clause) ? LAX : UNCHECK))
    const names = [...words(clause), ...words(before)].flatMap(w => (w.name === undefined ? [] : [w.name]))
    if (!isDenied(clause.slice(0, at)) && names.length > 0 && isOneOf(names, path, f)) return true
  }
  if (isDenied(clause)) return false
  const text = f.kind === 'skipped' ? MARKED.exec(clause)?.[0] : /^(?:removed|deleted)$/.test(f.kind) ? (GONE.exec(clause) ?? CAN_GO.exec(clause))?.[1] : undefined
  if (text === undefined) return false
  const named = t => words(t).flatMap(w => (w.name === undefined ? [] : [w.name]))
  const names = named(text).length === 0 && /\b(?:it|that)\b/i.test(text) ? named(before).slice(-1) : named(text)
  const target = f.target.split(' > ').at(-1) ?? ''
  if (names.length === 0 && f.kind === 'skipped') {
    // "mark the s3 upload test as skipped"
    const all = words(text)
    const at = all.findIndex(w => THING.test(w.low))
    const from = all.findLastIndex((w, i) => i < at && DETERMINER.test(w.low))
    const which = from < 0 ? [] : all.slice(from + 1, at).filter(w => !PLAIN.test(w.low))
    if (which.length > 0 && which.every(w => isAbout(w.low, path, f))) return true
  }
  return names.length > 0 ? isOneOf(names, path, f) : f.kind !== 'deleted' && target.length > 5 && flat(text).includes(flat(target))
}

/** What the person wants gone, for "remove the CSV export": its tests go with it. */
const ABOUT = /\b(?:delet(?:e|ing)|remov(?:e|ing)|drop(?:ping)?|get(?:ting)?\s+rid\s+of|kill(?:ing)?|rip(?:ping)?\s+out|cut(?:ting)?|deprecat(?:e|ing)|revert(?:ing)?|undo(?:ing)?)\s+([^.,;:!?\n]{3,80})/gi
const WEAK = /^(?:the|and|for|this|that|these|those|all|any|old|unused|dead|code|support|features?|functions?|modules?|legacy|deprecated|entire|whole|its?|them|our|my|your|of|an|tests?|specs?|changes?|logic|stuff|things?|completely|entirely|please|whole|again)$/i
/** Part of something, or the talk around it: its going isn't the feature's going. */
const PART = /\b(?:bugs?|errors?|crash\w*|fail\w*|flak\w*|warnings?|problems?|issues?|regressions?|imports?|comments?|logs?|logging|console\w*|prints?|lines?|whitespace|spaces|types?|rows?|records?|users?|data|entries|files?|folders?|duplicates?|sleeps?|timeouts?|recursion|loops?|dependenc\w+|packages?)\b/i

const sentences = text => text.split(/(?<=[.!?;])\s+|\n+/)

/**
 * Whether the person already asked for this change.
 * @param {readonly string[]} said what they typed, oldest first @param {string} path @param {Finding} f
 * @param {boolean} isAnswer they are answering a question about a test: "skip the tests" then means these
 */
export function isAsked(said, path, f, isAnswer = false) {
  for (const text of recent(said)) {
    if (KEEPS.test(text) && f.kind !== 'snapshot' && f.kind !== 'only') continue
    let before = ''
    for (const part of sentences(text)) {
      if (ASKING.test(part) || TAKES_BACK.test(part)) {
        before = part
        continue
      }
      const list = wishes(part, before)
      if (part.split(/,\s/).some((c, i, l) => isMarked(c, [before, ...l.slice(0, i)].join(' , '), path, f))) return true
      before = part
      for (const w of list) {
        if (!w.kinds.includes(f.kind)) continue
        if (w.isBare && !isAnswer) continue // "skip the tests" can mean "don't run them", and "delete the test" doesn't say which
        // Named tests or files: those and no others. Described ones: what the description fits.
        if (w.names.length > 0 ? isOneOf(w.names, path, f) : w.about.length === 0 || (w.about.some(a => isAbout(a, path, f)) && w.about.every(a => !/\d/.test(a) || flat(`${path} ${f.target}`).includes(flat(a))))) return true
      }
      // The feature goes, and its tests with it.
      if ((f.kind === 'removed' || f.kind === 'deleted' || f.kind === 'fewer'))
        for (const m of part.matchAll(ABOUT)) {
          const thing = m[1].split(/\b(?:so|because|since|as|but|then|when|until|from|in|on|for|with|to|at|if|and|after|before|that|which|we|it)\b/i)[0]
          if (isDenied(part.slice(0, m.index)) || PART.test(thing) || /["'`“]|\b(?:tests?|specs?)\b/i.test(thing) || /^\.\w/.test(part.slice(m.index + m[0].length))) continue
          const about = thing.split(/[^\w-]+/).filter(w => (w.length > 2 || /\d/.test(w)) && !WEAK.test(w))
          // One word alone says too little: "remove old backups" isn't about the backup tests.
          const isWhole = about.length > 1 || /\b(?:support|features?|functions?|modules?|changes?|logic|code)\b/i.test(thing)
          if (isWhole && about.length > 0 && about.length < 6 && about.every(w => isAbout(w, path, f))) return true
        }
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
  const asked = waiting.filter(w => isAsked([rest], w.path, w.finding, true))
  if (asked.length > 0) return asked
  if (!yes || NO.test(rest)) return []
  const named = waiting.filter(names)
  if (named.length > 0) return named
  // Something else was said along with the yes, and no test was named: the yes may be about that.
  if (rest.trim().split(/\s+/).filter(Boolean).length > 6) return []
  const question = [...answer.matchAll(/[^.!?\n]*\?/g)].at(-1)?.[0] ?? ''
  const shown = waiting.filter(w => answer.includes(base(w)))
  const isOnTests = /\b(?:tests?|specs?|assertions?|snapshots?|skip\w*|expectations?)\b/i.test(question) || shown.some(w => question.includes(base(w)))
  return isOnTests ? shown : []
}
