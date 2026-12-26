// Two optional requirements: say what access was missing, and state a target when the brief has steps but no result to reach.

import type { AgentKind, Requirement } from './lint.ts'

export const ACCESS: Requirement = {
  id: 'access',
  text: "If something you could not open, sign in to or run held the work back, add a line 'Access I lacked: <what, and what it would have let you do>' to your report. Leave the line out if nothing was missing.",
}
export const TARGET: Requirement = {
  id: 'target',
  text: 'This brief lists steps but no result to reach. Before you start, state in one line the measurable target you work to (a number, a check that passes, an observable behaviour), and report against it at the end.',
}

const STEP = /^\s*(?:\d{1,2}[.)]|[-*•])\s+\S/gm
const INLINE_STEP = /(?:^|\s)\(?\d[.)]\s+\S/g
/** Anything a finished agent could be held to: a done line, a check, a number with a unit or comparison, a named output. */
const RESULT =
  /\b(?:done (?:when|means|criteria|=)|definition of done|acceptance|deliverables?|success(?: criteria)?|goal|target|objective|expected|must (?:pass|print|return|show|be|have|equal|match|not)|should (?:pass|print|return|show|equal|match)|(?:tests?|checks?|build|suite|ci|lint|tsc) (?:must |should |all |still )?(?:pass|succeed|is green|are green|green)|pass(?:es|ing)?|return (?:only|the|a|your|exactly|json|one)|report (?:back|the|which|what|how|under|with)|output (?:the|a|format)|until|at (?:least|most)|under \d|below \d|within \d|zero|no more than|verify)\b|[<>≤≥]=?\s*\d|\d+\s*(?:%|ms|s\b|kb|mb|x\b|words|lines|items|findings)|\bDONE\b/i

/** Work that changes something. Reading, rating and answering questions end with an answer, not a target. */
const CHANGES = /(?:^|[.:;)\]]\s+|\n\s*(?:\d{1,2}[.)]|[-*•])?\s*)(?:please )?(?:build|implement|add|fix|refactor|rewrite|create|migrate|update|remove|replace|optimi[sz]e|improve|convert|port|set up|wire|clean up|speed up|reduce|move)\b/i
const READS = /^\W*(?:you are (?:an? |the )?[^.\n]{0,80}\b(?:review|assistant|tester|judge|critic)|(?:read|review|rate|research|find|answer|compare|judge|summari[sz]e|list|investigate|audit)\b)/i

/** A builder's brief with three steps or more and nothing to measure the end by. */
export function lacksTarget(prompt: string, kind: AgentKind): boolean {
  if (kind !== 'builder') return false
  const steps = Math.max(prompt.match(STEP)?.length ?? 0, prompt.match(INLINE_STEP)?.length ?? 0)
  return steps >= 3 && CHANGES.test(prompt) && !READS.test(prompt) && !RESULT.test(prompt)
}

/** What the report says was out of reach; undefined when nothing was. */
export function accessLacked(report: string): string | undefined {
  const m = /^[\s>*_#-]*access i lacked[*_]*\s*:?[*_]*\s*(.*(?:\r?\n[ \t]*[-*] .+)*)/im.exec(report)
  const what = m?.[1]?.replace(/\s*\r?\n\s*[-*] /g, '; ').replace(/^[\s;*_-]+/, '').trim()
  return what === undefined || what === '' || /^(?:none|nothing|n\/?a|no\b|-)/i.test(what) ? undefined : what.slice(0, 500)
}

/** The gap as a decision for the inbox. Nobody waits for it: the default leaves things as they are. */
export function accessQuestion(what: string, task: string): { question: string; options: string[]; recommended: string; context: string } {
  return {
    question: `Give agents this access? ${what.length > 160 ? `${what.slice(0, 159)}…` : what}`,
    options: ['Leave it as it is', 'I will set it up', 'Tell me how to set it up'],
    recommended: 'Leave it as it is',
    context: `An agent working on "${task}" finished, and reported that it lacked this: ${what}. With it, a later agent could do that part itself. Nothing waits on your answer.`,
  }
}
