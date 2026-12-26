// Which measured-looking numbers in a message come from nowhere: not in any output seen, not a rounding, unit
// change or simple sum of numbers that are. When in doubt a number counts as sourced: a false alarm costs a turn.

export type Claim = { raw: string; value: number; kind: Kind; slack: number; digits: number; bound?: 'under' | 'over'; sentence: string }
type Kind = 'time' | 'percent' | 'times' | 'size' | 'rate' | 'runs' | 'tokens'

/** Unit -> what one of it is in the kind's base (seconds, bytes, plain). */
const UNITS: Record<string, [Kind, number]> = {
  ns: ['time', 1e-9], 'µs': ['time', 1e-6], ms: ['time', 1e-3], milliseconds: ['time', 1e-3], s: ['time', 1], sec: ['time', 1], secs: ['time', 1], second: ['time', 1], seconds: ['time', 1],
  min: ['time', 60], mins: ['time', 60], minute: ['time', 60], minutes: ['time', 60], hour: ['time', 3600], hours: ['time', 3600],
  '%': ['percent', 0.01], percent: ['percent', 0.01], x: ['times', 1], '×': ['times', 1],
  kb: ['size', 1e3], mb: ['size', 1e6], gb: ['size', 1e9], tb: ['size', 1e12], kib: ['size', 1024], mib: ['size', 1024 ** 2], gib: ['size', 1024 ** 3],
  'req/s': ['rate', 1], 'requests/s': ['rate', 1], 'ops/s': ['rate', 1], 'tokens/s': ['rate', 1], 'tok/s': ['rate', 1], rps: ['rate', 1], qps: ['rate', 1], fps: ['rate', 1],
  runs: ['runs', 1], trials: ['runs', 1], iterations: ['runs', 1], samples: ['runs', 1], requests: ['runs', 1], repetitions: ['runs', 1], tokens: ['tokens', 1],
}
const NUM = String.raw`(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?([kKM](?![a-zA-Z]))?`
const UNIT = Object.keys(UNITS).sort((a, b) => b.length - a.length).map(u => u.replace('/', '\\/')).join('|')
/** Minutes and hours come from clock times as often as from an output, so they are read but never questioned. */
const ASKED = Object.keys(UNITS).filter(u => !/^(min|mins|minutes?|hours?)$/.test(u)).sort((a, b) => b.length - a.length).map(u => u.replace('/', '\\/')).join('|')
const CLAIM = new RegExp(String.raw`(?<![\w.,\-–/#$€£₹:=@+])(~|≈)?\s?${NUM}(?:\s?|-)(${ASKED})(?![\w/])`, 'gi')

/** Plans, settings and guesses: a number here says what should be, not what was measured. */
const NOT_MEASURED =
  /\b(would|should|could|might|may|will|won't|if|unless|until|when|whenever|estimat\w*|expect\w*|guess\w*|likely|probably|target\w*|goal|limit\w*|cap(s|ped)?|max\w*|min(imum)?|at (most|least)|up to|time[sd]?[- ]?out\w*|threshold\w*|budget\w*|default\w*|set to|setting|config\w*|plan\w*|every|each|per|after|wait\w*|retr(y|ies)|interval\w*|debounce\w*|delay\w*|poll\w*|ttl|expir\w*|cache[sd]? for|allow\w*|need\w*|want\w*|suggest\w*|recommend\w*|typical\w*|usual\w*|often|general\w*|not verified|unverified|not measured|unmeasured|assum\w*|you (said|asked|gave|mentioned)|says?|sizes?|according|reported by|claims?)\b/i
const COMPARES = /\b(faster|slower|smaller|larger|bigger|fewer|less|more|cheaper|better|speed-?up|improve\w*|reduc\w*|higher|lower|quicker|as (long|fast|much|many|big)|the (cost|price|size|time|speed))\b/i
const OWN_COUNT = /\b(add(ed|s)?|wrote|written|new|creat\w+)\b/i

/** The prose of a message: no code, links, paths or quotes. */
export function prose(text: string): string {
  return text
    .replace(/```[\s\S]*?(```|$)/g, '\n')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/^\s*>.*$/gm, '')
    .replace(/\]\([^)\n]*\)/g, ']')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/"[^"\n]{0,300}"|“[^”\n]{0,300}”/g, ' ')
}

