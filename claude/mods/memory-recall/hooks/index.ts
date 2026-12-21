// A tiny inverted index over memory notes and skill descriptions, matched against error text.

export type Entry = { name: string; description: string; path: string; tokens: string[]; strong: string[]; weak: string[]; project?: string; isFeedback?: boolean }

/** Claude Code's folder name for a project's memory: every character but letters and digits becomes '-'. */
export const projectDir = (folder: string) => folder.replace(/[\\/]+$/, '').replace(/[^A-Za-z0-9]/g, '-')

const STOP = new Set(
  'about above after again against also because been before being below between both cannot could does doing down during each from further have having here into itself more most once only other ought ours over same should some such than that their them then there these they this those through under until very were what when where which while whom with would your yours user users claude using used uses file files path paths error errors fails fixed issue issues instead never always must note notes memory skill skills code work works session sessions run runs running command commands tool tools'.split(
    ' ',
  ),
)

/** Specific codes identify a failure on their own: 0xC0000142, LNK1117, TS2322. */
const STRONG = /\b0x[0-9A-Fa-f]{5,}\b|\b[A-Z]{2,6}\d{3,}\b/g
/** Generic codes need corroborating words: ENOENT, EINVAL, MAX_PATH. */
const WEAK = /\bE[A-Z]{3,8}\b|\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/g

export type Tokens = { words: string[]; strong: string[]; weak: string[] }

/** Three-letter words that say nothing; the rest (npm, bun, css, sql) are what a short correction is about. */
const SHORT_STOP = new Set('the and for not you use are can did has had how its let may new now off old one our out own run say see she too two was way who why yes yet all any but get got him his her put set try per via'.split(' '))

/** `min`: the shortest word that counts. Three-letter words only help where the text is a sentence, not a log. */
export function tokenize(text: string, min = 4): Tokens {
  const words = new Set<string>()
  for (const raw of text.toLowerCase().match(/0x[0-9a-f]+|[a-z][a-z0-9_]{2,}/g) ?? []) {
    if (raw.length >= min && raw.length <= 32 && !STOP.has(raw) && !SHORT_STOP.has(raw)) words.add(raw)
  }
  const strong = [...new Set((text.match(STRONG) ?? []).map(s => s.toLowerCase()))]
  const weak = [...new Set((text.match(WEAK) ?? []).map(s => s.toLowerCase()))].filter(w => !strong.includes(w))
  for (const c of [...strong, ...weak]) words.add(c)
  return { words: [...words], strong, weak }
}

