// Pure parts of /go-ahead: a yes the person gives once, in their own words, and the count of yeses that suggests one.

export type Yes = { text: string; at: number }
export type Scoped = Yes & { isEverywhere: boolean }
export type Given = { steps: string[]; at: number }

export const EVERYWHERE = 'go:everywhere'
const folder = (root: string): string => root.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
export const goKey = (root: string): string => `go:${folder(root)}`
export const givenKey = (root: string): string => `given:${folder(root)}`
export const offeredKey = (root: string): string => `offered:${folder(root)}`

export type GoArgs = { kind: 'list' } | { kind: 'add'; text: string; isEverywhere: boolean } | { kind: 'remove'; n: number }

export function parseGoArgs(args: string): GoArgs {
  const a = args.trim()
  const gone = /^remove\s+(\d+)$/i.exec(a)
  if (gone) return { kind: 'remove', n: Number(gone[1]) }
  const wide = /^--everywhere\b\s*(.*)$/s.exec(a)
  const text = (wide ? (wide[1] ?? '') : a).replace(/\s+/g, ' ').trim()
  return text === '' ? { kind: 'list' } : { kind: 'add', text, isEverywhere: wide !== null }
}

/** Stored values come from a file: keep only what has the right shape. */
export const readYeses = (v: unknown): Yes[] =>
  Array.isArray(v) ? v.filter((y): y is Yes => typeof y?.text === 'string' && typeof y?.at === 'number') : []
export const readGiven = (v: unknown): Given[] =>
  Array.isArray(v) ? v.filter((g): g is Given => typeof g?.at === 'number' && Array.isArray(g?.steps) && g.steps.every((s: unknown) => typeof s === 'string')) : []

const day = (at: number): string => new Date(at).toISOString().slice(0, 10)

export const listText = (yeses: readonly Scoped[]): string =>
  yeses.length === 0
    ? 'No standing yes here. Give one in your own words, for example: /go-ahead commit, push and deploy this site once the tests pass. Add --everywhere to cover every folder.'
    : [...yeses.map((y, i) => `${i + 1}. ${y.text}  (${y.isEverywhere ? 'everywhere' : 'this folder'}, ${day(y.at)})`), 'Take one back with /go-ahead remove <n>.'].join('\n')

/** What Claude is told: the person's words, and that they cover what they name and no more. */
export const standingText = (yeses: readonly Yes[]): string =>
  [
    'fresh-look: the person gave you a standing yes with /go-ahead. Their words:',
    ...yeses.map(y => `- "${y.text}" (${day(y.at)})`),
    'That is them asking for those steps. When your work reaches one and the conditions they named are met, take it and report it; do not end the turn to ask again.',
    'It covers what the words name and nothing more. Force-pushing, deleting, spending, changing who can see something and messaging people still need their yes unless the words name them. If a check fails or something looks wrong, stop and say so. A later message from them overrides it.',
  ].join('\n')

/** The same, for a subagent: its brief can narrow the yes. */
export const agentText = (yeses: readonly Yes[]): string => `${standingText(yeses)}\nIt covers your work on this task too. Where your brief says less, the brief wins.`

/**
 * Something the person typed may limit a shipping step ("don't push yet", "keep it local"). A subagent can't see that, so
 * it then gets no standing yes and leaves those steps to the main session. A summary is Claude's text and doesn't count.
 */
