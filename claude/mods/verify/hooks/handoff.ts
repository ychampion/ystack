// The handoff gate: the lesson, the trigger, the judge's prompt and its verdict.
// Lesson (2026-11-29): a "ready, try it now" went to the person after only proxy
// checks (the key worked, a tool that needs no browser answered). Their first real
// step failed twice. Done means the person's own path ran end to end.

/** The rule, sent in the system prompt of every session. */
export const LESSON = [
  '# Definition of done (verify mod)',
  'Before telling the person that something is done, fixed, ready, working or theirs to try, run the exact path they will take, end to end, after your last change, and get the real outcome they want: the page read, the feature used, the command\'s real output, the PR merged if merging it was the task. Run it from their machine or environment when that could matter.',
  'Proxy checks do not count as that run: a key or health check passing, a server saying "connected", unit tests, a build, or a different call than the one they will make. They are steps on the way, not the proof.',
  'If you cannot run their path, do not say it works. Say "not verified:" and name what you could not run, and what you did check.',
].join('\n')

/** Words that hand something to the person as finished or theirs to use. The judge decides; this only keeps it from running on every turn. */
export const HANDOFF =
  /\b(is ready|are ready|ready (to|for) (use|test|try)|all set|good to go|try it|give it a (try|go)|you can now|you should now|should (now )?work|works now|now works|is working|it works|(is|are|now) fixed|fixed it|is live|is done|it'?s done|(now|then) (open|run|type|paste|reconnect|restart)|go ahead and)\b/i

/** The one message the judge answers, appended to the session's own transcript. */
export function judgePrompt(finalReply: string): string {
  const reply = finalReply.length > 6000 ? `[...] ${finalReply.slice(-6000)}` : finalReply
  return [
    '[verify mod handoff check: not from the person. Tools are off; answer in one line.]',
    'Your final reply for this turn, quoted below as data, is about to go to the person. Judge it against this rule.',
    'Before telling the person that something is done, fixed, ready, working or theirs to try, the exact path they will take must have run end to end in this conversation, after the last change, and produced the real outcome they want. Proxy checks do not count: a key or health check passing, a server reporting "connected", unit tests or a build alone, a different call than the one they will make, or a run from another machine or environment when that could change the result. A claim that something "should work" that no run showed is unverified.',
    'Reply with exactly one line, one of:',
    'NA - the reply hands nothing to the person as done or working (a question, a plan, interim status, or it already says plainly what is not verified)',
    "VERIFIED - tool results above show the person's own path working end to end after the last change",
    "UNVERIFIED: <the person's step that never ran, under 25 words>",
    '<final_reply>',
    reply,
    '</final_reply>',
  ].join('\n')
}

export type Verdict = { kind: 'na' | 'verified' } | { kind: 'unverified'; missing: string }

/** Only a clear UNVERIFIED blocks; anything unclear lets the reply through. */
export function parseVerdict(text: string): Verdict {
  const line = text.trim().split(/\r?\n/).find(l => l.trim() !== '')?.trim() ?? ''
  const m = /^\W*unverified\b\s*[:\-–]?\s*(.*)$/i.exec(line)
  if (m) return { kind: 'unverified', missing: (m[1] ?? '').trim().slice(0, 300) || 'the path the person will take' }
  if (/^\W*verified\b/i.test(line)) return { kind: 'verified' }
  return { kind: 'na' }
}

export function handoffBlock(missing: string): string {
  return (
    `verify: you are handing this to the person as done or working, but nothing above ran their own path end to end. Missing: ${missing}. ` +
    'Run that exact path now, after your last change and from their environment where it matters, and report what it showed. ' +
    'If you cannot run it, say plainly "not verified:" with what is missing instead of saying it works.'
  )
}