export function parseNote(path: string, text: string, isSkill: boolean): Entry | undefined {
  const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  const front = fm?.[1] ?? ''
  const name = front.match(/^name:\s*(.+)$/m)?.[1]?.trim() ?? path.replace(/^.*[\\/]/, '').replace(/\.md$/, '')
  const block = front.match(/^description:\s*[|>][-+]?\s*\r?\n((?:[ \t]+.*(?:\r?\n|$))+)/m)?.[1]
  const description = (block ? block.replace(/\s*\r?\n\s*/g, ' ') : (front.match(/^description:\s*"?(.+?)"?\s*$/m)?.[1] ?? '')).trim()
  if (!description && isSkill) return undefined
  const start = fm ? fm[0].length : 0
  const body = isSkill ? description : `${description}\n${text.slice(start, start + 1500)}`
  const t = tokenize(`${name.replace(/[-_]/g, ' ')} ${body}`)
  const isFeedback = !isSkill && (/^\s*type:\s*["']?(?:feedback|user)\b/m.test(front) || /[\\/](?:feedback|user)_[^\\/]*$/.test(path))
  return { name, description: description || name, path, tokens: t.words, strong: t.strong, weak: t.weak, ...(isFeedback ? { isFeedback } : {}) }
}

/**
 * The same notes indexed on name and description alone, for matching a prompt. A body holds the details of a fix,
 * and a typed request shares ordinary words with those far more often than with what the note is about.
 */
export function headIndex(entries: Entry[]): Index {
  return buildIndex(
    entries.map(e => {
      const t = tokenize(`${e.name.replace(/[-_]/g, ' ')} ${e.description}`)
      return { ...e, tokens: t.words, strong: t.strong, weak: t.weak }
    }),
  )
}

export type Index = { entries: Entry[]; df: Map<string, number> }

export function buildIndex(entries: Entry[]): Index {
  const df = new Map<string, number>()
  for (const e of entries) for (const t of e.tokens) df.set(t, (df.get(t) ?? 0) + 1)
  return { entries, df }
}

export type Match = { entry: Entry; score: number; shared: string[] }

const ERROR_LINE = /error|fail|fatal|exception|cannot|can't|unable|denied|not found|no such|traceback|panic|refused|timed? ?out|did not|0x[0-9a-f]{5,}|\bE[A-Z]{3,8}\b/i

/** The lines of a tool's output that state the failure; the tail when none do. */
export function focus(output: string): string {
  const tail = output.slice(-6000)
  const lines = tail.split(/\r?\n/).filter(l => ERROR_LINE.test(l) && !/\b0 fail\b|\(pass\)/i.test(l))
  return (lines.length > 0 ? lines.join('\n') : tail).slice(-3000)
}

/**
 * Best entries for an error text: rare shared words; strong codes x3, weak codes x2.
 * `own`: the memory folders that are this session's (its project's, the home folder's general one). A note from
 * another project still matches on a specific code, which means the same anywhere, but on words alone it needs
 * twice the evidence: shared dev words pulled in other projects' notes far more often than they helped.
 * Skills, and every note when `own` is left out, use the plain rule.
 */
export function match(index: Index, errorText: string, max = 2, own?: ReadonlySet<string>): Match[] {
  const n = Math.max(index.entries.length, 1)
  const err = tokenize(errorText.slice(0, 4000))
  const errWords = new Set(err.words)
  const errStrong = new Set(err.strong)
  const errWeak = new Set(err.weak)
  const scored: Match[] = []
  for (const entry of index.entries) {
    let score = 0
    let strongHits = 0
    const shared: string[] = []
    for (const t of entry.tokens) {
      if (!errWords.has(t)) continue
      const df = index.df.get(t) ?? 1
      const isStrong = errStrong.has(t) && entry.strong.includes(t)
      const isWeak = errWeak.has(t) && entry.weak.includes(t)
      if (df > n * 0.15 && !isStrong) continue // too common across notes to mean anything
      score += Math.log(n / df) * (isStrong ? 3 : isWeak ? 2 : 1)
      if (isStrong) strongHits += 1
      shared.push(t)
    }
    // Words alone must be rare on average (log-idf >= 4): shared dev words like pass/fail/exit match by accident.
    const isOther = own !== undefined && entry.project !== undefined && !own.has(entry.project)
    const isRareEnough = isOther
      ? shared.length >= 4 && score >= 24 && score / shared.length >= 5
      : shared.length >= 3 && score >= 12 && score / shared.length >= 4
    if ((strongHits >= 1 && score >= 8) || isRareEnough) scored.push({ entry, score, shared })
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, max)
}

/**
 * Notes a typed request is clearly about, from an index built by `headIndex` (name and description only).
 * Each shared word weighs log((n+1)/df): how unlikely it is that a note has it by chance. A note matches when its
 * shared words add up to 10 (two words found in one or two notes out of ~500; three unique words in a folder of 30),
 * or on one specific code (0xC0000142, LNK1117). Words in more than 8% of the notes never count. A note from another
 * project (`own` as in `match`) needs 3 words and 15. Only the request's first 1000 characters are read: the task is
 * stated there, and a pasted log after it would share words with everything (errors have their own recall).
 */
export function matchPrompt(index: Index, prompt: string, max = 3, own?: ReadonlySet<string>): Match[] {
  const n = Math.max(index.entries.length, 1)
  const common = Math.max(3, n * 0.08)
  const said = tokenize(prompt.slice(0, 1000))
  const words = new Set(said.words)
  const strong = new Set(said.strong)
  const scored: Match[] = []
  for (const entry of index.entries) {
    let score = 0
    let isCode = false
    const shared: string[] = []
    for (const t of entry.tokens) {
      if (!words.has(t)) continue
      const df = index.df.get(t) ?? 1
      if (strong.has(t) && entry.strong.includes(t)) isCode = true
      else if (df > common) continue
      score += Math.log((n + 1) / df)
      shared.push(t)
    }
    const isOther = own !== undefined && entry.project !== undefined && !own.has(entry.project)
    const [least, bar] = isOther ? [3, 15] : [2, 10]
    if (isCode || (shared.length >= least && score >= bar)) scored.push({ entry, score, shared })
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, max)
}

/** The pointer added beside a prompt: at most `max` notes and about 560 characters (~140 tokens), or nothing. */
export function promptPointer(hits: Match[], max = 3, tags: ReadonlyMap<string, string> = new Map()): string | undefined {
  const lines: string[] = []
  let size = 0
  for (const h of hits.slice(0, max)) {
    const d = h.entry.description.length > 100 ? `${h.entry.description.slice(0, 97).trimEnd()}...` : h.entry.description
    const line = `- ${h.entry.name}: ${d} (${h.entry.path})${tags.get(h.entry.path) ?? ''}`
    if (lines.length > 0 && size + line.length > 480) break
    lines.push(line)
    size += line.length
  }
  if (lines.length === 0) return undefined
  return `memory-recall: notes that look relevant to this request. Read any that fit before acting.\n${lines.join('\n')}`
}
