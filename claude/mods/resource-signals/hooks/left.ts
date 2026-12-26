// Pure logic for the late counter (when the room left starts to matter) and for spotting an open-ended task.

/** Where the room ends: the size at which the conversation is compacted, or the window itself when that is off. */
export type Limit = { at: number; isCompacted: boolean }

const STEPS = [60, 70, 80, 85, 90, 95]
const k = (n: number): string => `${Math.round(n / 1000)}k`

/** The highest step reached, 0 below the first. A compaction brings it down again, so the next fill is told too. */
export function stepOf(tokens: number, limit: Limit): number {
  const percent = (100 * tokens) / limit.at
  return STEPS.findLast(s => percent >= s) ?? 0
}

/** The line for a step. A number is enough early on; near the end it says what to do with the room left. */
export function lateLine(tokens: number, limit: Limit, step: number): string {
  const facts = `resource-signals: ${k(tokens)} of ${k(limit.at)} tokens used, ${k(Math.max(0, limit.at - tokens))} left before this conversation ${limit.isCompacted ? 'is summarised to make room' : 'is full and stops'}.`
  if (step < 80) return facts
  return limit.isCompacted
    ? `${facts} Work goes on after that, from the summary: put exact findings you still need into a file.`
    : `${facts} Write the results you have to where they belong now, then go on with what still fits.`
}

/**
 * What the context holds now. The engine's figure is from the last reply, so it leaves out everything read since:
 * after eight files at once it can be 60k behind, just when the room matters. Results that came in since are added
 * at 3 characters a token, on the high side so the warning comes early rather than late.
 */
export class Fill {
  private since = 0
  private last: number | undefined
  private isScripted = false
  /** Counts one tool result. In Code Mode only what the script hands back is read, not each call inside it. */
  add(tool: string, chars: number): void {
    if (tool === 'REPL') this.isScripted = true
    if (!this.isScripted || tool === 'REPL' || tool === 'Poll') this.since += chars
  }
  now(tokens: number, chars: number, tool: string): number {
    if (tokens !== this.last) this.since = 0 // a new reply: it counted what came before it
    this.last = tokens
    this.add(tool, chars)
    return tokens + Math.floor(this.since / 3)
  }
}

const OPEN = /\b(overnight|all night|while i (?:sleep|am away|'m away)|as long as it takes|(?:keep|don'?t stop) (?:going|working)?\s*until|from scratch|end[- ]to[- ]end|(?:the )?(?:whole|entire|full|complete) (?:thing|app|product|site|codebase|repo|system|project|platform|rewrite))\b/i
const MAKES = /\b(build|implement|create|write|rewrite|redesign|refactor|migrate|research|audit|port|ship|develop|make)\b/i
const HAS_TIME = /\b(?:\d+(?:\.\d+)?|an?|one|two|three|half an?)\s*-?\s*(?:m|min|mins|minutes?|h|hrs?|hours?|days?)\b|\b(?:by|before|until|till)\s+(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b|noon|midnight|tonight|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|\bdeadline\b|\bquick(?:ly)?\b/i

/** A task that could run for hours and names no time: asks for something to be made, and says it is all of it or gives a long brief. */
export function isOpenEnded(text: string): boolean {
  const own = text.replace(/<pasted_content[^>]*>[\s\S]*?<\/pasted_content[^>]*>|```[\s\S]*?```/g, ' ').trim()
  if (/^(?:\/|\[Artifact comment|<system-reminder>)/.test(own) || !MAKES.test(own) || HAS_TIME.test(own)) return false
  return OPEN.test(own) || own.split(/\s+/).length >= 250
}
