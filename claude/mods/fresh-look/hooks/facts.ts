// Pure parts of memoryFacts: which lines of a memory note tell Claude how to behave, as opposed to what happened, how a
// tool misbehaves, or what the person decided and when.

import { sentences } from './look'

/** An order at the start of a sentence or clause, or addressed to Claude. */
const ORDER = /(?:^|[:;,] |\*\*|\b(?:you|claude|agents?|sessions?|subagents?|and|so|then) )(?:should |must )?(?:never|always|must(?: not| never| always)?|do not|don['’]?t)(?: ever| just| simply)? ([a-z]+)/gi
/** What Claude does as an agent: how it asks, checks, reports, edits and delegates. "Kill", "mount" or "pass" are about a tool. */
const BEHAVIOUR = new Set(
  'ask check double re verify confirm review run rerun test read reread plan assume guess claim say tell call report announce promise summarize touch edit change modify refactor rewrite rename add remove delete commit push merge deploy publish post send write create make start stop end wait hold skip leave keep use suggest propose recommend offer include mention explain delegate dispatch spawn launch orchestrate trust rely believe repeat treat reopen decide proceed continue build implement'.split(' '),
)
/** It says why or what happens otherwise, or names a command, flag, path or code: a hazard worth knowing. */
export const HAZARD = /, so (?:don['’]?t|do not|never)\b|`|\bbecause\b|\botherwise\b|\bsince\b|\bor (?:it|the|you|they|else|\w+ (?:fails?|breaks?|dies|hangs?|is|are|gets?|will|creates?))\b|\bso (?:it|the|that)\b|[:;(—–] ?(?:it|its|the|this|that|they|a|an|on|in)\b|\s--?[a-z]|[A-Z]{2,}_|\w[/\\]\w|\.\w{2,4}\b|\b0x|\b(?:fails?|breaks?|crash\w*|hangs?|cancels?|corrupts?|overwrites?|loses|leaks?|deadlocks?)\b/
const DATE = /\b20\d\d-\d\d(?:-\d\d)?\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}\b/i
const PERSON = /\b(?:owner|user|person|he|she|they|i)\b/i

export const isMemoryNote = (path: string): boolean => /[\\/]memory[\\/][^\\/]+\.md$/i.test(path) && !/[\\/]MEMORY\.md$/i.test(path)

const names = (s: string): boolean => PERSON.test(s) && (DATE.test(s) || /["“][^"”\n]{8,}["”]/.test(s))
const ONE_TOPIC = 3000

/**
 * The person's own dated decision, or their quoted words: a fact about what they said, so the lines that apply it stay.
 * A short note is about one decision, so one mention covers it. In a longer one it has to stand in the same paragraph.
 */
export function isDecided(line: string, note: string): boolean {
  if (note.length <= ONE_TOPIC) return sentences(note).some(names) || names(note.replace(/\s+/g, ' '))
  return note.split(/\r?\n/).some(p => p.includes(line.slice(0, 60)) && names(p))
}

/** An order about how Claude works. */
export const isOrder = (s: string): boolean => [...s.matchAll(ORDER)].some(m => BEHAVIOUR.has((m[1] ?? '').toLowerCase()))

/** The lines `added` puts in a note that are orders to Claude with no reason, no fact and nobody's dated decision behind them. */
export function behaviourRules(added: string, note: string): string[] {
  return sentences(added.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')).filter(s => !HAZARD.test(s) && !DATE.test(s) && isOrder(s) && !isDecided(s, note))
}

const clip = (s: string): string => (s.length > 160 ? `${s.slice(0, 159)}…` : s)

export const factsText = (path: string, rules: readonly string[]): string =>
  [
    `fresh-look: not written. Memory notes hold dated facts here, and ${rules.length === 1 ? 'this is a rule' : 'these are rules'} for how you behave (${path.replace(/\\/g, '/').split('/').at(-1)}):`,
    ...rules.slice(0, 5).map(r => `- ${clip(r)}`),
    'Two ways on. Write what happened, with the date: what went wrong, why, what fixed it, or what the person said in their words. Or, if it should hold every time, show the person the line as a diff to CLAUDE.md and add it when they say yes.',
    'This is said once; a tool that misbehaves or a decision of theirs is a fact, so give its reason or its date.',
  ].join('\n')
