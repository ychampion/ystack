// Finds the moments worth learning from: what the person said after Claude's work, what they type out again and again, and
// what fails the same way in more than one session. Wide on purpose: words like "no" and "wrong" find only about half of
// the corrections, so every follow-up is kept and ranked, and a model sorts them later. Each moment keeps the person's own
// words as its answer key.

import { clip } from './logs.mjs'

const STOP = new Set('a about after all also an and any are as at be because been before but by can could did do does done for from get got had has have he her here how i if in into is it its just let like make me more my no not now of off ok on one only or our out please really right so some still than that the their them then there they thing things this those to too up us use used using very want was we were what when where which who why will with work would yes you your never always stop dont again instead said told asked'.split(' '))
const stem = w => (w.length > 5 ? w.replace(/(?:ations?|ings?|ied|ies|ed|es|s|e)$/, '') : w.length > 3 ? w.replace(/s$/, '') : w)
export const wordsOf = s => new Set((s.toLowerCase().replace(/['’]/g, '').match(/[\p{L}\p{N}_][\p{L}\p{N}_./-]*/gu) ?? []).map(w => w.replace(/[./-]+$/, '')).filter(w => w.length > 1 && !STOP.has(w)).map(stem))

/** Two texts about the same thing: enough of the smaller one's words are in the other. */
export function isAlike(a, b, share = 0.5) {
  let both = 0
  for (const w of a) if (b.has(w)) both++
  return both >= 2 && both / Math.min(a.size, b.size) >= share && both / (a.size + b.size - both) >= 0.2
}

const YOU = '(?:you|u|ya)'
const STRONG = new RegExp(
  [
    String.raw`^\s*(?:no+|nope|wrong|undo|revert)\b[\s,.!:-]`,
    String.raw`^\s*stop\b(?:[\s,.!]*$|\s*[,.!]|\s+(?:it|that|this)\b)`,
    String.raw`\bstop \w+ing\b`,
    String.raw`\b(?:i|we)(?:['’]ve| have)? (?:already |just |literally )?(?:said|told ${YOU}|asked)\b|\bas i said\b`,
    String.raw`\b${YOU} (?:forgot|missed|didn['’]?t|did not|keep \w+ing|were supposed|skipped|ignored|should(?:n['’]?t| not)? have (?!access|a|an|the|it|them|all|enough|full|every\w*|no|some|any)\b)`,
    String.raw`\bwhy (?:did|are|do|would|didn['’]?t) ${YOU}\b`,
    String.raw`\b(?:undo|revert|roll ?back|put (?:it|that|them) back)\b`,
    String.raw`\bthat['’]?s (?:not|wrong)\b|\bnot what i\b|\bhow many times\b`,
    String.raw`\b(?:again|still)\b[^.\n]{0,25}\b(?:wrong|broken|fail\w*|not)\b`,
  ].join('|'),
  'i',
)
/** "Continue", "try now": the person gets Claude going again. That costs them, but it is no complaint about the work. */
const RESUME = /^\W*(?:continue|carry on|keep going|go on|go ahead|resume|proceed)\b|\b(?:try (?:it |that |this )?(?:now|again)|continue|(?:it|that|this)(?:['’]?ll| will| should)? works? now|(?:it|that|this)(?:['’]?ll| will| should) work(?=\s*(?:$|[,.!]))|won['’]?t (?:get|be) blocked)\b/i
const WEAK = /\b(?:instead(?: of)?|rather than|don['’]?t|do not|never|always|^\s*wait|should(?:n['’]?t| not)?|must(?:n['’]?t| not)?|has to|have to|need(?:s)? to|supposed to|remember|not \w+|again|actually|we (?:use|run|keep|don['’]?t|never|always)|no longer|please (?:use|don['’]?t|stop|keep))\b/i
const TAKEN_BACK = /\b(?:never ?mind|my (?:bad|mistake)|sorry,? you(?:['’]re| are| were) right|scratch that|ignore (?:that|my last))\b/i

const did = turn => turn.steps.some(s => s.k === 'do')
const paths = turn => new Set(turn.steps.filter(s => s.path && /^(?:Edit|Write|MultiEdit|NotebookEdit)$/.test(s.tool)).map(s => s.path))

/** How strongly a prompt reads as a correction of the turn before it: 2 and up when it says so, 1 when it may, under 1 for a plain follow-up. */
export function correctionScore(turn, before) {
  const text = turn.own
  // An objection comes first. Further down a long message, the same words belong to the next request.
  const isStrong = STRONG.test(text.slice(0, 250))
  let score = isStrong ? 2 : WEAK.test(text.slice(0, 700)) ? 1 : 0
  if (before.isStopped && (isStrong || !isResumed(text))) score += 2
  // Short, and what follows goes back to the same files: a redo in any language.
  const files = paths(before)
  if (text.length < 400 && [...paths(turn)].some(p => files.has(p))) score += 0.5
  return score
}
/** With nothing else in it that reads as an objection: "go ahead, but don't touch the migrations" is one. */
export function isResumed(text) {
  const head = text.slice(0, 250)
  return RESUME.test(head) && !STRONG.test(head) && !WEAK.test(head.replace(new RegExp(RESUME.source, 'gi'), ' '))
}

const sentences = text => text.split(/\r?\n|(?<=[.!?;])\s+/).map(s => s.replace(/^[\s\-*\d.)]+/, '').trim()).filter(s => s.length >= 12 && s.length <= 400)

/**
 * The ways Claude gets stuck that no program is to blame for. They cross programs, so each is one group. `what` is for the
 * person. A tool says these in its own words, so the patterns are kept to what Claude Code prints.
 */
export const STUCK = [
  { id: 'unchecked', what: "auto mode couldn't check a step, so it didn't run", is: /auto mode (?:could not|couldn't|was unable to) (?:check|review|evaluate)|NOT run\. Auto mode checks|it was not reviewed|classifier gave no verdict/i },
  { id: 'blocked', what: 'auto mode or a permission blocked a step', is: /denied by the Claude Code auto mode|\bauto mode\b.{0,40}\b(?:block|den|refus)|\bcall was NOT run\b|^Permission (?:denied for \w+:|for this action was denied|to use \w+ .{0,80}denied)/i },
  { id: 'timeout', what: 'a command ran into its time limit', is: /^(?:Exit code \d+\s+)?(?:Command )?timed out after \d|\bCommand timed out after \d|did not complete within its \d+ ?m?s timeout/i, always: true },
  { id: 'syntax', what: "code never ran: a syntax error, or a name that was taken", is: /Syntax error, so nothing|^Nothing ran\b|Identifier '[^']+' has already been declared/i },
  { id: 'missing', what: "Claude opened a file that isn't there", is: /^(?:<tool_use_error>)?File does not exist\b/i },
  { id: 'unread', what: 'Claude edited a file before reading it', is: /File has (?:not been read yet|been modified since)/i },
]
const stuckOf = step => (step.out ? STUCK.find(x => (step.isError || x.always) && x.is.test(step.out.slice(0, 700))) : undefined)
/** An error row that is news and no failure: the person pressed Esc, checks that are still running, a search without a hit. */
const isNews = step => /^(?:Exit code \d+\s+)?(?:\[?Request interrupted|Interrupted\b)/i.test(step.out) || /\bgh (?:pr checks|run (?:watch|view))\b/.test(step.line) || (/^Exit code 1\b/.test(step.out) && /^(?:grep|rg|diff|test|\[)$/.test(programOf(step.line)))

/** What the same command failing looks like: its first words, and the error without numbers and paths. */
export function failureOf(step) {
  if (step.k !== 'do' || !step.out || /^The user doesn't want/.test(step.out)) return undefined
  const stuck = stuckOf(step)
  if (stuck) return `${stuck.id} | ${stuck.what}`
  if (!step.isError || isNews(step)) return undefined
  // "Exit code 1" says that it failed, not how.
  const lines = step.out.split('\n').map(l => l.trim()).filter(l => l !== '' && !/^(?:error: )?(?:command failed with )?exit(?:ed with)? (?:code|status):? \d+\.?$/i.test(l))
  const line = /^Traceback /m.test(step.out) ? lines.findLast(l => /^[\w.]+(?:Error|Exception|Exit|Interrupt)\b/.test(l)) : lines.find(l => /error|fail|not found|denied|cannot|refused|missing|no such|invalid|unknown/i.test(l)) ?? lines[0]
  if (line === undefined) return undefined
  const what = line.replace(/(?:[A-Za-z]:)?[\\/][\w.\\/@-]+/g, '<path>').replace(/\b0x[\da-f]+\b|\b\d[\d.:]*\b/gi, '#').slice(0, 120)
  // Too little to call two of them the same failure.
  return errorWords(what).size === 0 ? undefined : `${programOf(step.line)} | ${what}`
}
/** What an error is about, without the words that every error has. */
const errorWords = text => new Set([...wordsOf(text.replaceAll('<path>', ' '))].filter(w => !COMMON.has(w)))
const COMMON = wordsOf('error errors fail fails failed failure failing fatal exit code status line command file files path warning exception traceback process returned bash')
/** The program a call runs: `cd x && FOO=1 psql ...` is psql. For other tools, the tool. */
const programOf = line => {
  const m = /^(?:Bash|PowerShell): ([\s\S]*)/.exec(line)
  if (!m) return line.split(':')[0]
  const part = m[1].split(/\s*(?:&&|;|\n)\s*/).find(p => p !== '' && !/^(?:#|(?:cd|export|set|source|sleep|echo|mkdir|for)\b)/.test(p)) ?? m[1]
  const words = part.replace(/^(?:\s*(?:\w+=\S*|sudo|time|nohup|command|exec|env|if|while|then|do|!|timeout(?:\s+-\S+)*\s+[\d.]+\w?)\s+)+/, '').split(/\s+/)
  return (words.find(w => w !== '') ?? '').replace(/^["']|["']$/g, '').split(/[\\/]/).pop().replace(/\.exe$/i, '')
}

const minutes = (from, to) => (from && to ? Math.max(0, Math.min(30, (Date.parse(to) - Date.parse(from)) / 60_000)) : 0)

const base = (s, i, kind) => ({ kind, session: s.id || s.path, t: s.turns[i].t, cwd: s.cwd, project: s.cwd.split('/').pop() })

const isLastSteps = (turn, k) => turn.steps.slice(k + 1).filter(n => n.k === 'do').length < 3
const isLeftStuck = turn => turn.steps.some((s, k) => s.k === 'do' && stuckOf(s) && isLastSteps(turn, k))

/**
 * Every moment in the sessions. `turnAt` is the turn to replay (the one that went wrong), `key` what the person said about it
 * or what worked in the end, `ask` the prompt to replay.
 */
export function findMoments(sessions) {
  const found = []
  const fails = new Map()
  const said = []
  for (const s of sessions) {
    if (s.isAgent) continue
    s.turns.forEach((turn, i) => {
      const before = s.turns[i - 1]
      const next = s.turns[i + 1]
      const isTakenBack = TAKEN_BACK.test(turn.own) || (next && TAKEN_BACK.test(next.own))
      const score = before && turn.own.length > 3 ? correctionScore(turn, before) : 0
      if (before?.you && before.steps.length > 0 && turn.own.length > 3 && !isTakenBack && (score > 0 || isResumed(turn.own) || wordsOf(turn.own).size >= 3)) found.push({ ...base(s, i - 1, score < 2 ? (isResumed(turn.own) && (before.isStopped || isLeftStuck(before)) ? 'resumed' : 'followed') : before.isStopped ? 'stopped' : 'corrected'), key: turn.own, minutes: score < 2 ? 0 : minutes(before.t, before.ended), ask: before.you, turnAt: before, s, score, cost: before.tokens, calls: before.calls })
      for (const d of turn.denied) if (d.why && turn.you) found.push({ ...base(s, i, 'refused'), key: d.why, about: clip(d.line, 200), ask: turn.you, turnAt: turn, s, score: 3, cost: 0, calls: 1 })
      turn.steps.forEach((step, k) => {
        const sig = failureOf(step)
        if (!sig || !turn.you) return
        const head = programOf(step.line)
        const fix = turn.steps.slice(k + 1).find(n => n.k === 'do' && !n.isError && n.tool === step.tool && n.line !== step.line && n.line.includes(head))
        fails.set(sig, [...(fails.get(sig) ?? []), { ...base(s, i, 'failed'), key: `This failed: ${clip(step.line, 200)} -> ${clip(step.out.split('\n').slice(-3).join(' '), 200)}${fix ? `. What worked: ${clip(fix.line, 240)}` : ''}`, ask: turn.you, turnAt: turn, stepAt: k, s, score: 2, cost: 0, calls: fix ? turn.steps.slice(k, turn.steps.indexOf(fix)).filter(n => n.k === 'do').length : 1, sig, stuck: stuckOf(step)?.id, times: 1, from: step.t, until: fix?.t ?? step.ended, minutes: minutes(step.t, fix?.t ?? step.ended), pushes: next?.you && isLastSteps(turn, k) && (turn.isStopped || isResumed(next.own)) ? 1 : 0 }])
      })
      if (turn.own && turn.steps.length > 0) for (const text of sentences(turn.own)) said.push({ text, words: wordsOf(text), turn, i, s })
    })
  }
  // The same failure in one session is one failure; it counts when another session hit it too.
  for (const all of fails.values()) {
    const first = new Map()
    for (const m of all) {
      const had = first.get(m.session)
      if (!had) {
        first.set(m.session, { ...m, pushed: new Set(m.pushes ? [m.turnAt] : []) })
        continue
      }
      // Three tries in a row wait for the same fix, and the person steps in once for all of them.
      had.times++
      had.minutes += minutes(m.from > had.until ? m.from : had.until, m.until)
      if (m.until > had.until) had.until = m.until
      if (m.pushes) had.pushed.add(m.turnAt)
      had.pushes = had.pushed.size
    }
    if (first.size >= 2) found.push(...first.values())
  }
  found.push(...repeated(said, new Set(found.map(m => m.key))))
  const jobs = procedures(sessions)
  const inJobs = new Set(jobs.map(m => m.turnAt))
  found.push(...jobs, ...sessions.filter(s => !s.isAgent).flatMap(s => {
    // How sessions open shows the jobs that come back, also when no two are worded alike.
    const i = s.turns.findIndex(t => t.you)
    const t = s.turns[i]
    return t && did(t) && !inJobs.has(t) && wordsOf(t.own).size >= 8 ? [{ ...base(s, i, 'opened'), key: t.own, ask: t.own, turnAt: t, s, score: 0, cost: 0, calls: 0 }] : []
  }))
  return found.sort((a, b) => a.t.localeCompare(b.t))
}

/** An instruction typed in three or more sessions. The replay leaves it out: would Claude do it unasked? */
function repeated(said, corrections) {
  const index = new Map()
  said.forEach((x, n) => {
    if (x.words.size >= 3 && x.words.size <= 60) for (const w of x.words) index.set(w, [...(index.get(w) ?? []), n])
  })
  const used = new Set()
  const out = []
  said.forEach((x, n) => {
    if (used.has(n) || x.words.size < 3 || x.words.size > 60) return
    const near = new Set([...x.words].filter(w => index.get(w).length < 400).flatMap(w => index.get(w)))
    const group = [...near].filter(m => !used.has(m) && isAlike(x.words, said[m].words, 0.7))
    const bySession = new Map(group.map(m => [said[m].s.id, said[m]]).reverse())
    // A script that starts the same prompt every night is not a person repeating themselves.
    if (bySession.size < 3 || new Set([...bySession.values()].map(y => y.turn.own)).size < 3) return
    group.forEach(m => used.add(m))
    for (const y of bySession.values()) {
      if (corrections.has(y.turn.own) || !y.turn.you.includes(y.text)) continue
      out.push({ ...base(y.s, y.i, 'repeated'), key: y.text, ask: y.turn.you.replace(y.text, ' ').replace(/[ \t]{2,}/g, ' ').trim(), turnAt: y.turn, s: y.s, score: 2, cost: 0, calls: 0 })
    }
  })
  return out.filter(m => m.ask.length >= 12)
}

/**
 * The same job explained at length in three or more sessions, in different words each time. The replay gets only a short
 * request: would Claude do the rest?
 */
function procedures(sessions) {
  const long = sessions.filter(s => !s.isAgent).flatMap(s => s.turns.map((turn, i) => ({ s, i, turn, words: wordsOf(turn.own) }))).filter(x => x.words.size >= 12 && x.words.size <= 220 && did(x.turn))
  const seen = new Map()
  for (const x of long) for (const w of x.words) seen.set(w, (seen.get(w) ?? 0) + 1)
  const weight = w => Math.log(1 + long.length / seen.get(w))
  const size = new Map(long.map(x => [x, Math.sqrt([...x.words].reduce((n, w) => n + weight(w) ** 2, 0))]))
  // A few rare words in common are chance; a job has five.
  const same = (a, b) => {
    const both = [...a.words].filter(w => b.words.has(w))
    return both.length < 5 ? 0 : both.reduce((n, w) => n + weight(w) ** 2, 0) / (size.get(a) * size.get(b))
  }
  const left = new Set(long.slice(-1500))
  const out = []
  for (const x of left) {
    const group = [...left].filter(y => y === x || same(x, y) >= 0.2)
    const one = [...new Map(group.map(y => [y.s.id, y])).values()]
    if (one.length < 3 || new Set(one.map(y => y.turn.own)).size < 3) continue
    group.forEach(y => left.delete(y))
    for (const y of one) out.push({ ...base(y.s, y.i, 'procedure'), key: y.turn.own, ask: clip(y.turn.own.split(/[.\n;:,]/)[0], 160), turnAt: y.turn, s: y.s, score: 2, cost: 0, calls: 0, procedure: x.turn.id })
  }
  return out
}

/** Groups moments that share words, so that one habit is counted once. Only a first pass: a model names the causes. */
export function cluster(moments) {
  const words = moments.map(m => (m.sig ? errorWords(m.sig.slice(m.sig.indexOf(' | '))) : wordsOf(m.key.slice(0, 500))))
  const program = m => m.sig?.slice(0, m.sig.indexOf(' | '))
  // Plain follow-ups ("good, commit it") share words without sharing a problem.
  const isSameSort = (a, b) => (a.kind !== 'followed' || a.score >= 1) && (b.kind !== 'followed' || b.score >= 1) && (a.kind === 'resumed') === (b.kind === 'resumed') && program(a) === program(b) && a.procedure === b.procedure && (a.kind === 'opened') === (b.kind === 'opened')
  const parent = moments.map((_, i) => i)
  const top = i => (parent[i] === i ? i : (parent[i] = top(parent[i])))
  const index = new Map()
  words.forEach((set, i) => {
    for (const w of set) {
      for (const j of (index.get(w) ?? []).slice(-60)) if (top(i) !== top(j) && isSameSort(moments[i], moments[j]) && isAlike(set, words[j])) parent[top(i)] = top(j)
      index.set(w, [...(index.get(w) ?? []), i])
    }
  })
  const first = new Map()
  moments.forEach((m, i) => {
    if (m.procedure === undefined && m.sig === undefined) return
    const at = m.procedure ?? m.sig
    if (first.has(at)) parent[top(i)] = top(first.get(at))
    else first.set(at, i)
  })
  const groups = new Map()
  moments.forEach((m, i) => groups.set(top(i), [...(groups.get(top(i)) ?? []), m]))
  return [...groups.values()].sort((a, b) => sessionsIn(b) - sessionsIn(a) || b.length - a.length)
}
export const sessionsIn = ms => new Set(ms.map(m => m.session)).size

/**
 * Splits each group by session: the earlier half may be read to write a fix, the later half stays sealed to test it.
 * Moments that share words with nothing take turns.
 */
export function split(groups) {
  let turn = 0
  const singles = []
  for (const g of groups) {
    const order = [...new Set([...g].sort((a, b) => a.t.localeCompare(b.t)).map(m => m.session))]
    if (order.length < 2) singles.push(...g)
    else {
      const open = new Set(order.slice(0, Math.ceil(order.length / 2)))
      for (const m of g) m.isSealed = !open.has(m.session)
    }
  }
  for (const m of singles.sort((a, b) => a.t.localeCompare(b.t))) m.isSealed = turn++ % 2 === 1
}

/** Turns nobody complained about: something was done, and the person went on to other things. */
export function calmTurns(sessions, badTurns) {
  const bad = new Set(badTurns)
  const out = []
  for (const s of sessions) {
    if (s.isAgent) continue
    s.turns.forEach((turn, i) => {
      if (!turn.you || bad.has(turn) || !did(turn) || turn.isStopped || turn.denied.length > 0 || turn.own.length < 12) return
      const next = s.turns[i + 1]
      if (next && !WEAK.test(next.own.slice(0, 300)) && !STRONG.test(next.own.slice(0, 300))) out.push({ ...base(s, i, 'calm'), key: '', ask: turn.you, turnAt: turn, s })
    })
  }
  return out
}

/** The conversation as the model saw it just before the moment, short enough to replay. */
export function sceneOf(m, upTo = 0) {
  const at = m.s.turns.indexOf(m.turnAt)
  const out = []
  const first = m.s.turns.find(t => t.you)
  if (at > 1 && first !== m.s.turns[at - 1]) out.push(`(The session began with this request)\nPerson: ${clip(first.you, 700)}`)
  const before = m.s.turns[at - 1]
  if (before) out.push(`(The turn before)\nPerson: ${clip(before.you || '(nothing typed)', 900)}\n${stepsText(before.steps.slice(-6), 160)}`)
  out.push(`(Now)\nPerson: ${clip(m.ask, 3000)}`)
  if (upTo > 0) out.push(stepsText(m.turnAt.steps.slice(Math.max(0, upTo - 14), upTo), 400))
  return out.join('\n\n')
}
export const stepsText = (steps, room) =>
  steps.map(s => (s.k === 'say' ? `You said: ${clip(s.text, room * 2)}` : `You did: ${clip(s.line, room)}${s.out ? `\n  ${s.isError ? 'It failed: ' : ''}${clip(s.out.replace(/\s*\n\s*/g, ' / '), room)}` : ''}`)).join('\n')
