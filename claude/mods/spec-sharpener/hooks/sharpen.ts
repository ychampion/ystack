// Detects a large, open build request. No model call: the main model, with the full context, asks.

const BUILD = /\b(build|create|implement|make|design|ship|launch|develop|rewrite|re-?architect|architect|set ?up|scaffold|port|redesign|overhaul)\b/i
const SCOPE =
  /\b(app|application|product|platform|system|service|site|website|landing|page|mvp|company|startup|pipeline|engine|sdk|cli|tool|dashboard|api|backend|frontend|agent|bot|extension|plugin|mod|game|feature|integration|workflow|infra|deployment)s?\b/i
const SMALL = /\b(fix|typo|rename|bump|tiny|quick(ly)?|one-?liner|small tweak|just (add|change|update|rename))\b/i
const OPT_OUT = /\b(no questions|don'?t ask|just do it|go ahead|proceed|as discussed|as planned|continue from)\b/i
const ALREADY_SPECCED = /\b(DONE|acceptance criteria|definition of done|must:|requirements:)\b/

export function isOpenBuild(text: string): boolean {
  const t = text.trim()
  if (t.startsWith('/') || t.length < 12) return false
  if (OPT_OUT.test(t) || SMALL.test(t) || ALREADY_SPECCED.test(t)) return false
  return BUILD.test(t) && SCOPE.test(t)
}

export const SHARPEN_NOTE =
  'spec-sharpener: this reads as a large build. Before any tool call that changes files, check whether different readings would lead to materially different work ' +
  '(audience, scope, stack, what DONE means, constraints). If they would and the conversation does not settle it, ask at most 3-4 pointed questions in ONE ' +
  'AskUserQuestion call, recommended option first, then wait. If it is already settled, state your reading in one line and proceed. Never ask about defaults you can pick.'

/** `oneByOne`: the same check, but a conversation instead of a form. */
export const ONE_BY_ONE_NOTE =
  'spec-sharpener: this reads as a large build. Before any tool call that changes files, check whether different readings would lead to materially different work ' +
  '(audience, scope, stack, what DONE means, constraints). If they would and the conversation does not settle it, ask about them one at a time: first the question whose answer changes the design most, ' +
  'with your best guess as the recommended first option and one line on what the answer changes, in an AskUserQuestion call that holds that question alone. Let each answer decide the next question and drop those it settles. ' +
  'Stop as soon as the open points are ones you can pick yourself, usually after 2-5, or when the person says go; then say your reading in a few lines and build. If it is already settled, state your reading in one line and proceed.'

export const NOTES_FILE = 'implementation-notes.md'

/** A build of some size, whether or not it still has open questions: that is when a plan and the code drift apart. */
export function isBuild(text: string): boolean {
  const t = text.trim()
  return !t.startsWith('/') && t.length >= 12 && !SMALL.test(t) && BUILD.test(t) && SCOPE.test(t)
}

/** `notes`: what the person agreed to and what was built differ in places; this keeps those places readable. */
export const NOTES_NOTE =
  `spec-sharpener: while you build, keep ${NOTES_FILE} in the project root. Each time the work departs from the request, spec or plan (something left out, added, done another way, or a gap you filled with a guess), ` +
  'add one line at that moment: what the plan said, what you did, why. Nothing else goes in: no progress log, no list of what went to plan. If there is no departure, do not create the file. Name it in your final report.'