const toNumber = (whole: string, frac = '', suffix = ''): number => Number(whole.replace(/,/g, '') + frac) * (/k/i.test(suffix) ? 1e3 : suffix === 'M' ? 1e6 : 1)

/** The measured-looking numbers of a message. */
export function claims(text: string): Claim[] {
  const out: Claim[] = []
  for (const sentence of prose(text).split(/\n|(?<=[.!?;])\s+(?=[A-Z*"(])/)) {
    if (NOT_MEASURED.test(sentence)) continue
    for (const m of sentence.matchAll(CLAIM)) {
      const [raw = '', approx, whole = '', frac, suffix, unit = ''] = m
      const [kind, scale] = UNITS[unit.toLowerCase()] ?? ['runs', 1]
      if (kind === 'times' && !COMPARES.test(sentence)) continue
      if (kind === 'runs' && OWN_COUNT.test(sentence)) continue
      const shown = toNumber(whole, frac, suffix)
      if (shown === 0 || (kind === 'percent' && shown === 100)) continue
      if (shown < 3 && !frac && kind !== 'times' && kind !== 'percent') continue // "1 s", "2 runs": said, not measured
      const before = sentence.slice(Math.max(0, (m.index ?? 0) - 24), m.index)
      const isLoose = approx !== undefined || /\b(about|around|roughly|nearly|almost|approximately|some|circa)\s*$/i.test(before)
      const bound = /\b(under|below|less than|within|<)\s*$/i.test(before) ? 'under' : /\b(over|above|more than|beyond|past|>)\s*$/i.test(before) ? 'over' : undefined
      out.push({ raw: raw.trim(), value: shown * scale, kind, digits: digits(shown), slack: scale * slackOf(shown, whole, frac, suffix, isLoose), sentence: sentence.trim().slice(0, 200), ...(bound ? { bound } : {}) })
    }
  }
  return out
}

/** How far off a source may be: the last digit shown; for "about 40", 15%. */
function slackOf(shown: number, whole: string, frac = '', suffix = '', isLoose: boolean): number {
  const step = 10 ** -Math.max(0, frac.length - 1) * (/k/i.test(suffix) ? 1e3 : suffix === 'M' ? 1e6 : 1)
  const isRound = !frac && /[1-9]0+$/.test(whole) && shown >= 100
  return Math.max(step, isLoose ? shown * 0.15 : isRound ? shown * 0.05 : 0)
}

/** Words beside a bare number that say what it measures ("p95: 41.2", "size 1024", "17 passed"). */
const HINT: Record<Kind, RegExp> = {
  time: /\b(time|took|duration|latency|elapsed|wall|p\d\d|avg|average|mean|median|ms|secs?|seconds|minutes)\b|_(ms|s|sec|secs|seconds|time)\b|[a-z](Ms|Sec|Secs|Seconds)\b/i,
  percent: /%|\b(percent|pct|rate|share|accuracy|coverage|score|precision|recall|f1|auc|cpu)\b|_(pct|rate|acc|score)\b|pass\w*\b.*\bfail/i,
  times: /\b(speed-?up|ratio|factor|faster|slower)\b|\dx\b|×/i,
  size: /\b(bytes?|size|[kmgt]i?b|used|free|avail|available|rss|heap|disk|du|ls -\w*l\w*)\b|[a-z](Bytes|Size)\b|_(bytes|size)\b/i,
  rate: /\/s\b|per.?sec|\b(rps|qps|fps|throughput|ops)\b/i,
  runs: /\b(runs?|trials?|iterations?|samples?|requests?|reps?|repetitions?|repeats?|rounds?|n|count|seq)\b|range\(/i,
  tokens: /token|_usage\b/i,
}
/** What one of a bare number may be in the kind's base. */
const BARE: Record<Kind, number[]> = { time: [1, 1e-3], percent: [1, 0.01], times: [1], size: [1, 1024, 1024 ** 2, 1024 ** 3, 1e3, 1e6, 1e9], rate: [1], runs: [1], tokens: [1] }
const KINDS = Object.keys(HINT) as Kind[]

/** Digits that carry information: 40 -> 1, 41.2 -> 3. */
const digits = (n: number): number => String(Number(Math.abs(n).toPrecision(12))).replace(/e.*$/, '').replace('.', '').replace(/^0+|0+$/g, '').length

/** A sorted set of numbers, searched by range. */
class Range {
  private readonly values = new Set<number>()
  private sorted: number[] | undefined
  add(n: number): void {
    if (this.values.has(n)) return
    this.values.add(n)
    this.sorted = undefined
  }
  has(lo: number, hi: number): boolean {
    const all = (this.sorted ??= [...this.values].sort((a, b) => a - b))
    let a = 0
    let b = all.length
    while (a < b) {
      const mid = (a + b) >> 1
      if (all[mid]! < lo) a = mid + 1
      else b = mid
    }
    return a < all.length && all[a]! <= hi
  }
}

/** Digits that measure nothing: colours, dates and clock times, ids and hashes, versions, addresses, line numbers. */
const NOISE = /\x1b\[[0-9;]*m|\b\d{4}-\d\d-\d\d([T ]\d\d:\d\d(:\d\d)?(\.\d+)?Z?)?|\b\d\d?:\d\d(:\d\d(\.\d+)?)?\s?([AP]M)?\b|\b(?=[0-9a-f-]*[a-f])(?=[0-9a-f-]*\d)[0-9a-f]{6,}(-[0-9a-f]{4,})*\b|\bv?\d+\.\d+\.\d+[\w.-]*|:\d+(:\d+)?(?=[:)\s,]|$)/gi

/** Every number seen, filed under what it measures; a bare number with no word beside it is kept apart. */
export class Seen {
  private readonly bare = new Range()
  private readonly of = new Map<Kind, Range>(KINDS.map(k => [k, new Range()]))
  /** The weaker matches: bare numbers with a word beside them, and column sums. In a long session some always fit, so they last one turn. */
  private weak = new Map<Kind, Range>(KINDS.map(k => [k, new Range()]))

  newTurn(): void {
    this.weak = new Map(KINDS.map(k => [k, new Range()]))
  }

  /** `about` is the command behind the text: its words say what its bare numbers are. In source code (`isCode`) a bare number measures nothing. */
  add(text: string, about = '', isCode = false): void {
    const lines = text.replace(NOISE, ' ').split('\n').map(l => l.replace(/^\s*\d+(→|\t)/, ''))
    const head = `${about.slice(0, 2000)}\n${lines.filter(l => l.trim()).slice(0, 2).join('\n').slice(0, 1000)}`
    const wide = new Set(KINDS.filter(k => HINT[k].test(head)))
    const columns: Map<Kind | 'bare', number[]>[] = []
    for (const line of lines) {
      const found = numbersIn(line)
      if (found.length === 0) continue
      const near = isCode ? [] : KINDS.filter(k => wide.has(k) || HINT[k].test(line))
      for (const [c, { n, kind }] of found.entries()) {
        if (kind) this.of.get(kind)!.add(n)
        else {
          this.bare.add(n)
          for (const k of near) for (const f of BARE[k]) this.weak.get(k)!.add(n * f)
        }
        if (c < 12) {
          const col = (columns[c] ??= new Map())
          for (const k of kind ? [kind] : (near as (Kind | 'bare')[]).concat('bare')) {
            const all = col.get(k)
            if (!all) col.set(k, [n])
            else if (all.length < 5000) all.push(n)
          }
        }
      }
      for (const f of line.matchAll(/(\d+)\s*(?:\/|of|out of)\s*(\d+)/g)) if (Number(f[2])) this.weak.get('percent')!.add(Number(f[1]) / Number(f[2]))
      const passed = /(\d+)\s*pass/i.exec(line)
      const failed = /(\d+)\s*fail/i.exec(line)
      if (passed && failed) this.weak.get('percent')!.add(Number(passed[1]) / Math.max(1, Number(passed[1]) + Number(failed[1])))
    }
    // A total, an average or a middle value of a column is simple arithmetic too.
    for (const col of columns)
      for (const [kind, all] of col ?? []) {
        if (all.length < 2 || all.length > 60) continue
        const sum = all.reduce((a, b) => a + b, 0)
        const sorted = [...all].sort((a, b) => a - b)
        for (const n of [sum, sum / all.length, (sorted[(all.length - 1) >> 1]! + sorted[all.length >> 1]!) / 2])
          if (kind === 'bare') this.bare.add(n)
          else for (const f of BARE[kind]) this.weak.get(kind)!.add(n * f)
      }
  }

  hasDirect(c: Claim): boolean {
    const lo = (c.value - c.slack - (c.bound === 'under' ? c.value * 0.3 : 0)) * (1 - 1e-9)
    const hi = (c.value + c.slack + (c.bound === 'over' ? c.value * 0.3 : 0)) * (1 + 1e-9)
    if (this.of.get(c.kind)!.has(lo, hi) || this.weak.get(c.kind)!.has(lo, hi)) return true
    // Three or more digits that agree are no accident, whatever stood beside them.
    return c.digits >= 3 && BARE[c.kind].some(f => this.bare.has(lo / f, hi / f))
  }

  hasPlain = (n: number): boolean => this.bare.has(n, n) || [...this.of.values(), ...this.weak.values()].some(r => r.has(n, n))
}

/** A sum, difference, ratio or percentage of two of the numbers. */
export function derives(c: Claim, from: readonly number[]): boolean {
  const near = (v: number): boolean => Math.abs(v - c.value) <= c.slack * 1.05
  const isRatio = c.kind === 'percent' || c.kind === 'times'
  return from.some((a, i) =>
    from.some((b, j) => i !== j && a !== 0 && b !== 0 && (isRatio ? near(a / b) || near(Math.abs(a - b) / b) : near(a - b) || near(a + b))),
  )
}

const SEEN_NUM = new RegExp(String.raw`${NUM}(?:e([+-]?\d+))?(?:\s?(${UNIT})(?![\w/]))?`, 'gi')
export function numbersIn(line: string): { n: number; kind?: Kind }[] {
  const out: { n: number; kind?: Kind }[] = []
  for (const m of line.matchAll(SEEN_NUM)) {
    const plain = toNumber(m[1]!, m[2], m[3]) * (m[4] ? 10 ** Number(m[4]) : 1)
    const unit = m[5] ? UNITS[m[5].toLowerCase()] : undefined
    if (Number.isFinite(plain)) out.push(unit ? { n: plain * unit[1], kind: unit[0] } : { n: plain })
  }
  // df, du and free write "19G" and "2.6Gi"; ls and stat write plain bytes.
  for (const m of line.matchAll(/(?<![\w.])(\d+(?:\.\d+)?)([KMGT])(i?)\b/g)) for (const base of m[3] ? [1024] : [1024, 1000]) out.push({ n: Number(m[1]) * base ** ('KMGT'.indexOf(m[2]!) + 1), kind: 'size' })
  for (const m of line.matchAll(/(?<![\w.])\d{6,14}(?![\w.])/g)) out.push({ n: Number(m[0]), kind: 'size' }, { n: Number(m[0]) * 1024, kind: 'size' })
  for (const m of line.matchAll(/(?:(\d+)\s?h\s?)?(\d+)\s?m(?:in)?\s?(\d+(?:\.\d+)?)\s?s/g)) out.push({ n: Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]), kind: 'time' })
  return out
}

/** The claims nothing seen accounts for, one per distinct number. */
export function unsourced(message: string, seen: Seen): Claim[] {
  const all = claims(message)
  if (all.length === 0) return []
  const direct = all.filter(c => seen.hasDirect(c))
  const open = all.filter(c => !direct.includes(c))
  if (open.length === 0) return []
  // Operands: numbers in the message that have a source themselves, and outputs' own measurements for a ratio.
  const said = [...new Set([...direct.map(c => c.value), ...numbersIn(prose(message)).map(x => x.n).filter(n => seen.hasPlain(n))])].slice(0, 60)
  const left = open.filter(c => !derives(c, said))
  return left.filter((c, i) => left.findIndex(o => o.raw === c.raw) === i)
}

export function numbersNote(list: readonly Claim[]): string {
  return (
    `receipts: no output this session shows ${list.length === 1 ? 'this number' : 'these numbers'} from your message: ${list.slice(0, 6).map(c => `"${c.raw}" (${c.sentence.length > 90 ? c.sentence.slice(0, 87) + '...' : c.sentence})`).join('; ')}. ` +
    'For each: name the output it comes from, measure it now (from the raw data, with a fresh script), or drop it. Then send the message again. If it is an estimate, call it one.'
  )
}
