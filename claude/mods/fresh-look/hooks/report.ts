// Pure parts of the /fresh-look report: which saved rules nobody is quoted for, which had an end that has passed, and
// which were a remark for the moment. Reads text, changes nothing.

import { restraints, sentences, unattributed } from './look'
import { CONDITION, dayOf, endOf, limitIn, subject } from './scope'

const DAY = 86_400_000
const RULE = /\b(?:never|always|do not|don['’]?t|must|only|avoid|stop(?:ped)?|paused?|frozen|hold off|no longer|not? (?:use|run|touch|push|deploy|merge|start|dispatch))\b/i
const FIXED = /\b(?:never|always|must|permanent(?:ly)?|forever|do not|don['’]?t|no longer|not (?:used|allowed))\b/i
const QUOTE = /["“]([^"”\n]{6,300})["”]/g
const DATE = /\b(20\d\d)-(\d\d)-(\d\d)\b/g

const datesIn = (s: string): number[] => [...s.matchAll(DATE)].map(m => new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12).getTime())
/** Both are about the same thing: at least half of what the shorter one names. */
function isAbout(a: string, b: string): boolean {
  const [x, y] = [subject(a), subject(b)]
  const shared = x.filter(w => y.includes(w)).length
  return shared > 0 && shared / Math.min(x.length, y.length) >= 0.5
}
const quotesIn = (s: string): string[] => [...s.matchAll(QUOTE)].map(m => m[1] ?? '')
const unquoted = (s: string): string => s.replace(QUOTE, ' ')

export type Finding = { line: string; why: string }
export type Review = { unsaid: string[]; ended: Finding[]; passing: Finding[] }

/** A line that is a rule and names its own end ("until 2026-12-10", "for 4 days (2026-11-02)"), now in the past. */
function endedOn(line: string, now: number): Finding | undefined {
  const limit = RULE.test(line) ? limitIn(line) : undefined
  if (limit === undefined) return undefined
  const said = datesIn(line.replace(limit, ' ')).at(-1)
  const end = /20\d\d-\d\d-\d\d/.test(limit) ? endOf(limit, now) : said === undefined ? undefined : endOf(limit, said)
  if (end !== undefined) return end < now ? { line, why: `"${limit}" ended ${dayOf(end)}` } : undefined
  // No fixed end ("for now", "yet"): worth a question once it is a month old.
  return said !== undefined && now - said > 30 * DAY && !/^(?:until|till|(?:just )?(?:on|in|for) this|this time)\b/i.test(limit) ? { line, why: `"${limit}" was said on ${dayOf(said)}` } : undefined
}

/** `isNote`: a memory note, where one mention of the person covers the whole note. In CLAUDE.md each line stands alone. */
export function reviewText(text: string, isNote: boolean, now: number): Review {
  const body = text.replace(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/, (_, front: string) => `${/^description:\s*(.+)$/m.exec(front)?.[1] ?? ''}\n`)
  const lines = [...new Set(sentences(body))]
  const ended = lines.flatMap(l => endedOn(l, now) ?? [])
  const isEnded = new Set(ended.map(f => f.line))
  const unsaid = (isNote ? unattributed(text) : restraints(body)).filter(l => !isEnded.has(l) && quotesIn(l).length === 0 && datesIn(l).length === 0)
  // The quote carries a limit and the rule beside it (in a note, anywhere in the note) does not.
  const quoted = lines.flatMap(l => quotesIn(l).flatMap(q => (RULE.test(q) || /\b(?:can['’]?t|cant|pause|skip|leave)\b/i.test(q) ? [{ from: l, q, limit: limitIn(q) }] : [])))
  const passing = quoted.flatMap(({ from, q, limit }) => {
    if (limit === undefined || isEnded.has(from)) return []
    const rule = [from, ...(isNote ? lines : [])].map(l => ({ l, bare: unquoted(l) })).find(({ l, bare }) => FIXED.test(bare) && !CONDITION.test(bare) && limitIn(bare) === undefined && isAbout(bare, q) && !isEnded.has(l))
    return rule === undefined ? [] : [{ line: rule.l, why: `they said "${q.length > 90 ? `${q.slice(0, 89)}…` : q}"` }]
  })
  return { unsaid, ended, passing: [...new Map(passing.map(p => [p.line, p])).values()] }
}

export type Reviewed = Review & { file: string }
const clip = (s: string): string => (s.length > 150 ? `${s.slice(0, 149)}…` : s)

function section(title: string, rows: readonly { file: string; items: readonly string[] }[]): string[] {
  const full = rows.filter(r => r.items.length > 0)
  if (full.length === 0) return []
  return ['', title, ...full.flatMap(r => [r.file, ...r.items.slice(0, 4).map(i => `  - ${i}`), ...(r.items.length > 4 ? [`  - and ${r.items.length - 4} more`] : [])])]
}

/** The whole report; undefined when there is nothing to go through. */
export function reportText(files: readonly Reviewed[]): string | undefined {
  const parts = [
    ...section('Limits that have run out, or are old enough to ask about:', files.map(f => ({ file: f.file, items: f.ended.map(x => `${clip(x.line)}  [${x.why}]`) }))),
    ...section('Said for the moment, saved as a standing rule:', files.map(f => ({ file: f.file, items: f.passing.map(x => `${clip(x.line)}  [${x.why}]`) }))),
    ...section('Rules with no quote or date from you. Some may be plain technical facts, or rules you wrote yourself:', files.map(f => ({ file: f.file, items: f.unsaid.map(clip) }))),
  ]
  return parts.length === 0 ? undefined : parts.slice(1).join('\n')
}

export const OFFER =
  'Go through what /fresh-look listed with me. For each rule: if I said it, quote me with the date and keep any limit I gave; if its end has passed, or it was a remark for the moment, propose deleting it or giving it an end; if it records one incident, rewrite it as what happened and when. Back up the files first, show me the diff, and change nothing until I say so.'
