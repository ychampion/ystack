// What old sessions said, in small pieces: which transcript rows are worth keeping, and how a search ranks the pieces.
// Pure: reading and writing is journal.ts.

/** ask: the person typed it. said/report: Claude, mid-work or at the end. summary: a compaction. brief/agent: a subagent's task and its answer. */
export type Kind = 'ask' | 'said' | 'report' | 'summary' | 'brief' | 'agent' | 'commit'
export type Piece = { t: string; s: string; k: Kind; x: string; c?: string; a?: string; f?: string[]; h?: string }

const SECRET =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)|\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{22,}|\b(?:sk|xai|pypi)-[A-Za-z0-9_-]{20,}|\b(?:xox[abeprs]|xapp)-[A-Za-z0-9-]{10,}|https:\/\/hooks\.slack\.com\/services\/\S+|\b(?:sk|rk|pk|whsec|gsk)_(?:(?:live|test)_)?[A-Za-z0-9+/=]{16,}|\bAIza[0-9A-Za-z_-]{35}|\bGOCSPX-[A-Za-z0-9_-]{20,}|\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*|\b(?:npm|rnd|hf|glpat|do[opr]_v1|re|figd|lin_api|shpat|AC)[_-][A-Za-z0-9_-]{20,}/g
/** postgres://user:password@host */
const IN_URL = /(:\/\/[^\s:@/"'`<>]{0,64}:)(?![\[$\\{])[^\s@/"'`<>]{3,200}(?=@)/g
const BEARER = /\b(bearer\s+)(?=[^\s"'`]*\d|[^\s"'`]{24})[A-Za-z0-9+/_.~=-]{12,}/gi
/** A name that says so, then a value: STRIPE_SECRET_KEY=…, password: …, api key is …. */
const NAMED = /((password|passwd|passphrase|secret|token|api[_ -]?key|access[_ -]?key|private[_ -]?key|credential|authorization)(?:[_-][A-Za-z0-9]{1,24}){0,4}["'`]?\s*(?:[:=]|is(?=\s))\s*["'`]?)([^\s"'`,;()<>]{6,})/gi
/** Whether a value after such a name can be one: not a count, a date, a variable's name, a path or a word of the sentence. */
function isValue(name: string, before: string, value: string): boolean {
  if (/^(?:\[key|\{\{|\$|%|process\.|env\.|import\.|https?:|[~./\\]|[A-Za-z]:[\\/])/.test(value) || /^[\d.:%+-]+[a-z]{0,3}$/i.test(value) || /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\W*$/.test(value)) return false
  if (/\d/.test(value)) return value.length >= (/^pass/i.test(name) ? 6 : 12)
  return /^pass/i.test(name) ? /[=:]\s*["'`]?$/.test(before) && /[A-Z!@#$%^&*]/.test(value.slice(1, -1)) : /=\s*["'`]?$/.test(before) && value.length >= 20 && /[a-z][A-Z]|[A-Z][a-z]+[A-Z]/.test(value)
}
/** Old transcripts hold keys in plain text; a copy that outlives them must not. */
export const redact = (s: string): string =>
  s
    .replace(SECRET, '[key removed]')
    .replace(IN_URL, '$1[key removed]')
    .replace(BEARER, '$1[key removed]')
    .replace(NAMED, (all, before: string, name: string, value: string) => (isValue(name, before, value) ? `${before}[key removed]` : all))

const MOST = 1400
/** Pieces of at most 1400 characters, cut between paragraphs, then lines, then anywhere. */
export function pieces(text: string): string[] {
  const out: string[] = []
  let now = ''
  const add = (part: string, glue: string) => {
    if (now !== '' && now.length + glue.length + part.length > MOST) {
      out.push(now)
      now = ''
    }
    now = now === '' ? part : now + glue + part
  }
  for (const para of text.replace(/\r/g, '').split(/\n{2,}/)) {
    if (para.length <= MOST) add(para, '\n\n')
    else for (const line of para.split('\n')) for (let i = 0; i < Math.max(line.length, 1); i += MOST) add(line.slice(i, i + MOST), '\n')
  }
  if (now.trim() !== '') out.push(now)
  return out.map(p => p.trim()).filter(p => p !== '')
}

type Row = {
  type?: string
  timestamp?: string
  sessionId?: string
  agentId?: string
  cwd?: string
  isMeta?: boolean
  isCompactSummary?: boolean
  origin?: { kind?: string }
  message?: { stop_reason?: string; content?: string | { type?: string; text?: string }[] }
}

const TYPED = new Set(['human', 'composer', 'bridge'])
const textOf = (c: NonNullable<Row['message']>['content']): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b.type === 'text').map(b => b.text ?? '').join('\n') : '')

/** A transcript row to the pieces worth keeping: what was asked, what Claude said and reported, and the summaries. Tool calls and their output are not. */
export function piecesIn(line: string, isAgent: boolean, isFirst: boolean): Piece[] {
  const isUser = line.includes('"type":"user"')
  if (!isUser && !line.includes('"type":"assistant"')) return []
  if (isUser ? line.includes('"type":"tool_result"') : !line.includes('"type":"text"')) return []
  let j: Row
  try {
    j = JSON.parse(line) as Row
  } catch {
    return []
  }
  if (!j.timestamp || !j.sessionId || (j.type !== 'user' && j.type !== 'assistant')) return []
  let text = textOf(j.message?.content).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
  let k: Kind
  if (j.type === 'assistant') {
    const isEnd = j.message?.stop_reason === 'end_turn'
    if (isAgent ? !isEnd : !isEnd && text.length < 160) return []
    k = isAgent ? 'agent' : isEnd ? 'report' : 'said'
  } else if (j.isCompactSummary) {
    if (isAgent) return []
    k = 'summary'
  } else if (isAgent) {
    if (!isFirst) return []
    k = 'brief'
    text = redact(text).slice(0, 3000)
  } else {
    if (j.isMeta || (j.origin?.kind !== undefined && !TYPED.has(j.origin.kind)) || /^(?:<(?!pasted_content)|\[Request interrupted|Caveat: )/.test(text)) return []
    k = 'ask'
    text = redact(text).slice(0, 6000)
  }
  if (text.length < 12) return []
  const base = { t: j.timestamp.slice(0, 16), s: j.sessionId, k, ...(j.cwd ? { c: j.cwd.replace(/\\/g, '/') } : {}), ...(isAgent && j.agentId ? { a: j.agentId } : {}) }
  return pieces(redact(text)).map(x => ({ ...base, x }))
}

/** A note code-threads kept about a commit. */
export function pieceOfCommit(text: string): Piece | undefined {
  let j: { sha?: string; repo?: string; subject?: string; at?: number; sessionId?: string; agentId?: string; prompts?: string[]; reasoning?: string[]; files?: string[] }
  try {
    j = JSON.parse(text)
  } catch {
    return undefined
  }
  if (!j?.sha || !j.at || !j.repo) return undefined
  const x = [`Commit ${j.sha.slice(0, 8)}: ${j.subject ?? ''}`, (j.files ?? []).slice(0, 12).join(', '), redact((j.reasoning ?? []).join('\n')).slice(0, 900)].filter(Boolean).join('\n')
  return { t: new Date(j.at).toISOString().slice(0, 16), s: j.sessionId ?? '', k: 'commit', x: redact(x), c: j.repo, h: j.sha, ...(j.files ? { f: j.files.slice(0, 12) } : {}) }
}

const STOP = new Set(
  'a about after all also an and any are as at be because been before being but by can cannot could did do does doing done down for from get got had has have he her here him his how i if in into is it its just know last let like made make me more most my new no not now of off old on one only or other our out over own really said same see she should so some still such than that the their them then there these they thing things this those through time to too under until up us use used using very want was way we went were what when where which while who why will with work worked working would you your yours'.split(' '),
)
const stem = (w: string): string => (w.length > 5 ? w.replace(/(?:ations?|ings?|ied|ies|ed|es|s|e)$/, '') : w.length > 3 ? w.replace(/s$/, '') : w)

/** The words of a question that can find something, shortened so "handoffs" finds "handoff". */
export function wordsOf(query: string): string[] {
  const raw = query.toLowerCase().match(/[\p{L}\p{N}_][\p{L}\p{N}_.\-]*[\p{L}\p{N}_]|[\p{L}\p{N}]/gu) ?? []
  const all = raw.flatMap(w => (/[.\-_]/.test(w) ? [w, ...w.split(/[.\-_]+/)] : [w]))
  return [...new Set(all.filter(w => w.length > 1 && !STOP.has(w)).map(stem))].slice(0, 24)
}

const isWordChar = (c: number): boolean => (c >= 48 && c <= 57) || (c >= 97 && c <= 122) || c > 127
/** How often a text has a word (from the start of a word), up to 3. */
export function times(lower: string, word: string): number {
  let n = 0
  for (let i = lower.indexOf(word); i >= 0 && n < 3; i = lower.indexOf(word, i + word.length)) if (i === 0 || !isWordChar(lower.charCodeAt(i - 1))) n++
  return n
}

/** A stored line made ready to be searched: in JSON a line break is the two characters \\n, and the n would look like a part of the next word. */
export const searchable = (json: string): string => json.replace(/\\./g, ' ').toLowerCase()

export type Doc<T> = { ref: T; lower: string; day: string }
export type Hit<T> = { ref: T; day: string; score: number }

/** Counts first, scores after: how much a word says depends on how many pieces have it. */
export class Ranker<T> {
  private n = 0
  private chars = 0
  private readonly words: string[]
  private readonly df: number[]
  private readonly sets: number[][]
  private readonly found: { ref: T; day: string; tf: number[]; size: number; boost: number }[] = []

  constructor(phrasings: readonly string[]) {
    const lists = phrasings.map(wordsOf).filter(l => l.length > 0)
    this.words = [...new Set(lists.flat())]
    this.df = this.words.map(() => 0)
    this.sets = lists.map(l => l.map(w => this.words.indexOf(w)))
  }

  get isEmpty(): boolean {
    return this.words.length === 0
  }

  add(ref: T, lower: string, day: string, boost = 1): void {
    this.n++
    this.chars += lower.length
    const tf = this.words.map((w, i) => {
      const n = times(lower, w)
      if (n > 0) this.df[i]!++
      return n
    })
    // Two words of one phrasing, or all of a phrasing of one word: a synonym given beside the question must be able to find something alone.
    if (this.sets.some(s => s.filter(i => tf[i]! > 0).length >= Math.min(2, s.length))) this.found.push({ ref, day, tf, size: lower.length, boost })
  }

  /** Best first. Each phrasing is scored by itself and the best one counts, so extra phrasings only ever add. */
  top(max: number): Hit<T>[] {
    const avg = this.chars / Math.max(this.n, 1)
    const idf = this.df.map(d => Math.log(1 + (this.n - d + 0.5) / (d + 0.5)))
    const full = this.sets.map(s => s.reduce((sum, i) => sum + idf[i]!, 0) || 1)
    return this.found
      .map(f => {
        const norm = 1.2 * (0.4 + (0.6 * f.size) / avg)
        const score = Math.max(
          ...this.sets.map((s, k) => {
            let sum = 0
            let covered = 0
            for (const i of s) {
              if (f.tf[i]! === 0) continue
              sum += (idf[i]! * f.tf[i]! * 2.2) / (f.tf[i]! + norm)
              covered += idf[i]!
            }
            return sum * (0.5 + covered / full[k]!)
          }),
        )
        return { ref: f.ref, day: f.day, score: score * f.boost }
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, max)
  }
}

/** The part of a piece where the question's words are densest. */
export function excerpt(text: string, words: readonly string[], most: number): string {
  if (text.length <= most) return text
  const lower = text.toLowerCase()
  const at = words.flatMap(w => {
    const i = lower.indexOf(w)
    return i < 0 ? [] : [i]
  })
  let best = 0
  let bestN = -1
  for (const i of at) {
    const from = Math.max(0, i - 80)
    const n = at.filter(j => j >= from && j < from + most).length
    if (n > bestN) [best, bestN] = [from, n]
  }
  return `${best > 0 ? '…' : ''}${text.slice(best, best + most).trim()}${best + most < text.length ? '…' : ''}`
}

const NAME_NOISE = new Set('user feedback project reference memory note notes current state only build system rule rules'.split(' '))
/** The words of a note's name that say what it is about: feature, project or tool. */
export const subjectOf = (name: string): string[] => [...new Set(name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2 && !STOP.has(w) && !NAME_NOISE.has(w) && !/^\d+$/.test(w)).map(stem))].slice(0, 4)
