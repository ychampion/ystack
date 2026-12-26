// Pure parts of keepScope and of the /fresh-look report: a limit the person put on their words ("for 4 days", "on this
// PR", "yet"), whether a saved rule still carries it, and when it ends.

import { addedText, contentWords, flat, sentences } from './look'

const DAY = 86_400_000
const COUNT: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10, 'a couple of': 2, 'a few': 3 }
const UNIT: Record<string, number> = { min: 60_000, minute: 60_000, hour: 3_600_000, hr: 3_600_000, day: DAY, week: 7 * DAY, month: 30 * DAY }
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

const SPAN = /\bfor (?:the next |about |another |at least )?(\d+|a couple of|a few|an?|one|two|three|four|five|six|seven|ten) (min|minute|hour|hr|day|week|month)s?\b/i
const LIMITS = [
  SPAN,
  /\b(?:until|till)\s+(?!i\b|you\b)[^.,;:()"”\n]{2,40}/i,
  /\b(?:until|till) (?:i|you)\b[^.,;:()"”\n]{2,40}/i,
  /\bfor (?:now|today|tonight|the moment|the time being)\b/i,
  /\b(?:just )?(?:on|in|for) this (?:PR|pull request|branch|task|session|release|run|commit|ticket|issue|sprint|one)\b/i,
  /\bthis (?:time|week|weekend|month|sprint)\b/i,
  /\b(?:just (?:this )?once|temporarily|today only|only today|tonight|today)\b/i,
  /\b(?:no|don['’]?t|do not|never)\b[^.\n]{0,60}\b(yet)\b/i, // "not yet checked" is a state, not an order
]

/** The limit in a sentence, in its own words; undefined when it has none. */
export function limitIn(sentence: string): string | undefined {
  for (const re of LIMITS) {
    const m = re.exec(sentence)
    if (m) return (m[1] === 'yet' ? 'yet' : m[0]).trim()
  }
  return undefined
}

/** The last moment the limit covers, when the words fix one: "for 4 days", "until Friday", "today". */
export function endOf(limit: string, said: number): number | undefined {
  const l = limit.toLowerCase()
  const span = SPAN.exec(l)
  if (span) return said + (COUNT[span[1] ?? ''] ?? Number(span[1])) * (UNIT[span[2] ?? ''] ?? DAY)
  const iso = /\b(20\d\d)-(\d\d)-(\d\d)\b/.exec(l)
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 23, 59).getTime()
  const day = new Date(said)
  const on = (add: number): number => new Date(day.getFullYear(), day.getMonth(), day.getDate() + add, 23, 59).getTime()
  if (/\b(?:today|tonight)\b/.test(l)) return on(0)
  if (/\btomorrow\b/.test(l)) return on(1)
  if (/\bthis (?:week|weekend)\b/.test(l)) return on((7 - day.getDay()) % 7)
  if (/\bthis month\b/.test(l)) return new Date(day.getFullYear(), day.getMonth() + 1, 0, 23, 59).getTime()
  if (!/^(?:until|till)\b/.test(l)) return undefined
  const named = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? (\d{1,2})\b/.exec(l) ?? undefined
  if (named) {
    const at = new Date(day.getFullYear(), MONTHS.indexOf(named[1] ?? ''), Number(named[2]), 23, 59)
    if (at.getTime() < said) at.setFullYear(at.getFullYear() + 1)
    return at.getTime()
  }
  const week = WEEKDAYS.findIndex(d => new RegExp(`\\b${d}\\b`).test(l))
  return week < 0 ? undefined : on((week - day.getDay() + 7) % 7 || 7)
}

/** The calendar day where the person is. */
export function dayOf(at: number): string {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Words that tell someone to do or leave something. A limit elsewhere ("back in 4 days") is not a limit on a rule. */
const ORDER = /\b(?:never|always|nobody|no one|don['’]?t|do not|not|no|stop|pause|freeze|hold|skip|leave|keep|avoid|only|must|disable|turn off|switch off|use|wait)\b/i
const ABSOLUTE = /\b(?:never|always|permanent(?:ly)?|forever|must(?: not| never)?|do not|don['’]?t|may not|banned|forbidden|not allowed|off limits|under no circumstances|no more|no longer|paused|frozen)\b/i
const LIMIT_WORDS = new Set('touch edit modify modif change alter chang say done make get want need please pause paus freeze hold skip stop leave keep avoid disable turn switch wait now today tonight yet time moment being next few couple day week month hour minute until till once temporarily pr branch session task release'.split(' '))
export const subject = (s: string): string[] => contentWords(s).filter(w => !LIMIT_WORDS.has(w) && !/^\d+$/.test(w))

/** What the person typed without the sentences they put a limit on: those give no rule that lasts. */
export const lasting = (typed: readonly string[]): string[] => typed.map(t => (t.length > MOST_TYPED ? t : sentences(t).filter(s => !ORDER.test(s) || limitIn(s) === undefined).join('\n')))

export type Said = { text: string; at: number }
export type Widened = { line: string; words: string; limit: string; said: number; end?: number }

/** Longer texts are pasted documents, handoffs or summaries: mostly not the person's own words. */
const MOST_TYPED = 2000
/** The line has a condition of its own, so it is not absolute. */
export const CONDITION = /\b(?:until|till|during|unless|without|except|while|as long as)\b/i

/** "Keep it minimal on this PR, and nobody touches billing for 4 days" is two orders, each with its own limit. */
function clauses(sentence: string): string[] {
  const parts = sentence.split(/\s*;\s+|,?\s+(?:and|but)\s+/i)
  return parts.length > 1 && parts.every(p => limitIn(p) !== undefined) ? parts : [sentence]
}

/** Lines an edit adds that turn something the person limited into a rule without an end. */
export function widened(added: string, typed: readonly Said[]): Widened[] {
  const orders = typed.filter(t => t.text.length <= MOST_TYPED).flatMap(t =>
    sentences(t.text).flatMap(clauses).flatMap(words => {
      const limit = words.length <= 400 && ORDER.test(words) ? limitIn(words) : undefined
      return limit === undefined ? [] : [{ words, limit, said: t.at, about: subject(words.replace(limit, ' ')) }]
    }),
  )
  if (orders.length === 0) return []
  const all = flat(added)
  return sentences(added).flatMap(line => {
    if (!ABSOLUTE.test(line) || CONDITION.test(line) || limitIn(line) !== undefined) return []
    const mine = subject(line)
    const hit = orders.findLast(o => {
      const shared = mine.filter(w => o.about.includes(w)).length
      const isClose = o.about.length > 1 ? shared / Math.min(mine.length, o.about.length) > 0.5 : shared / mine.length >= 0.5 // one word ("auth") says little in a long line
      // "on this branch" may come back as the branch's name: "keep fix/checks branch changes minimal".
      const place = /\bthis (PR|pull request|branch|task|session|release|run|commit|ticket|issue|sprint)$/i.exec(o.limit)?.[1]
      if (place !== undefined && flat(line).split(' ').includes(flat(place).split(' ').at(-1) ?? '')) return false
      return shared > 0 && isClose && !(` ${all} `).includes(` ${flat(o.limit)} `)
    })
    if (hit === undefined) return []
    const end = Number.isNaN(hit.said) ? undefined : endOf(hit.limit, hit.said) // NaN: typed before a resume, day unknown
    if (end !== undefined && added.includes(dayOf(end))) return []
    return [{ line, words: hit.words, limit: hit.limit, said: hit.said, ...(end === undefined ? {} : { end }) }]
  })
}

/** The sentence, or the part of a long one around its limit. */
function quote(words: string, limit: string): string {
  if (words.length <= 160) return words
  const from = Math.max(0, words.indexOf(limit) - 100)
  return `${from > 0 ? '…' : ''}${words.slice(from, from + 160)}${from + 160 < words.length ? '…' : ''}`
}

/** The same rule with the person's limit, its end, and their words. */
export function scopedLine(w: Widened): string {
  const rule = w.line.replace(/\b(?:permanently|forever|under no circumstances) ?/gi, '').replace(/^never\b/i, 'do not').replace(/[.\s]+$/, '')
  const said = `(${Number.isNaN(w.said) ? '' : `${dayOf(w.said)}, `}their words: "${quote(w.words, w.limit)}")`
  if (w.end !== undefined) return `Until ${dayOf(w.end)} only: ${rule}. After that it no longer applies. ${said}`
  const open = w.limit === 'yet' ? 'for now, until they say otherwise' : w.limit
  return `Only ${/^(?:until|till)\b/i.test(open) ? '' : 'this far: '}${open}: ${rule}. ${said}`
}

export function keepText(path: string, items: readonly Widened[]): string {
  const name = path.replace(/\\/g, '/').split('/').slice(-2).join('/')
  return [
    `fresh-look: not written. The person put a limit on this and the saved text has none, so later sessions would obey it for good (${name}):`,
    ...items.slice(0, 5).flatMap(w => [`- yours: ${w.line}`, `  with their limit: ${scopedLine(w)}`]),
    'Save it with the limit. If they have since made it permanent, send the same edit again: this is said once.',
  ].join('\n')
}