export const mayLimit = (typed: readonly string[]): boolean =>
  typed.some(
    t =>
      !isSummary(t) &&
      ((/(?:commit|push|merg|deploy|ship|publish|releas|\bPRs?\b|pull request|\blive\b)/i.test(t) &&
        /\b(?:do not|don['’]?t|not|never|no|hold|wait|until|only|yet|later|before|stop|pause|leave|skip|unless|without)\b/i.test(t)) ||
      /\b(?:keep (?:it|this|that|everything) local|locally only|uncommitted|let me (?:look|review|check|see)|(?:look|review|see|check) (?:at )?(?:it|this|that)? ?first|hold off|undo the go-ahead)\b/i.test(t)),
  )

/** Blocks the harness puts in user messages. Any other tag is the person's own text: dropping it could drop a limit. */
const HARNESS_BLOCK =
  /^<(task-notification|system-reminder|local-command-caveat|local-command-stdout|local-command-stderr|command-name|command-message|command-args|bash-input|bash-stdout|bash-stderr|artifact-view-context)(?:\s[^>]*)?>([\s\S]*?)<\/\1>\s*/

/** The person's words in a transcript message; undefined when there are none. */
export function personText(text: string): string | undefined {
  let rest = text.trim()
  let name: string | undefined
  let args = ''
  for (let m = HARNESS_BLOCK.exec(rest); m; m = HARNESS_BLOCK.exec(rest)) {
    if (m[1] === 'command-name') name = m[2]?.trim().replace(/^\//, '')
    if (m[1] === 'command-args') args = m[2]?.trim() ?? ''
    rest = rest.slice(m[0].length)
  }
  return [isOwnCommand(name) ? '' : args, rest].filter(t => t !== '').join('\n') || undefined
}

/** The message a compacted conversation goes on from: Claude's words. A line can come before it. */
export const isSummary = (text: string): boolean => /^\s*This session is being continued from a previous conversation/im.test(text)

/** /go-ahead and its answers are the yes itself, not something typed beside it. */
export const isOwnCommand = (name: string | undefined): boolean => name !== undefined && /^(?:fresh-look:)?(?:go-ahead|fresh-look)$/.test(name)

const STEPS: readonly (readonly [string, RegExp])[] = [
  ['commit', /\bcommit(?:ted)?\b/i],
  ['push', /\bpush(?:ed)?\b/i],
  ['open pull requests for', /\b(?:open|create)\b[^.?\n]{0,30}\b(?:PRs?|pull requests?)\b/i],
  ['merge', /\bmerged?\b/i],
  ['deploy', /\b(?:re)?deploy(?:ed)?\b/i],
]
const ASK = /\b(?:want me to|do you want|shall i|should i|can i|may i|ready for me to|would you like me to|ok(?:ay)? (?:to|if i|for me to))\b/i

const stepsIn = (text: string): string[] => STEPS.filter(([, re]) => re.test(text)).map(([name]) => name)

/** The shipping steps the message ends by asking a yes for; empty when it asks for none. */
export function askedSteps(message: string): string[] {
  const end = message.split(/\r?\n\s*\r?\n/).filter(p => p.trim() !== '').slice(-2).join('\n')
  const questions = end.match(/[^?\n]*\?/g) ?? []
  return stepsIn(questions.filter(q => ASK.test(q)).join('\n'))
}

/** A plain yes: short, one line, no condition or change attached. */
export function isPlainYes(text: string): boolean {
  const t = text.trim()
  return (
    t.length <= 60 &&
    !/[\n?]/.test(t) &&
    /^(?:yes|yep|yeah|yup|sure|ok(?:ay)?|go|do it|ship it|please do|approved|(?:yo)?u have my ok)\b/i.test(t) &&
    !/\b(?:but|if|no|not|don['’]?t|only|except|wait|first|instead|until|unless|before|after)\b/i.test(t)
  )
}

const MONTH = 30 * 24 * 3600 * 1000

/** The steps the person has said yes to at least twice in a month and that no standing yes names yet. */
export function repeatedSteps(given: readonly Given[], yeses: readonly Yes[], now: number): string[] {
  const covered = new Set(yeses.flatMap(y => stepsIn(y.text)))
  const recent = given.filter(g => now - g.at < MONTH)
  return STEPS.map(([name]) => name).filter(s => !covered.has(s) && recent.filter(g => g.steps.includes(s)).length >= 2)
}

/** The command to offer. The person edits or ignores it; nothing is recorded until they press Enter. */
export function offerText(steps: readonly string[]): string {
  const list = steps.length < 2 ? steps.join('') : `${steps.slice(0, -1).join(', ')} and ${steps.at(-1)}`
  return `/go-ahead ${list} my own work here once its tests pass`
}
